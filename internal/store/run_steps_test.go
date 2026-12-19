package store

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"cutpilot/internal/workflow"
)

func approvedReview(t *testing.T) reviewFixture {
	t.Helper()
	f := selectedReview(t)
	if _, e, err := f.command(t.Context(), testOwner, f.Confirm); err != nil || e.Dispatch != workflow.StartCompose {
		t.Fatalf("confirm: %+v %v", e, err)
	}
	return f
}

// The storage tests exercise file identity and transaction semantics, not video
// decoding. Production media verification is the exporter's responsibility.
func storageOutput(t *testing.T, dbPath string) workflow.ExportArtifact {
	t.Helper()
	dir := filepath.Join(filepath.Dir(dbPath), "exports")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	data := []byte("storage-test-content")
	path := filepath.Join(dir, "输出.mp4")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	return workflow.ExportArtifact{Path: path, SHA256: fmt.Sprintf("%x", sha256.Sum256(data)), Size: int64(len(data))}
}

func (f reviewFixture) view(t *testing.T, wantStatus, wantStage, wantOutput string) int64 {
	t.Helper()
	ctx := t.Context()
	s, seq, stage, output, err := ReviewView(ctx, f.path, f.Submit.RunID)
	if err != nil || s.Status != wantStatus || stage != wantStage || output != wantOutput {
		t.Fatalf("wrong view: %+v, %d, %q, %q: %v", s, seq, stage, output, err)
	}
	events, err := ReviewEvents(ctx, f.path, f.Submit.RunID, 0)
	if err != nil || len(events) == 0 || events[len(events)-1].Seq != seq {
		t.Fatalf("cursor %d does not match events: %+v %v", seq, events, err)
	}
	return seq
}

func TestSQLiteLatestReviewIgnoresLegacyRuns(t *testing.T) {
	ctx := t.Context()
	f := newReviewDB(t)
	path := filepath.Join(t.TempDir(), "empty.db")
	if err := Create(ctx, path, f.live.Project); err != nil {
		t.Fatal(err)
	}
	if id, err := LatestReviewID(ctx, path); err != nil || id != "" {
		t.Fatalf("empty project: %s %v", id, err)
	}
	newer, err := workflow.NewReview("newer", "", f.live)
	if err != nil {
		t.Fatal(err)
	}
	if err := CreateReview(ctx, f.path, testOwner, newer); err != nil {
		t.Fatal(err)
	}
	db, err := open(f.path, "rw")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(ctx, `INSERT INTO runs(id,project_id,instruction,status,created_at,updated_at)
		VALUES('legacy',?,'','completed','now','now')`, f.live.Project.ID); err != nil {
		t.Fatal(err)
	}
	if id, err := LatestReviewID(ctx, f.path); err != nil || id != newer.RunID {
		t.Fatalf("wrong latest review: %s %v", id, err)
	}
	f.view(t, workflow.Running, "plan", "")
}

func TestSQLiteProductionOrderArtifactAndReplay(t *testing.T) {
	ctx := t.Context()
	f := approvedReview(t)
	id := f.Submit.RunID
	artifact := storageOutput(t, f.path)
	seq := f.view(t, workflow.Running, "plan", "")
	for _, bad := range []struct {
		owner, stage string
		out          *workflow.ExportArtifact
	}{{testOwner, "compose", nil}, {testOwner, "verify", nil}, {testOwner, "completed", nil}, {testOwner, "completed", &artifact},
		{testOwner, "render", &artifact}, {testOwner, "invalid", nil}, {"other", "render", nil}, {"other", "failed", nil}} {
		if err := AdvanceProduction(ctx, f.path, id, bad.owner, bad.stage, bad.out); !errors.Is(err, workflow.ErrConflict) {
			t.Fatalf("unexpected result for %+v: %v", bad, err)
		}
	}
	if got := f.view(t, workflow.Running, "plan", ""); got != seq {
		t.Fatal("rejection appended events")
	}
	for _, stage := range []string{"render", "compose", "verify"} {
		if err := AdvanceProduction(ctx, f.path, id, testOwner, stage, nil); err != nil {
			t.Fatal(err)
		}
		if err := AdvanceProduction(ctx, f.path, id, testOwner, stage, nil); !errors.Is(err, workflow.ErrConflict) {
			t.Fatalf("duplicate %s: %v", stage, err)
		}
		f.view(t, workflow.Running, stage, "")
		f.owner(t, testOwner)
	}
	bad := artifact
	bad.Size++
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "completed", &bad); err == nil {
		t.Fatal("wrong size accepted")
	}
	bad = artifact
	bad.Path = filepath.Join(filepath.Dir(f.path), "source.mp4")
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "completed", &bad); err == nil {
		t.Fatal("non-export path accepted")
	}
	f.owner(t, testOwner)
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "completed", &artifact); err != nil {
		t.Fatal(err)
	}
	f.owner(t, "")
	f.view(t, "completed", "verify", artifact.Path)
	pid, got, err := ReviewArtifact(ctx, f.path, id)
	if err != nil || pid != f.live.Project.ID || got != artifact {
		t.Fatalf("artifact lookup: project=%q artifact=%+v err=%v", pid, got, err)
	}
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "completed", &artifact); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("completed again: %v", err)
	}
	events, err := ReviewEvents(ctx, f.path, id, seq)
	if err != nil {
		t.Fatal(err)
	}
	var eventKinds []string
	for _, e := range events {
		eventKinds = append(eventKinds, e.Type+":"+e.Stage)
	}
	if !slices.Equal(eventKinds, []string{"stage.started:render", "stage.completed:render", "stage.started:compose", "stage.completed:compose",
		"stage.started:verify", "stage.completed:verify", "run.completed:"}) {
		t.Fatalf("incorrect production events: %v", eventKinds)
	}
	if err := os.WriteFile(artifact.Path, make([]byte, artifact.Size), 0600); err != nil {
		t.Fatal(err)
	}
	if pid, got, err := ReviewArtifact(ctx, f.path, id); err == nil || pid != f.live.Project.ID || got.Path != "" {
		t.Fatalf("changed artifact remained usable: project=%q artifact=%+v err=%v", pid, got, err)
	}
	f.view(t, "completed", "verify", "")
	if err := os.Remove(artifact.Path); err != nil {
		t.Fatal(err)
	}
	if pid, got, err := ReviewArtifact(ctx, f.path, id); err == nil || pid != f.live.Project.ID || got.Path != "" {
		t.Fatalf("removed artifact remained usable: project=%q artifact=%+v err=%v", pid, got, err)
	}
	f.view(t, "completed", "verify", "")
}

func TestSQLiteProductionRecoveryAndFailure(t *testing.T) {
	ctx := t.Context()
	f := selectedReview(t)
	id := f.Submit.RunID
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "render", nil); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("unapproved advance: %v", err)
	}
	if _, _, err := f.command(ctx, testOwner, f.Confirm); err != nil {
		t.Fatal(err)
	}
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "render", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := UpdateReview(ctx, f.path, id, testOwner, reopen); err != nil {
		t.Fatal(err)
	}
	f.view(t, workflow.Interrupted, "render", "")
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "compose", nil); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("advanced without resuming: %v", err)
	}
	if _, err := UpdateReview(ctx, f.path, id, "new-host", func(s *workflow.ReviewState) (workflow.ReviewEffects, error) { return s.Resume(f.live) }); err != nil {
		t.Fatal(err)
	}
	f.view(t, workflow.Running, "render", "")
	if err := AdvanceProduction(ctx, f.path, id, "new-host", "compose", nil); err != nil {
		t.Fatal(err)
	}
	if err := AdvanceProduction(ctx, f.path, id, "new-host", "failed", nil); err != nil {
		t.Fatal(err)
	}
	f.owner(t, "")
	f.view(t, workflow.Failed, "compose", "")
	if err := AdvanceProduction(ctx, f.path, id, "new-host", "verify", nil); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("resurrected failed production: %v", err)
	}
}

func TestSQLiteProductionCompletionRollback(t *testing.T) {
	ctx := t.Context()
	f := approvedReview(t)
	id := f.Submit.RunID
	for _, stage := range []string{"render", "compose", "verify"} {
		if err := AdvanceProduction(ctx, f.path, id, testOwner, stage, nil); err != nil {
			t.Fatal(err)
		}
	}
	artifact := storageOutput(t, f.path)
	db, err := open(f.path, "rw")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_completion BEFORE INSERT ON events WHEN NEW.type='run.completed'
		BEGIN SELECT RAISE(ABORT, 'injected failure'); END`); err != nil {
		t.Fatal(err)
	}
	seq := f.view(t, workflow.Running, "verify", "")
	if err := AdvanceProduction(ctx, f.path, id, testOwner, "completed", &artifact); err == nil {
		t.Fatal("failed event committed")
	}
	f.owner(t, testOwner)
	if f.view(t, workflow.Running, "verify", "") != seq {
		t.Fatal("partial event committed")
	}
	var count int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM artifacts`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("partial artifact committed: %d %v", count, err)
	}
}
