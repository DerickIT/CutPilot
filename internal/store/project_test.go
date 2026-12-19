package store

import (
	"context"
	"errors"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"cutpilot/internal/domain"
)

func TestCreateNeverOverwrites(t *testing.T) {
	path := filepath.Join(t.TempDir(), "project.db")
	for _, existing := range []string{"", "not a SQLite database"} {
		if err := os.WriteFile(path, []byte(existing), 0600); err != nil {
			t.Fatal(err)
		}
		if err := Create(t.Context(), path, domain.Project{}); !errors.Is(err, fs.ErrExist) {
			t.Fatalf("expected existing-file error, got %v", err)
		}
		if got, err := os.ReadFile(path); err != nil || string(got) != existing {
			t.Fatalf("existing file changed: %q, %v", got, err)
		}
	}
}

func TestLoadDoesNotCreate(t *testing.T) {
	dir := t.TempDir()
	for _, path := range []string{filepath.Join(dir, "project.db"), filepath.Join(dir, "new", "project.db")} {
		if _, err := Load(t.Context(), path); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("expected missing database, got %v", err)
		}
	}
	if _, err := Load(t.Context(), dir); !errors.Is(err, fs.ErrInvalid) {
		t.Fatalf("expected directory rejection, got %v", err)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("unexpected directory contents: %v, %v", entries, err)
	}
}

func TestCancelledBeforeFilesystemAccess(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	dir := filepath.Join(t.TempDir(), "new")
	path := filepath.Join(dir, "project.db")
	if err := Create(ctx, path, domain.Project{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("create: %v", err)
	}
	if _, err := Load(ctx, path); !errors.Is(err, context.Canceled) {
		t.Fatalf("load: %v", err)
	}
	if _, err := os.Stat(dir); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("unexpected directory after cancellation: %v", err)
	}
}

func TestFailedCreateReleasesReservation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "new", "project.db")
	for range 2 {
		// An unregistered driver or a rejected empty project must fail closed.
		err := Create(t.Context(), path, domain.Project{})
		if err == nil || errors.Is(err, fs.ErrExist) {
			t.Fatalf("unexpected create result: %v", err)
		}
		if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("reservation survived failed creation: %v", err)
		}
	}
}

func TestConcurrentFailedCreatesLeaveNoDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "shared", "project.db")
	const callers = 12
	start := make(chan struct{})
	results := make(chan error, callers)
	for range callers {
		go func() {
			<-start
			results <- Create(t.Context(), path, domain.Project{})
		}()
	}
	close(start)
	for range callers {
		if err := <-results; err == nil {
			t.Error("invalid project created")
		}
	}
	if _, err := os.Stat(path); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("reservation survived failed concurrent creation: %v", err)
	}
}

func TestDataSourceEscapesFileName(t *testing.T) {
	path := filepath.Join(t.TempDir(), "中文 100%23 #&mode=rwc", "project.db")
	for _, mode := range []string{"ro", "rw"} {
		u, err := url.Parse(dataSource(path, mode))
		if err != nil {
			t.Fatal(err)
		}
		if u.Scheme != "file" || u.Host != "" || u.Fragment != "" ||
			u.Path != "/"+strings.TrimPrefix(filepath.ToSlash(path), "/") {
			t.Fatalf("bad SQLite URI: %v", u)
		}
		q := u.Query()
		if !slices.Equal(q["mode"], []string{mode}) || !slices.Contains(q["_pragma"], "foreign_keys(1)") {
			t.Fatalf("bad driver options: %v", q)
		}
	}
}
