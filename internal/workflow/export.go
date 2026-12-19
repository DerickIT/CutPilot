package workflow

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"cutpilot/internal/captions"
	"cutpilot/internal/domain"
	"cutpilot/internal/media"
)

// Render creates one approved scene overlay at the Go-assigned output path.
// Implementations must not execute a scene until this callback is invoked.
type Render func(context.Context, domain.Scene, domain.Project, string) (string, error)

// Stage is a synchronous durable checkpoint gate. Returning an error stops the
// export before the external operation for that stage is dispatched.
type Stage func(string) error

// Live reloads the workflow checkpoint and freshly verified project inputs at a
// stage boundary. A nil Live keeps compatibility with the in-memory caller.
type Live func(context.Context) (*ReviewState, ReviewContext, error)

// CaptionExport is the compatibility entry point for the captions-only branch.
// Its caller owns the execution lease, a committed review checkpoint and
// cancellation context. Use ProductionExport for approved scenes.
type CaptionExport struct {
	FFmpeg, FFprobe string
	ProjectDir      string // absolute, resolved by the host, never supplied by a plan
	Stage           Stage
	Live            Live
}

type ProductionExport struct {
	FFmpeg, FFprobe string
	ProjectDir      string
	Render          Render
	Verified        func(context.Context, media.Overlay) error
	Stage           Stage
	Live            Live
}

type ExportArtifact struct {
	Path, SHA256 string
	Size         int64
}

var ErrExport = errors.New("导出需要已批准的编辑方案和有效的制作渲染器")

// Run keeps the historical captions-only API. A title in the approved plan is
// rejected instead of being silently dropped.
func (job CaptionExport) Run(ctx context.Context, state *ReviewState, inputs ReviewContext, progress func(int64)) (ExportArtifact, error) {
	return ProductionExport{
		FFmpeg: job.FFmpeg, FFprobe: job.FFprobe, ProjectDir: job.ProjectDir,
		Stage: job.Stage, Live: job.Live,
	}.run(ctx, state, inputs, nil, progress, false)
}

// Run executes the already-approved plan. Every render/compose boundary
// revalidates the current approval. Nothing here mutates workflow state or
// dispatches work before the caller's durable checkpoint.
func (job ProductionExport) Run(ctx context.Context, state *ReviewState, inputs ReviewContext, progress func(int64)) (ExportArtifact, error) {
	return job.run(ctx, state, inputs, job.Render, progress, true)
}

func (job ProductionExport) run(ctx context.Context, state *ReviewState, inputs ReviewContext, render Render, progress func(int64), allowScenes bool) (ExportArtifact, error) {
	var none ExportArtifact
	if err := ctx.Err(); err != nil {
		return none, err
	}
	if state == nil || !filepath.IsAbs(job.ProjectDir) || filepath.Base(filepath.Clean(job.ProjectDir)) != state.ProjectID {
		return none, ErrConflict
	}
	refresh := func() (*ReviewState, ReviewContext, domain.EditPlan, error) {
		liveState, liveInputs := state, inputs
		var err error
		if job.Live != nil {
			liveState, liveInputs, err = job.Live(ctx)
			if err != nil {
				return nil, ReviewContext{}, domain.EditPlan{}, err
			}
		}
		if liveState == nil || liveState.ProjectID != state.ProjectID || liveInputs.Project.ID != state.ProjectID {
			return nil, ReviewContext{}, domain.EditPlan{}, ErrConflict
		}
		plan, err := liveState.ApprovedPlan(liveInputs)
		return liveState, liveInputs, plan, err
	}
	state, inputs, plan, err := refresh()
	if err != nil {
		return none, err
	}
	initialPlanHash := digest(plan)
	initialProjectHash := digest([]any{inputs.Project.ID, inputs.Project.SourceHash, inputs.Project.DurationMS, inputs.Project.Width, inputs.Project.Height})
	if len(plan.Scenes) > 0 && !allowScenes {
		return none, ErrExport
	}
	if len(plan.Scenes) > 0 && render == nil {
		return none, ErrExport
	}
	if len(plan.Scenes) == 0 && !plan.Captions.Enabled {
		return none, ErrExport
	}
	if !mediaPath(job.FFmpeg) || !mediaPath(job.FFprobe) {
		return none, media.ErrPath
	}
	if !filepath.IsAbs(job.ProjectDir) || filepath.Base(filepath.Clean(job.ProjectDir)) != state.ProjectID {
		return none, ErrConflict
	}

	root, err := openProjectRoot(job.ProjectDir, state.ProjectID)
	if err != nil {
		return none, err
	}
	defer root.Close()
	if err := root.Mkdir("exports", 0700); err != nil && !errors.Is(err, fs.ErrExist) {
		return none, err
	}
	stat, err := root.Lstat("exports")
	if err != nil || !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 {
		return none, media.ErrComposeDir
	}
	exports, err := root.OpenRoot("exports")
	if err != nil {
		return none, err
	}
	defer exports.Close()
	name := "cutpilot-" + digest(state.Approval) + ".mp4"
	if _, err := exports.Lstat(name); !errors.Is(err, fs.ErrNotExist) {
		return none, ErrConflict
	}
	work, err := os.MkdirTemp(filepath.Join(job.ProjectDir, "exports"), ".partial-")
	if err != nil {
		return none, err
	}
	defer func() { _ = os.RemoveAll(work) }()
	if err := os.Chmod(work, 0700); err != nil {
		return none, err
	}
	overlayDir := filepath.Join(work, "overlays")
	composeDir := filepath.Join(work, "compose")
	if err := os.Mkdir(overlayDir, 0700); err != nil {
		return none, err
	}
	if err := os.Mkdir(composeDir, 0700); err != nil {
		return none, err
	}

	if err := stageGate(ctx, job.Stage, "render"); err != nil {
		return none, err
	}
	state, inputs, plan, err = refresh()
	if err != nil {
		return none, err
	}
	if len(plan.Scenes) > 0 && render == nil {
		return none, ErrExport
	}
	if digest(plan) != initialPlanHash || digest([]any{inputs.Project.ID, inputs.Project.SourceHash, inputs.Project.DurationMS, inputs.Project.Width, inputs.Project.Height}) != initialProjectHash {
		return none, ErrConflict
	}
	var overlays []media.Overlay
	for i, scene := range plan.Scenes {
		if err := ctx.Err(); err != nil {
			return none, err
		}
		outputPath := filepath.Join(overlayDir, fmt.Sprintf("scene-%02d.mov", i))
		returned, err := render(ctx, scene, inputs.Project, outputPath)
		if err != nil {
			return none, err
		}
		if filepath.Clean(returned) != filepath.Clean(outputPath) || !regularFile(outputPath) {
			return none, media.ErrPath
		}
		overlay := media.Overlay{Path: outputPath, Scene: scene}
		if err := media.VerifyOverlay(ctx, job.FFmpeg, job.FFprobe, inputs.Project, overlay); err != nil {
			return none, err
		}
		if job.Verified != nil {
			if err := job.Verified(ctx, overlay); err != nil {
				return none, err
			}
		}
		overlays = append(overlays, overlay)
	}

	if err := stageGate(ctx, job.Stage, "compose"); err != nil {
		return none, err
	}
	state, inputs, plan, err = refresh()
	if err != nil {
		return none, err
	}
	if digest(plan) != initialPlanHash || digest([]any{inputs.Project.ID, inputs.Project.SourceHash, inputs.Project.DurationMS, inputs.Project.Width, inputs.Project.Height}) != initialProjectHash {
		return none, ErrConflict
	}
	var ass []byte
	if plan.Captions.Enabled {
		ass, err = captions.GenerateASS(inputs.Project, inputs.Transcript)
		if err != nil {
			return none, err
		}
	}
	partial, err := media.ComposeOverlays(ctx, job.FFmpeg, job.FFprobe, composeDir, inputs.Project, ass, overlays, progress)
	if err != nil {
		return none, err
	}
	if err := stageGate(ctx, job.Stage, "verify"); err != nil {
		return none, err
	}
	state, inputs, plan, err = refresh()
	if err != nil {
		return none, err
	}
	if digest(plan) != initialPlanHash || digest([]any{inputs.Project.ID, inputs.Project.SourceHash, inputs.Project.DurationMS, inputs.Project.Width, inputs.Project.Height}) != initialProjectHash {
		return none, ErrConflict
	}
	info, err := media.Probe(ctx, job.FFprobe, partial)
	if err != nil {
		return none, err
	}
	file, err := os.Stat(partial)
	if err != nil || !file.Mode().IsRegular() || file.Size() == 0 || info.Width != plan.Output.Width || info.Height != plan.Output.Height || info.FPS != float64(plan.Output.FPS) {
		return none, media.ErrVerify
	}
	if err := ctx.Err(); err != nil {
		return none, err
	}
	rel, err := filepath.Rel(filepath.Join(job.ProjectDir, "exports"), partial)
	if err != nil || strings.HasPrefix(rel, "..") {
		return none, media.ErrPath
	}
	if err := exports.Link(filepath.FromSlash(rel), name); err != nil {
		return none, err
	}
	return ExportArtifact{Path: filepath.Join(job.ProjectDir, "exports", name), SHA256: info.SHA256, Size: file.Size()}, nil
}

func stageGate(ctx context.Context, stage Stage, name string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if stage == nil {
		return nil
	}
	return stage(name)
}

func mediaPath(path string) bool {
	return filepath.IsAbs(path) && filepath.Base(path) != "." && !strings.Contains(filepath.Clean(path)[len(filepath.VolumeName(path)):], ":")
}

func regularFile(path string) bool {
	info, err := os.Lstat(path)
	return err == nil && info.Mode().IsRegular() && info.Size() > 0
}

func openProjectRoot(path, projectID string) (*os.Root, error) {
	if !filepath.IsAbs(path) || filepath.Base(filepath.Clean(path)) != projectID {
		return nil, ErrConflict
	}
	stat, err := os.Lstat(path)
	if err != nil || !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 {
		return nil, media.ErrComposeDir
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, media.ErrComposeDir
	}
	return root, nil
}
