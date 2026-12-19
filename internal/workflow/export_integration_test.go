//go:build integration

package workflow

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cutpilot/internal/asr"
	"cutpilot/internal/media"
)

// Synthetic media and offline contract inputs, not a paid model or an ASR call.
func TestApprovedCaptionExport(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Fatal(err)
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Fatal(err)
	}
	f := load(t)
	p := &f.ctx.Project
	work := t.ArtifactDir()
	p.SourcePath = filepath.Join(work, "示例 30秒.mp4")
	cmd := exec.CommandContext(ctx, ffmpeg, "-nostdin", "-n", "-v", "error", "-f", "lavfi", "-i", "color=c=0x304567:s=180x320:r=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", p.SourcePath)
	cmd.Dir = work
	cmd.Env = []string{}
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	before, err := media.Probe(ctx, ffprobe, p.SourcePath)
	if err != nil {
		t.Fatal(err)
	}
	p.SourceHash, p.Width, p.Height, p.DurationMS = before.SHA256, before.Width, before.Height, before.DurationMS
	response := `{"segments":[{"start":0,"end":1.8,"text":"今天聊一个常见误会。"},{"start":2,"end":5.2,"text":"不是降价百分之三十，而是降到原价的百分之三十。"}]}`
	f.ctx.Transcript, err = asr.NormalizeGroq(*p, "offline-fixture", strings.NewReader(response))
	if err != nil {
		t.Fatal(err)
	}
	f.s, err = NewReview(f.Submit.RunID, "", f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	f.submit(t)
	if _, err := f.s.Settle(conn, f.Submit.RunID, f.Submit.AttemptID, true); err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.s.ReviewPlan(f.Select, f.ctx); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(work, p.ID)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	job := CaptionExport{FFmpeg: ffmpeg, FFprobe: ffprobe, ProjectDir: dir}
	if _, err := job.Run(ctx, f.s, f.ctx, nil); !errors.Is(err, ErrConflict) {
		t.Fatal("premature compose", err)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatal(entries, err)
	}
	receipt, effect, err := f.s.ReviewPlan(f.Confirm, f.ctx)
	if err != nil || effect.Dispatch != StartCompose {
		t.Fatal(effect, err)
	}
	replay, duplicate, err := f.s.ReviewPlan(f.Confirm, f.ctx)
	if err != nil || replay != receipt || duplicate.Dispatch != "" {
		t.Fatal("duplicate confirmation dispatched", duplicate, err)
	}
	var progress []int64
	result, err := job.Run(ctx, f.s, f.ctx, func(ms int64) { progress = append(progress, ms) })
	if err != nil {
		t.Fatal(err)
	}
	if _, err := job.Run(ctx, f.s, f.ctx, nil); !errors.Is(err, ErrConflict) {
		t.Fatal("duplicate publish", err)
	}
	entries, err := os.ReadDir(filepath.Join(dir, "exports"))
	if err != nil || len(entries) != 1 || entries[0].Name() != filepath.Base(result.Path) {
		t.Fatal(entries, err)
	}
	after, err := media.Probe(ctx, ffprobe, p.SourcePath)
	if err != nil || after.SHA256 != before.SHA256 {
		t.Fatal("source changed", err)
	}
	output, err := media.Probe(ctx, ffprobe, result.Path)
	if err != nil || output.VideoFrames != 900 || output.SHA256 != result.SHA256 || result.Size <= 0 || len(progress) == 0 {
		t.Fatal(output, err)
	}
	t.Logf("revision=%d frames=%d %dx%d video_ms=%d audio_ms=%d progress_ms=%v source_unchanged=%s output_sha256=%s bytes=%d", receipt.Revision, output.VideoFrames, output.Width, output.Height, output.DurationMS, output.AudioDurationMS, progress, after.SHA256, result.SHA256, result.Size)
}
