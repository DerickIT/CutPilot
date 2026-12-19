package workflow

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"cutpilot/internal/media"
	"reflect"
	"testing"

	"cutpilot/internal/domain"
)

func approvedSceneFixture(t *testing.T, _ bool) (fixture, string) {
	t.Helper()
	f := ready(t)
	confirm := f.Confirm
	confirm.Revision = f.s.Revision
	if _, _, err := f.s.ReviewPlan(confirm, f.ctx); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), f.s.ProjectID)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	return f, dir
}

func mustTool(t *testing.T, name string) string {
	t.Helper()
	path, err := exec.LookPath(name)
	if err != nil {
		t.Skipf("%s unavailable: %v", name, err)
	}
	return path
}

func TestProductionExportStageErrorStopsBeforeRender(t *testing.T) {
	f, dir := approvedSceneFixture(t, false)
	var stages []string
	rendered := false
	want := errors.New("store commit rejected")
	job := ProductionExport{
		FFmpeg: mustTool(t, "ffmpeg"), FFprobe: mustTool(t, "ffprobe"), ProjectDir: dir,
		Render: func(context.Context, domain.Scene, domain.Project, string) (string, error) {
			rendered = true
			return "", nil
		},
		Stage: func(stage string) error { stages = append(stages, stage); return want },
	}
	if _, err := job.Run(t.Context(), f.s, f.ctx, nil); !errors.Is(err, want) {
		t.Fatalf("error=%v", err)
	}
	if rendered || !reflect.DeepEqual(stages, []string{"render"}) {
		t.Fatalf("stage gate was bypassed: rendered=%v stages=%v", rendered, stages)
	}
	if _, err := os.Stat(filepath.Join(dir, "exports", "cutpilot")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("published output before gate commit: %v", err)
	}
}

func TestCaptionExportRejectsSceneAndProductionAllowsNoCaptions(t *testing.T) {
	f, dir := approvedSceneFixture(t, false)
	caption := CaptionExport{FFmpeg: mustTool(t, "ffmpeg"), FFprobe: mustTool(t, "ffprobe"), ProjectDir: dir}
	if _, err := caption.Run(t.Context(), f.s, f.ctx, nil); !errors.Is(err, ErrExport) {
		t.Fatalf("caption compatibility path accepted title: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "exports")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("caption path created output: %v", err)
	}
}

func TestProductionExportLivePlanChangeStopsBeforeCompose(t *testing.T) {
	f, dir := approvedSceneFixture(t, false)
	var stages []string
	liveCalls := 0
	job := ProductionExport{
		FFmpeg: mustTool(t, "ffmpeg"), FFprobe: mustTool(t, "ffprobe"), ProjectDir: dir,
		Render: func(context.Context, domain.Scene, domain.Project, string) (string, error) {
			return "", errors.New("render must not dispatch")
		},
		Stage: func(stage string) error { stages = append(stages, stage); return nil },
		Live: func(context.Context) (*ReviewState, ReviewContext, error) {
			liveCalls++
			if liveCalls >= 2 {
				clone := *f.s
				clone.Revision++
				return &clone, f.ctx, nil
			}
			return f.s, f.ctx, nil
		},
	}
	if _, err := job.Run(t.Context(), f.s, f.ctx, nil); !errors.Is(err, ErrConflict) {
		t.Fatalf("live plan mutation was accepted: %v", err)
	}
	if !reflect.DeepEqual(stages, []string{"render"}) {
		t.Fatalf("unexpected stage sequence: %v", stages)
	}
}

func TestProductionExportPublishesSceneOverlay(t *testing.T) {
	ffmpeg, ffprobe := mustTool(t, "ffmpeg"), mustTool(t, "ffprobe")
	fixtureDir := t.TempDir()
	source := filepath.Join(fixtureDir, "source.mp4")
	cmd := exec.Command(ffmpeg, "-nostdin", "-n", "-v", "error", "-f", "lavfi", "-i", "color=c=0x304567:s=1080x1920:r=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", source)
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	info, err := media.Probe(t.Context(), ffprobe, source)
	if err != nil {
		t.Fatal(err)
	}
	f, dir := approvedSceneFixture(t, false)
	f.ctx.Project.SourcePath, f.ctx.Project.SourceHash = source, info.SHA256
	f.ctx.Project.Width, f.ctx.Project.Height, f.ctx.Project.DurationMS = info.Width, info.Height, info.DurationMS
	f.ctx.Transcript.SourceHash = info.SHA256
	f.s.InputHash = f.ctx.inputHash(f.s.Instruction)
	f.s.Approval.InputHash = f.s.InputHash
	// The fixture plan remains the approved scene; the render callback emits a
	// local 150-frame transparent ProRes file without involving Remotion.
	render := func(ctx context.Context, scene domain.Scene, project domain.Project, output string) (string, error) {
		if scene.TemplateID != domain.ChapterTitle {
			return "", errors.New("wrong template")
		}
		width, height := 1920, 1080
		if project.Width < project.Height {
			width, height = 1080, 1920
		}
		frames := (scene.DurationMS*30 + 999) / 1000
		fixture := fmt.Sprintf("color=c=black@0.0:s=%dx%d:r=30,format=rgba,drawbox=x=120:y=180:w=680:h=140:color=black@0.6:t=fill:replace=1,drawbox=x=200:y=200:w=120:h=80:color=white:t=fill:replace=1,format=yuva444p10le", width, height)
		out := exec.CommandContext(ctx, ffmpeg, "-nostdin", "-n", "-v", "error", "-f", "lavfi", "-i", fixture, "-frames:v", fmt.Sprint(frames), "-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le", output)
		if err := out.Run(); err != nil {
			return "", err
		}
		return output, nil
	}
	var stages []string
	job := ProductionExport{FFmpeg: ffmpeg, FFprobe: ffprobe, ProjectDir: dir, Render: render, Stage: func(stage string) error { stages = append(stages, stage); return nil }}
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	artifact, err := job.Run(ctx, f.s, f.ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(stages, []string{"render", "compose", "verify"}) {
		t.Fatalf("stages=%v", stages)
	}
	output, err := media.Probe(ctx, ffprobe, artifact.Path)
	if err != nil || output.VideoFrames != 900 || artifact.Size <= 0 {
		t.Fatalf("output=%+v err=%v", output, err)
	}
	if entries, err := os.ReadDir(filepath.Join(dir, "exports")); err != nil || len(entries) != 1 || entries[0].Name() != filepath.Base(artifact.Path) {
		t.Fatalf("published=%v err=%v", entries, err)
	}
	if after, err := media.Probe(ctx, ffprobe, source); err != nil || after.SHA256 != info.SHA256 {
		t.Fatalf("source changed: %+v %v", after, err)
	}
	t.Logf("stages=%v output=%s frames=%d sha256=%s bytes=%d", stages, artifact.Path, output.VideoFrames, artifact.SHA256, artifact.Size)
}

func TestStageGateHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	called := false
	if err := stageGate(ctx, func(string) error { called = true; return nil }, "render"); !errors.Is(err, context.Canceled) || called {
		t.Fatalf("cancel gate: err=%v called=%v", err, called)
	}
}
