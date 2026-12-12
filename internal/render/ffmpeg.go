package render

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
)

type Mode string

const (
	ModePreview Mode = "preview"
	ModeExport  Mode = "export"
)

type Request struct {
	FFmpegPath    string
	Plan          Plan
	Subtitle      string
	Output        string
	Mode          Mode
	PreviewTimeUS domain.US
}

type Result struct {
	Output string
}

// escapeSubtitleFilterPath quotes a path for FFmpeg's subtitles filter. The
// argument is still passed as one argv item; this only escapes filter syntax.
// FFmpeg's filter parser treats backslashes as escapes, so Windows separators
// are normalized to forward slashes before escaping the remaining syntax.
func escapeSubtitleFilterPath(path string) string {
	path = strings.ReplaceAll(path, `\`, "/")
	var builder strings.Builder
	for _, char := range path {
		switch char {
		case ':', '\'', ',', '[', ']', ';':
			builder.WriteByte('\\')
		}
		builder.WriteRune(char)
	}
	return builder.String()
}

func formatFilterTimestamp(value domain.US) string {
	seconds := value / 1_000_000
	micros := value % 1_000_000
	return strconv.FormatInt(int64(seconds), 10) + "." + fmt.Sprintf("%06d", micros)
}

func orderedRenderSegments(segments []domain.MappingSegment) ([]domain.MappingSegment, error) {
	if len(segments) == 0 {
		return nil, errors.New("render plan has no retained segments")
	}
	ordered := append([]domain.MappingSegment(nil), segments...)
	sort.SliceStable(ordered, func(i, j int) bool {
		if ordered[i].Timeline.Start != ordered[j].Timeline.Start {
			return ordered[i].Timeline.Start < ordered[j].Timeline.Start
		}
		if ordered[i].Timeline.End != ordered[j].Timeline.End {
			return ordered[i].Timeline.End < ordered[j].Timeline.End
		}
		return ordered[i].AssetID < ordered[j].AssetID
	})
	if ordered[0].Timeline.Start != 0 {
		return nil, errors.New("render timeline must start at zero")
	}
	assetID := ordered[0].AssetID
	for index, segment := range ordered {
		if segment.AssetID == "" || segment.AssetID != assetID {
			return nil, fmt.Errorf("render segment %d has an unsupported asset", index)
		}
		if !segment.Source.Valid() || !segment.Timeline.Valid() {
			return nil, fmt.Errorf("render segment %d has an invalid range", index)
		}
		if segment.Source.End-segment.Source.Start != segment.Timeline.End-segment.Timeline.Start {
			return nil, fmt.Errorf("render segment %d has mismatched durations", index)
		}
		if index > 0 && ordered[index-1].Timeline.End != segment.Timeline.Start {
			return nil, errors.New("render segments must form a contiguous timeline")
		}
	}
	if _, err := domain.NewMapping(ordered); err != nil {
		return nil, fmt.Errorf("invalid render segments: %w", err)
	}
	return ordered, nil
}

func outputVideoFilters(plan Plan) string {
	return fmt.Sprintf(",scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=%d/%d", plan.Width, plan.Height, plan.Width, plan.Height, plan.FPS.Num, plan.FPS.Den)
}

func segmentFilterGraph(request Request, segments []domain.MappingSegment, withAudio bool) string {
	var graph strings.Builder
	for index, segment := range segments {
		start := formatFilterTimestamp(segment.Source.Start)
		end := formatFilterTimestamp(segment.Source.End)
		fmt.Fprintf(&graph, "[0:v]trim=start=%s:end=%s,setpts=PTS-STARTPTS[v%d]", start, end, index)
		if withAudio {
			fmt.Fprintf(&graph, ";[0:a]atrim=start=%s:end=%s,asetpts=PTS-STARTPTS[a%d]", start, end, index)
		}
		graph.WriteByte(';')
	}
	for index := range segments {
		fmt.Fprintf(&graph, "[v%d]", index)
		if withAudio {
			fmt.Fprintf(&graph, "[a%d]", index)
		}
	}
	fmt.Fprintf(&graph, "concat=n=%d:v=1:a=%d[vcat]", len(segments), boolInt(withAudio))
	if withAudio {
		graph.WriteString("[acat]")
	}
	graph.WriteString(";[vcat]subtitles=filename='")
	graph.WriteString(escapeSubtitleFilterPath(request.Subtitle))
	graph.WriteString("'")
	graph.WriteString(outputVideoFilters(request.Plan))
	if request.Mode == ModePreview {
		fmt.Fprintf(&graph, ",trim=start=%s,setpts=PTS-STARTPTS[vout]", formatFilterTimestamp(request.PreviewTimeUS))
	} else {
		graph.WriteString("[vout]")
	}
	return graph.String()
}

func boolInt(value bool) int {
	if value {
		return 1
	}
	return 0
}

func ffmpegArgs(request Request, segments []domain.MappingSegment, withAudio bool) []string {
	args := []string{
		"-hide_banner", "-loglevel", "error", "-y",
		"-i", request.Plan.SourcePath,
		"-filter_complex", segmentFilterGraph(request, segments, withAudio),
		"-map", "[vout]",
	}
	if request.Mode == ModePreview {
		args = append(args, "-c:v", "png", "-frames:v", "1", "-f", "image2", request.Output)
		return args
	}
	args = append(args, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23")
	if withAudio {
		args = append(args, "-map", "[acat]", "-c:a", "aac", "-b:a", "128k")
	} else {
		args = append(args, "-an")
	}
	args = append(args, "-movflags", "+faststart", request.Output)
	return args
}

func missingAudioStream(result media.ProcessResult) bool {
	message := strings.ToLower(string(result.Stderr))
	return strings.Contains(message, "stream specifier") && strings.Contains(message, "matches no streams")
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
	if request.Plan.Width == 0 && request.Plan.Height == 0 && request.Plan.FPS.Num == 0 && request.Plan.FPS.Den == 0 {
		request.Plan.Width = 1920
		request.Plan.Height = 1080
		request.Plan.FPS = FPS{Num: 30, Den: 1}
	}
	if request.Plan.Width <= 0 || request.Plan.Height <= 0 || request.Plan.FPS.Num <= 0 || request.Plan.FPS.Den <= 0 {
		return Result{}, errors.New("render plan output dimensions and frame rate must be positive")
	}
	segments, err := orderedRenderSegments(request.Plan.Segments)
	if err != nil {
		return Result{}, err
	}
	if request.Mode == ModePreview && (request.PreviewTimeUS < 0 || request.PreviewTimeUS >= segments[len(segments)-1].Timeline.End) {
		return Result{}, errors.New("preview time is outside the retained timeline")
	}
	withAudio := request.Mode == ModeExport
	filterSubtitle, cleanupSubtitle, err := prepareSubtitleFilterPath(request.Subtitle)
	if err != nil {
		return Result{}, fmt.Errorf("prepare subtitles: %w", err)
	}
	defer cleanupSubtitle()
	request.Subtitle = filterSubtitle
	args := ffmpegArgs(request, segments, withAudio)
	result, err := runner.Run(ctx, request.FFmpegPath, args)
	if withAudio && err != nil && missingAudioStream(result) && ctx.Err() == nil {
		args = ffmpegArgs(request, segments, false)
		result, err = runner.Run(ctx, request.FFmpegPath, args)
	}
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
