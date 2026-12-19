package workflow

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestExportRequiresCurrentCaptionOnlyApproval(t *testing.T) {
	f := ready(t)
	ctx := t.Context()
	dir := filepath.Join(t.TempDir(), f.s.ProjectID)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	job := CaptionExport{ProjectDir: dir}
	if _, err := job.Run(ctx, f.s, f.ctx, nil); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	confirm := f.Confirm
	confirm.Revision = f.s.Revision
	if _, effect, err := f.s.ReviewPlan(confirm, f.ctx); err != nil || effect.Dispatch != StartRender {
		t.Fatal(effect, err)
	}
	if _, err := job.Run(ctx, f.s, f.ctx, nil); err == nil {
		t.Fatal("silently dropped title")
	}
	f = ready(t)
	if _, _, err := f.s.ReviewPlan(f.Select, f.ctx); err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.s.ReviewPlan(f.Confirm, f.ctx); err != nil {
		t.Fatal(err)
	}
	f.ctx.ResourcesHash = "different"
	if _, err := job.Run(ctx, f.s, f.ctx, nil); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "exports")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}
