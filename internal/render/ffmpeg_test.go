package render

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
)

type renderRunner struct {
	args []string
}

func (r *renderRunner) Run(_ context.Context, _ string, args []string) (media.ProcessResult, error) {
	r.args = append([]string(nil), args...)
	if err := os.WriteFile(args[len(args)-1], []byte("artifact"), 0o600); err != nil {
		return media.ProcessResult{}, err
	}
	return media.ProcessResult{}, nil
}

func TestEscapeSubtitleFilterPath(t *testing.T) {
	path := `C:\Users\剪辑师\字幕,第[1];'集.srt`
	got := escapeSubtitleFilterPath(path)
	want := `C\:/Users/剪辑师/字幕\,第\[1\]\;\'集.srt`
	if got != want {
		t.Fatalf("escaped path = %q, want %q", got, want)
	}
}

func TestRunBuildsSegmentedDirectFFmpegArgv(t *testing.T) {
	dir := t.TempDir()
	runner := &renderRunner{}
	request := Request{
		FFmpegPath: `C:\tools\ffmpeg.exe`,
		Plan: Plan{
			SourcePath: `D:\素材\课程.mp4`,
			Width:      1920,
			Height:     1080,
			FPS:        FPS{Num: 30, Den: 1},
			Segments: []domain.MappingSegment{
				{AssetID: "source", Source: domain.Range{Start: 2_500_000, End: 4_000_000}, Timeline: domain.Range{Start: 750_000, End: 2_250_000}},
				{AssetID: "source", Source: domain.Range{Start: 250_000, End: 1_000_000}, Timeline: domain.Range{Start: 0, End: 750_000}},
			},
		},
		Subtitle: filepath.Join(dir, "字幕.srt"),
		Output:   filepath.Join(dir, "output.mp4"),
		Mode:     ModeExport,
	}
	if err := os.WriteFile(request.Subtitle, []byte("1\n00:00:00,000 --> 00:00:01,000\n你好\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	result, err := Run(context.Background(), runner, request)
	if err != nil {
		t.Fatal(err)
	}
	if result.Output != request.Output || len(runner.args) == 0 {
		t.Fatalf("result = %#v args = %#v", result, runner.args)
	}
	if !reflect.DeepEqual(runner.args[:4], []string{"-hide_banner", "-loglevel", "error", "-y"}) || runner.args[4] != "-i" || runner.args[5] != request.Plan.SourcePath {
		t.Fatalf("argv = %#v", runner.args)
	}
	filterIndex := -1
	for index, arg := range runner.args {
		if arg == "-filter_complex" {
			filterIndex = index
		}
		if arg == "-vf" || arg == "-filter_script" {
			t.Fatalf("unexpected filter argument %q", arg)
		}
	}
	if filterIndex < 0 || filterIndex+1 >= len(runner.args) {
		t.Fatalf("missing filter graph: %#v", runner.args)
	}
	wantFilter := "[0:v]trim=start=0.250000:end=1.000000,setpts=PTS-STARTPTS[v0];" +
		"[0:a]atrim=start=0.250000:end=1.000000,asetpts=PTS-STARTPTS[a0];" +
		"[0:v]trim=start=2.500000:end=4.000000,setpts=PTS-STARTPTS[v1];" +
		"[0:a]atrim=start=2.500000:end=4.000000,asetpts=PTS-STARTPTS[a1];" +
		"[v0][a0][v1][a1]concat=n=2:v=1:a=1[vcat][acat];[vcat]subtitles=filename='" + escapeSubtitleFilterPath(request.Subtitle) + "',scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30/1[vout]"
	if runner.args[filterIndex+1] != wantFilter {
		t.Fatalf("filter graph = %q, want %q", runner.args[filterIndex+1], wantFilter)
	}
	if !strings.Contains(strings.Join(runner.args, " "), "-map [acat] -c:a aac -b:a 128k") {
		t.Fatalf("audio was not mapped and encoded: %#v", runner.args)
	}
	if !strings.Contains(runner.args[filterIndex+1], "subtitles=filename='") {
		t.Fatalf("subtitle filter does not use filename option: %q", runner.args[filterIndex+1])
	}
	if got := runner.args[len(runner.args)-3:]; !reflect.DeepEqual(got, []string{"-movflags", "+faststart", request.Output}) {
		t.Fatalf("export tail = %#v", got)
	}
}

func TestRunCopiesApostropheSubtitlePathBeforeFFmpeg(t *testing.T) {
	dir := t.TempDir()
	subtitle := filepath.Join(dir, "字幕,'[1].srt")
	if err := os.WriteFile(subtitle, []byte("1\n00:00:00,000 --> 00:00:01,000\n你好\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runner := &renderRunner{}
	request := Request{
		FFmpegPath: "ffmpeg",
		Plan:       Plan{SourcePath: "source.mp4", Width: 1920, Height: 1080, FPS: FPS{Num: 30, Den: 1}, Segments: []domain.MappingSegment{{AssetID: "source", Source: domain.Range{Start: 0, End: 1_000_000}, Timeline: domain.Range{Start: 0, End: 1_000_000}}}},
		Subtitle:   subtitle, Output: filepath.Join(dir, "out.mp4"), Mode: ModeExport,
	}
	if _, err := Run(context.Background(), runner, request); err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(runner.args, " ")
	if strings.Contains(joined, subtitle) {
		t.Fatalf("FFmpeg received apostrophe path directly: %q", joined)
	}
	filterIndex := -1
	for index, arg := range runner.args {
		if arg == "-filter_complex" {
			filterIndex = index
		}
	}
	if filterIndex < 0 || !strings.Contains(runner.args[filterIndex+1], "subtitles=filename='") {
		t.Fatalf("missing subtitle filter: %#v", runner.args)
	}
}

func TestRunRejectsEmptyOrInvalidSegments(t *testing.T) {
	for _, segments := range [][]domain.MappingSegment{
		nil,
		{{AssetID: "source", Source: domain.Range{Start: 1_000_000, End: 500_000}, Timeline: domain.Range{Start: 0, End: 500_000}}},
	} {
		runner := &renderRunner{}
		request := Request{
			FFmpegPath: "ffmpeg",
			Plan:       Plan{SourcePath: "source.mp4", Segments: segments},
			Subtitle:   "captions.srt",
			Output:     filepath.Join(t.TempDir(), "out.mp4"),
			Mode:       ModeExport,
		}
		if _, err := Run(context.Background(), runner, request); err == nil {
			t.Fatal("Run accepted invalid segments")
		}
		if len(runner.args) != 0 {
			t.Fatalf("FFmpeg ran for invalid segments: %#v", runner.args)
		}
	}
}

type noAudioRunner struct {
	calls    int
	lastArgs []string
}

func (r *noAudioRunner) Run(_ context.Context, _ string, args []string) (media.ProcessResult, error) {
	r.calls++
	r.lastArgs = append([]string(nil), args...)
	if r.calls == 1 {
		return media.ProcessResult{Stderr: []byte("Stream specifier ':a' in filtergraph description matches no streams")}, errors.New("ffmpeg failed")
	}
	if err := os.WriteFile(args[len(args)-1], []byte("artifact"), 0o600); err != nil {
		return media.ProcessResult{}, err
	}
	return media.ProcessResult{}, nil
}

func TestRunExportFallsBackWhenSourceHasNoAudio(t *testing.T) {
	dir := t.TempDir()
	runner := &noAudioRunner{}
	request := Request{
		FFmpegPath: "ffmpeg",
		Plan:       Plan{SourcePath: "source.mp4", Width: 1920, Height: 1080, FPS: FPS{Num: 30, Den: 1}, Segments: []domain.MappingSegment{{AssetID: "source", Source: domain.Range{Start: 0, End: 1_000_000}, Timeline: domain.Range{Start: 0, End: 1_000_000}}}},
		Subtitle:   filepath.Join(dir, "captions.srt"),
		Output:     filepath.Join(dir, "out.mp4"),
		Mode:       ModeExport,
	}
	if _, err := Run(context.Background(), runner, request); err != nil {
		t.Fatal(err)
	}
	if runner.calls != 2 {
		t.Fatalf("FFmpeg calls = %d, want 2", runner.calls)
	}
	if strings.Contains(strings.Join(runner.lastArgs, " "), "[acat]") {
		t.Fatal("no-audio retry retained audio mapping")
	}
}
func TestRunPreviewSelectsRequestedTimelineFrame(t *testing.T) {
	request := Request{
		FFmpegPath: "ffmpeg",
		Plan: Plan{
			SourcePath: "source.mp4",
			Segments: []domain.MappingSegment{
				{AssetID: "source", Source: domain.Range{Start: 0, End: 750_000}, Timeline: domain.Range{Start: 0, End: 750_000}},
				{AssetID: "source", Source: domain.Range{Start: 2_000_000, End: 4_000_000}, Timeline: domain.Range{Start: 750_000, End: 2_750_000}},
			},
		},
		Subtitle:      "captions.srt",
		Output:        filepath.Join(t.TempDir(), "frame.png"),
		Mode:          ModePreview,
		PreviewTimeUS: 1_250_000,
	}
	runner := &renderRunner{}
	if _, err := Run(context.Background(), runner, request); err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(runner.args, " ")
	if !strings.Contains(joined, "trim=start=1.250000,setpts=PTS-STARTPTS[vout]") {
		t.Fatalf("preview filter does not select requested timeline time: %s", joined)
	}
	for _, arg := range runner.args {
		if arg == "-ss" {
			t.Fatalf("preview used output-side seek instead of timeline filter: %#v", runner.args)
		}
	}
}

func TestRunPreviewRejectsTimeAtTimelineEnd(t *testing.T) {
	runner := &renderRunner{}
	request := Request{
		FFmpegPath: "ffmpeg",
		Plan: Plan{SourcePath: "source.mp4", Segments: []domain.MappingSegment{
			{AssetID: "source", Source: domain.Range{Start: 0, End: 1_000_000}, Timeline: domain.Range{Start: 0, End: 1_000_000}},
		}},
		Subtitle: "captions.srt", Output: filepath.Join(t.TempDir(), "frame.png"), Mode: ModePreview, PreviewTimeUS: 1_000_000,
	}
	if _, err := Run(context.Background(), runner, request); err == nil {
		t.Fatal("Run accepted preview time at the timeline end")
	}
	if len(runner.args) != 0 {
		t.Fatalf("FFmpeg ran for out-of-range preview: %#v", runner.args)
	}
}
