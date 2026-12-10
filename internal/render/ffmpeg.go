package render

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"example.com/cutpilot/internal/media"
)

type Mode string

const (
	ModePreview Mode = "preview"
	ModeExport  Mode = "export"
)

type Request struct {
	FFmpegPath string
	Plan       Plan
	Subtitle   string
	Output     string
	Mode       Mode
}

type Result struct {
	Output string
}

// escapeSubtitleFilterPath quotes a path for FFmpeg's subtitles filter. The
// argument is still passed as one argv item; this only escapes filter syntax.
func escapeSubtitleFilterPath(path string) string {
	var builder strings.Builder
	for _, char := range path {
		switch char {
		case '\\', ':', '\'', ',', '[', ']', ';':
			builder.WriteByte('\\')
		}
		builder.WriteRune(char)
	}
	return builder.String()
}

// Run invokes FFmpeg directly with a fixed argv shape. It never accepts caller
// supplied filtergraph or shell fragments.
func Run(ctx context.Context, runner media.ProcessRunner, request Request) (Result, error) {
	if runner == nil || request.Plan.SourcePath == "" || request.Subtitle == "" || request.Output == "" {
		return Result{}, errors.New("render request is incomplete")
	}
	if request.Mode != ModePreview && request.Mode != ModeExport {
		return Result{}, errors.New("render mode is invalid")
	}
	if request.FFmpegPath == "" {
		return Result{}, errors.New("ffmpeg executable is required")
	}
	if err := os.MkdirAll(filepath.Dir(request.Output), 0o700); err != nil {
		return Result{}, errors.New("render output directory is unavailable")
	}
	args := []string{
		"-hide_banner", "-loglevel", "error", "-y",
		"-i", request.Plan.SourcePath,
		"-vf", "subtitles=" + escapeSubtitleFilterPath(request.Subtitle),
		"-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
		"-c:a", "aac", "-b:a", "128k",
	}
	if request.Mode == ModePreview {
		args = append(args, "-frames:v", "1", "-f", "image2", request.Output)
	} else {
		args = append(args, "-movflags", "+faststart", request.Output)
	}
	result, err := runner.Run(ctx, request.FFmpegPath, args)
	if err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return Result{}, errors.New("render cancelled")
		}
		message := strings.TrimSpace(string(result.Stderr))
		if message == "" {
			message = "ffmpeg failed"
		}
		return Result{}, fmt.Errorf("render failed: %s", message)
	}
	info, err := os.Stat(request.Output)
	if err != nil || info.Size() == 0 {
		return Result{}, errors.New("render output is missing or empty")
	}
	return Result{Output: request.Output}, nil
}
