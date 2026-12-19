package project

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cutpilot/internal/domain"
	"cutpilot/internal/media"
)

func TestLibraryBoundaries(t *testing.T) {
	ctx := t.Context()
	if _, err := Open("relative"); err == nil {
		t.Fatal("relative root")
	}
	root := t.TempDir()
	l, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(root, "源 文件.mp4")
	if err := os.WriteFile(path, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{".", "../private", "prj_..", path, `prj_a\..\file`} {
		if db, err := l.DatabasePath(ctx, id); err == nil || db != "" {
			t.Fatal("untrusted database path", db)
		}
		if _, err := l.Get(ctx, id); err == nil {
			t.Fatal(id)
		}
	}
	for _, name := range []string{"\t  ", "a\x00b", strings.Repeat("字", 121)} {
		if ValidateName(name) == nil {
			t.Fatal(name)
		}
	}
	info := media.Info{Width: 1920, Height: 1080, DurationMS: 30000, SHA256: strings.Repeat("ab", 32)}
	// Private test seam: exercise directory rules, not the SQLite driver.
	var record domain.Project
	l.create = func(_ context.Context, db string, p domain.Project) error {
		if !idPattern.MatchString(p.ID) || db != filepath.Join(l.root, p.ID, "project.db") {
			t.Fatalf("unsafe path %s", db)
		}
		record = p
		return os.WriteFile(db, []byte("test only"), 0600)
	}
	l.load = func(_ context.Context, db string) (domain.Project, error) { return record, nil }
	result, err := l.Create(ctx, path, " ../显示名称 ", info)
	if err != nil || result.Name != "../显示名称" {
		t.Fatal(result, err)
	}
	rows, err := l.List(ctx)
	if err != nil || len(rows) != 1 || rows[0] != result {
		t.Fatal(rows, err)
	}
	if err := os.Rename(path, path+".moved"); err != nil {
		t.Fatal(err)
	}
	got, err := l.Get(ctx, result.ID)
	if err != nil || !got.MissingSource {
		t.Fatal(got, err)
	}
	record.ID = "wrong"
	if _, err := l.Get(ctx, result.ID); !errors.Is(err, ErrRecord) {
		t.Fatal(err)
	}
}

func TestFailedImportDoesNotLeaveEmptyProject(t *testing.T) {
	l, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	l.create = func(context.Context, string, domain.Project) error { return errors.New("private detail") }
	info := media.Info{Width: 1920, Height: 1080, DurationMS: 30000, SHA256: strings.Repeat("ab", 32)}
	if _, err := l.Create(t.Context(), filepath.Join(l.root, "test.mp4"), "名称", info); err != ErrLibrary {
		t.Fatal(err)
	}
	if entries, err := os.ReadDir(l.root); err != nil || len(entries) != 0 {
		t.Fatal(entries, err)
	}
}
