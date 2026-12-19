package workflow

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"cutpilot/internal/captions"
	"cutpilot/internal/media"
)

// CaptionExport is the internal, zero-render-task branch. Its caller owns the
// execution lease, a committed review checkpoint and cancellation context.
// No method here is registered as a UI binding or worker tool.
type CaptionExport struct {
	FFmpeg, FFprobe string
	ProjectDir      string // absolute, resolved by the host, never supplied by a plan
}

type ExportArtifact struct {
	Path, SHA256 string
	Size         int64
}

// Run does not set Run status. The caller must commit artifact metadata and
// completion events after publication. A crash can leave an unregistered file.
func (job CaptionExport) Run(ctx context.Context, state *ReviewState, inputs ReviewContext, progress func(int64)) (ExportArtifact, error) {
	var none ExportArtifact
	if err := ctx.Err(); err != nil {
		return none, err
	}
	if state == nil {
		return none, ErrConflict
	}
	plan, err := state.ApprovedPlan(inputs)
	if err != nil {
		return none, err
	}
	if len(plan.Scenes) != 0 || !plan.Captions.Enabled {
		return none, errors.New("不能将带动效的方案降级为纯字幕")
	}
	ass, err := captions.GenerateASS(inputs.Project, inputs.Transcript)
	if err != nil {
		return none, err
	}
	if !filepath.IsAbs(job.ProjectDir) || filepath.Base(job.ProjectDir) != state.ProjectID {
		return none, ErrConflict
	}
	root, err := os.OpenRoot(job.ProjectDir)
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
	// Keep the source and destination on one volume. Never derive path components
	// from user names, provider data or raw run IDs.
	name := "cutpilot-" + digest(state.Approval) + ".mp4"
	if _, err := exports.Lstat(name); !errors.Is(err, fs.ErrNotExist) {
		return none, ErrConflict
	}
	dir := filepath.Join(job.ProjectDir, "exports")
	work, err := os.MkdirTemp(dir, ".partial-")
	if err != nil {
		return none, err
	}
	defer exports.Remove(filepath.Base(work)) // only if empty
	partial, err := media.ComposeCaptions(ctx, job.FFmpeg, job.FFprobe, work, inputs.Project, ass, progress)
	if err != nil {
		return none, err
	}
	rel := filepath.Join(filepath.Base(work), filepath.Base(partial))
	defer exports.Remove(rel)
	info, err := media.Probe(ctx, job.FFprobe, partial)
	if err != nil {
		return none, err
	}
	file, err := exports.Lstat(rel)
	if err != nil || !file.Mode().IsRegular() || file.Size() == 0 || info.Width != plan.Output.Width || info.Height != plan.Output.Height || info.FPS != float64(plan.Output.FPS) {
		return none, media.ErrVerify
	}
	if err := ctx.Err(); err != nil {
		return none, err
	}
	// A same-volume link atomically exposes the complete file and fails on an
	// existing destination, unlike a replacing rename. Unlink the temporary name
	// on return. Unsupported filesystems fail closed rather than copying in place.
	if err := exports.Link(rel, name); err != nil {
		return none, err
	}
	return ExportArtifact{Path: filepath.Join(dir, name), SHA256: info.SHA256, Size: file.Size()}, nil
}
