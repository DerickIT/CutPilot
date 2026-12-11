//go:build windows

package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
	"example.com/cutpilot/internal/render"
)

// Preview response limits keep a future renderer from returning unbounded data
// through the Wails JSON bridge.
const (
	MaxPreviewImageBytes = 8 << 20
	MaxPreviewWidth      = 4096
	MaxPreviewHeight     = 4096

	previewFrameMIMEType = "image/png"
	previewFrameEncoding = "base64"
)

// PreviewFrameRequest is the revision-aware request used by the Wails
// adapter. Its fields are decimal strings at the JSON boundary.
type PreviewFrameRequest struct {
	ProjectID string `json:"project_id"`
	Revision  string `json:"revision"`
	TimeUS    string `json:"time_us"`
}

// PreviewFrameData is the successful frame payload. Time and revision remain
// strings at the wire boundary so JavaScript cannot lose integer precision.
type PreviewFrameData struct {
	Image          string `json:"image"`
	MIMEType       string `json:"mime_type"`
	Encoding       string `json:"encoding"`
	TimeUS         string `json:"time_us"`
	SourceRevision string `json:"source_revision"`
	Width          int    `json:"width"`
	Height         int    `json:"height"`
}

// PreviewFrameResponse is the stable Wails response envelope.
type PreviewFrameResponse struct {
	OK       bool              `json:"ok"`
	Data     *PreviewFrameData `json:"data,omitempty"`
	Warnings []string          `json:"warnings,omitempty"`
	Error    *wireError        `json:"error,omitempty"`
}

func previewFrameFailure(code, path, message string) PreviewFrameResponse {
	return PreviewFrameResponse{
		Error: &wireError{Code: code, Path: path, Message: message},
	}
}

// inspectPreviewFrame validates the revision-aware request and renders one
// bounded PNG from the matching project snapshot.
func (s *Service) inspectPreviewFrame(request PreviewFrameRequest) PreviewFrameResponse {
	return s.inspectPreviewFrameContext(context.Background(), request)
}

func (s *Service) inspectPreviewFrameContext(ctx context.Context, request PreviewFrameRequest) PreviewFrameResponse {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return previewFrameCancellation(err)
	}
	if strings.TrimSpace(request.ProjectID) == "" {
		return previewFrameFailure("project_id_required", "project_id", "project id is required")
	}

	revision, err := strconv.ParseUint(request.Revision, 10, 64)
	if request.Revision == "" || strings.HasPrefix(request.Revision, "+") || strings.HasPrefix(request.Revision, "-") || err != nil {
		return previewFrameFailure("invalid_revision", "revision", "revision must be a decimal uint64")
	}

	timeUS, err := strconv.ParseInt(request.TimeUS, 10, 64)
	if request.TimeUS == "" || err != nil {
		return previewFrameFailure("invalid_time", "time_us", "time_us must be a decimal int64")
	}

	s.mu.Lock()
	if request.ProjectID != s.project.ProjectID {
		s.mu.Unlock()
		return previewFrameFailure("project_mismatch", "project_id", "project id does not match the current project")
	}
	if revision != s.project.Revision {
		s.mu.Unlock()
		return previewFrameFailure("stale_revision", "revision", "revision does not match the current revision")
	}
	state := s.project.State.Clone()
	runner := s.previewRunner
	s.mu.Unlock()

	if timeUS < 0 {
		return previewFrameFailure("time_out_of_range", "time_us", "time_us must be non-negative and within the retained timeline duration")
	}
	renderTimeUS := domain.US(timeUS)
	if err := ctx.Err(); err != nil {
		return previewFrameCancellation(err)
	}

	tempDir, err := os.MkdirTemp("", "cutpilot-preview-")
	if err != nil {
		return previewFrameFailure("preview_failed", "", "preview frame rendering failed")
	}
	defer os.RemoveAll(tempDir)
	subtitlePath := filepath.Join(tempDir, "captions.srt")
	outputPath := filepath.Join(tempDir, "frame.png")
	plan, err := render.BuildPlan(state, subtitlePath)
	if err != nil {
		return previewFrameFailure("preview_failed", "", "preview frame rendering failed")
	}
	if domain.US(timeUS) >= plan.Duration {
		return previewFrameFailure("time_out_of_range", "time_us", "time_us must be within the retained timeline duration")
	}
	ffmpegPath := strings.TrimSpace(os.Getenv("CUTPILOT_FFMPEG_PATH"))
	if ffmpegPath == "" {
		ffmpegPath = "ffmpeg"
	}
	if runner == nil {
		runner = media.ExecRunner{}
	}
	_, err = render.Run(ctx, runner, render.Request{
		FFmpegPath:    ffmpegPath,
		Plan:          plan,
		Subtitle:      subtitlePath,
		Output:        outputPath,
		Mode:          render.ModePreview,
		PreviewTimeUS: renderTimeUS,
	})
	if err != nil {
		if ctx.Err() != nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return previewFrameCancellation(ctx.Err())
		}
		return previewFrameFailure("preview_failed", "", "preview frame rendering failed")
	}
	imageData, width, height, err := readPreviewPNG(outputPath)
	if err != nil {
		return previewFrameFailure("invalid_preview", "data.image", "preview image must be bounded base64 PNG")
	}
	return previewFrameSuccess(PreviewFrameData{
		Image:          base64.StdEncoding.EncodeToString(imageData),
		MIMEType:       previewFrameMIMEType,
		Encoding:       previewFrameEncoding,
		TimeUS:         strconv.FormatInt(timeUS, 10),
		SourceRevision: strconv.FormatUint(revision, 10),
		Width:          width,
		Height:         height,
	})
}

func previewFrameCancellation(err error) PreviewFrameResponse {
	if errors.Is(err, context.DeadlineExceeded) {
		return previewFrameFailure("preview_cancelled", "", "preview frame rendering deadline exceeded")
	}
	return previewFrameFailure("preview_cancelled", "", "preview frame rendering cancelled")
}

func readPreviewPNG(path string) ([]byte, int, int, error) {
	info, err := os.Stat(path)
	if err != nil || info.Size() <= 0 || info.Size() > MaxPreviewImageBytes {
		return nil, 0, 0, errors.New("preview image is unavailable or too large")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, 0, 0, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, MaxPreviewImageBytes+1))
	if err != nil || len(data) == 0 || len(data) > MaxPreviewImageBytes {
		return nil, 0, 0, errors.New("preview image is unavailable or too large")
	}
	config, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Width > MaxPreviewWidth || config.Height <= 0 || config.Height > MaxPreviewHeight {
		return nil, 0, 0, errors.New("preview image dimensions are invalid")
	}
	return data, config.Width, config.Height, nil
}

// previewFrameSuccess is kept at the transport boundary so renderer wiring
// cannot accidentally emit an empty image or exceed the response limits.
func previewFrameSuccess(data PreviewFrameData) PreviewFrameResponse {
	if data.Image == "" || data.MIMEType != previewFrameMIMEType || data.Encoding != previewFrameEncoding || data.Width <= 0 || data.Width > MaxPreviewWidth || data.Height <= 0 || data.Height > MaxPreviewHeight {
		return previewFrameFailure("invalid_preview", "data", "preview frame payload is invalid")
	}
	decoded, err := base64.StdEncoding.DecodeString(data.Image)
	if err != nil || len(decoded) < 8 || len(decoded) > MaxPreviewImageBytes {
		return previewFrameFailure("invalid_preview", "data.image", "preview image must be bounded base64 PNG")
	}
	if string(decoded[:8]) != "\x89PNG\r\n\x1a\n" {
		return previewFrameFailure("invalid_preview", "data.image", "preview image must contain PNG data")
	}
	return PreviewFrameResponse{OK: true, Data: &data}
}
