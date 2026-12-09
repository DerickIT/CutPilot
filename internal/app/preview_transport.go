//go:build windows

package app

import (
	"encoding/base64"
	"strconv"
	"strings"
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

// inspectPreviewFrame validates the revision-aware request and returns the
// fixture service's explicit unavailable result. A future renderer can use
// previewFrameSuccess after producing a bounded, non-empty PNG.
func (s *Service) inspectPreviewFrame(request PreviewFrameRequest) PreviewFrameResponse {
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
	defer s.mu.Unlock()

	if request.ProjectID != s.project.ProjectID {
		return previewFrameFailure("project_mismatch", "project_id", "project id does not match the current project")
	}
	if revision != s.project.Revision {
		return previewFrameFailure("stale_revision", "revision", "revision does not match the current revision")
	}

	durationUS := int64(projectDuration(s.project.State))
	if timeUS < 0 || timeUS >= durationUS {
		return previewFrameFailure("time_out_of_range", "time_us", "time_us must be within the project duration")
	}

	return previewFrameFailure("preview_unavailable", "", "preview frame rendering is unavailable")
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
