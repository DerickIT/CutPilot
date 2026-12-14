package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"

	"example.com/cutpilot/internal/domain"
)

func b1Store(t *testing.T) (*B1Store, string) {
	t.Helper()
	root := t.TempDir()
	s, e := OpenWorkbenchStoreAt(root)
	if e != nil {
		t.Fatal(e)
	}
	return s, root
}
func TestB1EmptyCreateSaveReopen(t *testing.T) {
	ctx := context.Background()
	s, root := b1Store(t)
	loaded, err := s.LoadCurrentProject(ctx)
	if err != nil || loaded.Status != B1LoadEmpty {
		t.Fatalf("initial load %#v %v", loaded, err)
	}
	p, err := s.CreateCurrentProject(ctx, domain.B1Manuscript{Text: "首🙂\r\n尾\n"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if p.Revision != "1" {
		t.Fatalf("revision %s", p.Revision)
	}
	duplicate, err := s.SaveCurrentProject(ctx, p.ProjectID, p.Revision, p.Manuscript, nil)
	if err != nil || duplicate.Revision != "1" {
		t.Fatalf("idempotent %#v %v", duplicate, err)
	}
	updated, err := s.SaveCurrentProject(ctx, p.ProjectID, p.Revision, domain.B1Manuscript{Text: "changed"}, nil)
	if err != nil || updated.Revision != "2" {
		t.Fatalf("update %#v %v", updated, err)
	}
	if _, err = s.SaveCurrentProject(ctx, p.ProjectID, p.Revision, p.Manuscript, nil); !errors.Is(err, ErrB1RevisionConflict) {
		t.Fatalf("stale save: %v", err)
	}
	if err = s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = OpenWorkbenchStoreAt(root)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	loaded, err = s.LoadCurrentProject(ctx)
	if err != nil || loaded.Status != B1LoadReady || loaded.Project.Manuscript.Text != "changed" || loaded.Project.Revision != "2" {
		t.Fatalf("reopen %#v %v", loaded, err)
	}
	if _, err = os.Stat(filepath.Join(root, "CutPilot", "Workbench", "project.db")); err != nil {
		t.Fatal(err)
	}
}
func TestB1CorruptAndUnsupportedSchemaAreNotReset(t *testing.T) {
	s, root := b1Store(t)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(root, "CutPilot", "Workbench", "project.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("PRAGMA user_version=9"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if _, err = OpenWorkbenchStoreAt(root); !errors.Is(err, ErrB1UnsupportedSchema) {
		t.Fatalf("unsupported schema: %v", err)
	}
}
func TestB1SourceReferenceStatus(t *testing.T) {
	ctx := context.Background()
	s, root := b1Store(t)
	defer s.Close()
	path := filepath.Join(root, "sample.mp4")
	if err := os.WriteFile(path, []byte("not read by persistence"), 0600); err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(path)
	source := &domain.B1SourceVideo{SourcePath: path, DisplayName: "sample.mp4", FileSizeBytes: "23", ModifiedTimeUnixNS: "0"}
	source.FileSizeBytes = fmtInt(info.Size())
	source.ModifiedTimeUnixNS = fmtInt(info.ModTime().UnixNano())
	p, err := s.CreateCurrentProject(ctx, domain.B1Manuscript{}, source)
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := s.LoadCurrentProject(ctx)
	if err != nil || loaded.SourceVideoStatus != B1SourceAvailable {
		t.Fatalf("available %#v %v", loaded, err)
	}
	if _, err = s.SaveCurrentProject(ctx, p.ProjectID, p.Revision, p.Manuscript, nil); err != nil {
		t.Fatal(err)
	}
	loaded, err = s.LoadCurrentProject(ctx)
	if err != nil || loaded.SourceVideoStatus != B1SourceNone {
		t.Fatalf("none %#v %v", loaded, err)
	}
}
func TestB1StrictPayloadValidation(t *testing.T) {
	ctx := context.Background()
	tests := []string{
		`{"schema_version":1,"project_id":"0123456789ab4def89abcdef01234567","revision":"1","source_video":null}`,
		`{"schema_version":1,"project_id":"0123456789ab4def89abcdef01234567","revision":"1","manuscript":{},"source_video":null}`,
		`{"schema_version":1,"project_id":"0123456789ab4def89abcdef01234567","revision":"1","manuscript":{"text":""}}`,
	}
	for _, payload := range tests {
		s, _ := b1Store(t)
		if _, err := s.db.ExecContext(ctx, `INSERT INTO current_project(singleton,schema_version,revision,payload) VALUES(1,1,1,?)`, []byte(payload)); err != nil {
			t.Fatal(err)
		}
		if _, err := s.LoadCurrentProject(ctx); !errors.Is(err, ErrB1ProjectCorrupt) {
			t.Fatalf("payload %s error = %v", payload, err)
		}
		_ = s.Close()
	}
}

func TestB1UnsupportedSchemaDoesNotEnableWAL(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "CutPilot", "Workbench")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "project.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("PRAGMA journal_mode=DELETE"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("PRAGMA user_version=9"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenWorkbenchStoreAt(root); !errors.Is(err, ErrB1UnsupportedSchema) {
		t.Fatalf("unsupported schema error = %v", err)
	}
	db, err = sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var mode string
	if err := db.QueryRow("PRAGMA journal_mode").Scan(&mode); err != nil {
		t.Fatal(err)
	}
	if mode != "delete" {
		t.Fatalf("journal mode mutated to %q", mode)
	}
}

func TestB1ConcurrentSaveAcrossConnectionsUsesCAS(t *testing.T) {
	ctx := context.Background()
	s1, root := b1Store(t)
	defer s1.Close()
	p, err := s1.CreateCurrentProject(ctx, domain.B1Manuscript{Text: "base"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	s2, err := OpenWorkbenchStoreAt(root)
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()

	start := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(2)
	errs := make(chan error, 2)
	for i, s := range []*B1Store{s1, s2} {
		i, s := i, s
		go func() {
			defer wg.Done()
			<-start
			_, err := s.SaveCurrentProject(ctx, p.ProjectID, p.Revision, domain.B1Manuscript{Text: "writer-" + strconv.Itoa(i)}, nil)
			errs <- err
		}()
	}
	close(start)
	wg.Wait()
	close(errs)
	successes, conflicts := 0, 0
	for err := range errs {
		switch {
		case err == nil:
			successes++
		case errors.Is(err, ErrB1RevisionConflict):
			conflicts++
		default:
			t.Fatalf("concurrent save error = %v", err)
		}
	}
	if successes != 1 || conflicts != 1 {
		t.Fatalf("successes=%d conflicts=%d", successes, conflicts)
	}
	loaded, err := s1.LoadCurrentProject(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Project.Revision != "2" {
		t.Fatalf("revision = %s", loaded.Project.Revision)
	}
}

func TestB1SaveFailureRollsBackPayloadAndRevision(t *testing.T) {
	ctx := context.Background()
	s, _ := b1Store(t)
	defer s.Close()
	p, err := s.CreateCurrentProject(ctx, domain.B1Manuscript{Text: "before"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`CREATE TRIGGER b1_fail_update BEFORE UPDATE ON current_project BEGIN SELECT RAISE(ABORT, 'injected failure'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveCurrentProject(ctx, p.ProjectID, p.Revision, domain.B1Manuscript{Text: "after"}, nil); err == nil {
		t.Fatal("save unexpectedly succeeded")
	}
	if _, err := s.db.Exec(`DROP TRIGGER b1_fail_update`); err != nil {
		t.Fatal(err)
	}
	loaded, err := s.LoadCurrentProject(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.Project.Revision != "1" || loaded.Project.Manuscript.Text != "before" {
		t.Fatalf("rollback lost atomicity: %#v", loaded.Project)
	}
}

func fmtInt(v int64) string { return strconv.FormatInt(v, 10) }
