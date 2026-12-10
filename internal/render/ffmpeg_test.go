package render

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"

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
	want := `C\:\\Users\\剪辑师\\字幕\,第\[1\]\;\'集.srt`
	if got != want {
		t.Fatalf("escaped path = %q, want %q", got, want)
	}
}

func TestRunBuildsFixedDirectFFmpegArgv(t *testing.T) {
	dir := t.TempDir()
	runner := &renderRunner{}
	request := Request{
		FFmpegPath: `C:\tools\ffmpeg.exe`,
		Plan:       Plan{SourcePath: `D:\素材\课程.mp4`, FPS: FPS{Num: 30, Den: 1}},
		Subtitle:   filepath.Join(dir, "字幕.srt"),
		Output:     filepath.Join(dir, "output.mp4"),
		Mode:       ModeExport,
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
	for _, arg := range runner.args {
		if arg == "-filter_complex" || arg == "-filter_script" {
			t.Fatal("caller-controlled complex filter was used")
		}
	}
	filterIndex := -1
	for index, arg := range runner.args {
		if arg == "-vf" {
			filterIndex = index
			break
		}
	}
	if filterIndex < 0 || filterIndex+1 >= len(runner.args) {
		t.Fatalf("missing video filter: %#v", runner.args)
	}
	wantFilter := `subtitles=` + escapeSubtitleFilterPath(request.Subtitle)
	if runner.args[filterIndex+1] != wantFilter {
		t.Fatalf("subtitle filter = %q, want %q", runner.args[filterIndex+1], wantFilter)
	}
}
