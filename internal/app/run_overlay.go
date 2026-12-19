package app

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"

	"cutpilot/internal/domain"
	"cutpilot/internal/media"
	"cutpilot/internal/store"
	"cutpilot/internal/workflow"
)

var overlayName = regexp.MustCompile(`^scene-[A-Z2-7]+\.mov$`)

// Never open a path chosen by a DB row. All cache operations use a single
// private, flat directory and a generated basename relative to the project.
func overlayRoot(db string) (*os.Root, error) {
	project, err := os.OpenRoot(filepath.Dir(db))
	if err != nil {
		return nil, err
	}
	defer project.Close()
	const name = ".overlay-cache"
	if err := project.Mkdir(name, 0700); err != nil && !os.IsExist(err) {
		return nil, err
	}
	st, err := project.Lstat(name)
	if err != nil || !st.IsDir() || st.Mode()&os.ModeSymlink != 0 {
		return nil, media.ErrPath
	}
	return project.OpenRoot(name)
}

func copyOverlay(ctx context.Context, src, dst *os.File, size int64) (string, error) {
	h := sha256.New()
	if size <= 0 || size > 4<<30 {
		return "", media.ErrOverlay
	}
	out := io.MultiWriter(dst, h)
	for left := size; left > 0; {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		n, err := io.CopyN(out, src, min(left, 1<<20))
		if err != nil {
			return "", err
		}
		left -= n
	}
	return fmt.Sprintf("%x", h.Sum(nil)), ctx.Err()
}

func (s *RunService) restoreOverlay(ctx context.Context, db string, state *workflow.ReviewState, scene domain.Scene, p domain.Project, path string) bool {
	a, err := store.OverlayCheckpoint(ctx, db, state, scene)
	if err != nil || !overlayName.MatchString(a.Path) {
		return false
	}
	root, err := overlayRoot(db)
	if err != nil {
		return false
	}
	defer root.Close()
	info, err := root.Lstat(a.Path)
	if err != nil || !info.Mode().IsRegular() || info.Size() != a.Size {
		return false
	}
	src, err := root.Open(a.Path)
	if err != nil {
		return false
	}
	defer src.Close()
	if actual, err := src.Stat(); err != nil || !os.SameFile(info, actual) || actual.Size() != a.Size {
		return false
	}
	dst, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return false
	}
	digest, err := copyOverlay(ctx, src, dst, a.Size)
	if dst.Close() != nil || err != nil || digest != a.SHA256 ||
		media.VerifyOverlay(ctx, s.paths.FFmpeg, s.paths.FFprobe, p, media.Overlay{Path: path, Scene: scene}) != nil {
		_ = os.Remove(path) // only the exclusive work copy just created above
		return false
	}
	return true
}

func (s *RunService) checkpointOverlay(ctx context.Context, db string, state *workflow.ReviewState, o media.Overlay) error {
	root, err := overlayRoot(db)
	if err != nil {
		return err
	}
	defer root.Close()
	src, err := os.Open(o.Path)
	if err != nil {
		return err
	}
	defer src.Close()
	info, err := src.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return media.ErrOverlay
	}
	name := "scene-" + rand.Text() + ".mov"
	dst, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	// The DB row is the publication boundary. Unregistered files cannot hit.
	digest, err := copyOverlay(ctx, src, dst, info.Size())
	if err == nil {
		err = dst.Sync()
	}
	if closeErr := dst.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = store.SaveOverlayCheckpoint(ctx, db, s.owner, state, o.Scene, workflow.ExportArtifact{Path: name, SHA256: digest, Size: info.Size()})
	}
	if err != nil {
		_ = root.Remove(name)
		return err
	}
	s.notifyRun(state.RunID)
	return nil
}
