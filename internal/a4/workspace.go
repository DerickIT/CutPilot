package a4

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Workspace roots are always new private subdirectories of the OS temp root.
// A source is accepted only after GenerateSyntheticSource created and verified it.
type Workspace struct {
	mu         sync.Mutex
	root       string
	source     string
	sourceInfo os.FileInfo
	closed     bool
}

func NewWorkspace() (*Workspace, error) {
	root, err := os.MkdirTemp("", "cutpilot-a4-")
	if err != nil {
		return nil, errors.New("cannot create A4 workspace")
	}
	return &Workspace{root: root}, nil
}
func (w *Workspace) Root() string {
	if w == nil {
		return ""
	}
	return w.root
}
func (w *Workspace) Close() error {
	if w == nil {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	w.closed = true
	return removeTree(w.root)
}
func (w *Workspace) checkSource(path string) error {
	if w == nil {
		return errors.New("A4 workspace is required")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed || w.source == "" || path != w.source || !within(w.root, path) {
		return errors.New("source is not the generated A4 synthetic source")
	}
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil || !within(w.root, resolved) {
		return errors.New("A4 synthetic source is unavailable")
	}
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() || !os.SameFile(st, w.sourceInfo) || st.Size() != w.sourceInfo.Size() || !st.ModTime().Equal(w.sourceInfo.ModTime()) {
		return errors.New("A4 synthetic source changed")
	}
	return nil
}
func within(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	return err == nil && rel != "." && rel != ".." && !filepath.IsAbs(rel) && !strings.HasPrefix(rel, ".."+string(os.PathSeparator))
}

// GenerateSyntheticSource creates only a fixed eight-second test pattern plus a
// sine wave locally. It never imports any project or user media.
func (r Renderer) GenerateSyntheticSource(ctx context.Context, w *Workspace) (path string, err error) {
	if ctx == nil || w == nil {
		return "", errors.New("A4 context and workspace are required")
	}
	if err = r.configured(); err != nil {
		return "", err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.closed || w.source != "" {
		return "", errors.New("A4 workspace already has a source or is closed")
	}
	ctx, cancel := context.WithTimeout(ctx, RenderTimeout)
	defer cancel()
	dir, err := os.MkdirTemp(w.root, "source-")
	if err != nil {
		return "", errors.New("cannot isolate A4 source generation")
	}
	defer func() {
		if err != nil {
			path = ""
			if cleanupErr := removeTree(dir); cleanupErr != nil {
				err = errors.Join(err, cleanupErr)
			}
		}
	}()
	stage := filepath.Join(dir, "synthetic-stage.mp4")
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=8", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=8", "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-r", "30", "-fps_mode", "cfr", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-t", "8.000000", "-movflags", "+faststart", "-f", "mp4", "-n", stage}
	_, runErr := r.Runner.Run(ctx, r.FFmpegPath, args)
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if runErr != nil {
		return "", errors.New("synthetic source generation failed")
	}
	if err = r.validateOutput(ctx, stage, SyntheticDurationUS, Width, Height); err != nil {
		return "", err
	}
	path, err = publishExclusive(stage, dir, "synthetic-*.mp4")
	if err != nil {
		return "", err
	}
	if err = removeFiles(stage); err != nil {
		return "", err
	}
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		return "", errors.New("generated source is unavailable")
	}
	w.source, w.sourceInfo = path, st
	return path, nil
}
func writeExclusive(dir, pattern string, data []byte) (string, error) {
	f, err := os.CreateTemp(dir, pattern)
	if err != nil {
		return "", errors.New("cannot create exclusive A4 file")
	}
	path := f.Name()
	_, writeErr := f.Write(data)
	closeErr := f.Close()
	if writeErr != nil || closeErr != nil {
		cleanErr := removeFiles(path)
		return "", errors.Join(errors.New("cannot write A4 file"), cleanErr)
	}
	return path, nil
}

// os.CreateTemp uses O_RDWR|O_CREATE|O_EXCL; FFmpeg only writes an unexisting
// staging name in our new private directory. Publication never unlinks a reservation.
func publishExclusive(stage, dir, pattern string) (path string, err error) {
	source, err := os.Open(stage)
	if err != nil {
		return "", errors.New("cannot read A4 staged output")
	}
	defer source.Close()
	target, err := os.CreateTemp(dir, pattern)
	if err != nil {
		return "", errors.New("cannot reserve exclusive A4 output")
	}
	path = target.Name()
	_, copyErr := io.Copy(target, source)
	syncErr := target.Sync()
	closeErr := target.Close()
	if copyErr != nil || syncErr != nil || closeErr != nil {
		cleanErr := removeFiles(path)
		return "", errors.Join(errors.New("cannot publish A4 output"), cleanErr)
	}
	return path, nil
}
func removeFiles(paths ...string) error {
	var failed bool
	for _, p := range paths {
		if p == "" {
			continue
		}
		if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
			failed = true
		}
	}
	if failed {
		return errors.New("A4 temporary file cleanup failed")
	}
	return nil
}
func removeTree(path string) error {
	if path == "" {
		return nil
	}
	if err := os.RemoveAll(path); err != nil {
		return errors.New("A4 isolated directory cleanup failed")
	}
	return nil
}
