package store

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"example.com/cutpilot/internal/domain"
)

func testState() domain.State {
	state := domain.NewState()
	state.Assets["asset-1"] = domain.Asset{ID: "asset-1", Role: "main", DurationUS: 10_000_000}
	state.Clips = []domain.Clip{{ID: "clip-1", AssetID: "asset-1", Source: domain.Range{Start: 0, End: 10_000_000}}}
	state.Words = []domain.Word{{ID: "word-1", Source: domain.Range{Start: 100, End: 200}, Text: "你好"}}
	return state
}

func testTurn(projectID, id string, base uint64) domain.Turn {
	return domain.Turn{
		ID: id, ProjectID: projectID, BaseRevision: base, Actor: "user",
		Ops: []domain.Op{{Kind: domain.OpEditWord, WordID: "word-1", Text: "世界"}},
	}
}

func TestStoreCreateManifestFailureRollsBackProject(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	if err := os.WriteFile(filepath.Join(dir, "manifest.json.tmp"), []byte("occupied"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Create(context.Background(), "project-retry", testState()); err == nil {
		t.Fatal("Create succeeded with an occupied manifest temporary path")
	}
	if err := os.Remove(filepath.Join(dir, "manifest.json.tmp")); err != nil {
		t.Fatal(err)
	}

	project, err := store.Create(context.Background(), "project-retry", testState())
	if err != nil {
		t.Fatalf("Create after manifest failure = %v", err)
	}
	if project.ProjectID != "project-retry" {
		t.Fatalf("created project id = %q", project.ProjectID)
	}
}

func TestStoreCreateApplyReopenAndIdempotency(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	project, err := store.Create(ctx, "项目-🎬", testState())
	if err != nil {
		t.Fatal(err)
	}
	if project.Revision != 0 || project.State.Words[0].Text != "你好" {
		t.Fatalf("initial project = %#v", project)
	}

	turn := testTurn(project.ProjectID, "turn-1", 0)
	committed, err := store.ApplyTurn(ctx, turn)
	if err != nil {
		t.Fatal(err)
	}
	if committed.Duplicate || committed.Project.Revision != 1 || committed.Project.State.Words[0].Text != "世界" {
		t.Fatalf("commit result = %#v", committed)
	}
	duplicate, err := store.ApplyTurn(ctx, turn)
	if err != nil {
		t.Fatal(err)
	}
	if !duplicate.Duplicate || duplicate.Project.Revision != 1 || duplicate.Project.State.Words[0].Text != "世界" {
		t.Fatalf("duplicate result = %#v", duplicate)
	}

	conflict := testTurn(project.ProjectID, "turn-1", 0)
	conflict.Ops[0].Text = "冲突"
	if _, err := store.ApplyTurn(ctx, conflict); !errors.Is(err, ErrTurnConflict) {
		t.Fatalf("conflicting duplicate error = %v", err)
	}
	stale := testTurn(project.ProjectID, "turn-2", 0)
	if _, err := store.ApplyTurn(ctx, stale); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("stale turn error = %v", err)
	}
	loaded, err := store.Load(ctx, project.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(loaded.State, committed.Project.State) || loaded.Revision != 1 {
		t.Fatalf("loaded project = %#v", loaded)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}

	store, err = Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	reopened, err := store.Load(ctx, project.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(reopened.State, loaded.State) || reopened.Revision != loaded.Revision {
		t.Fatalf("reopened project = %#v", reopened)
	}
}

func TestStoreDuplicateTurnReturnsHistoricalSnapshotAfterLaterTurn(t *testing.T) {
	ctx := context.Background()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	project, err := store.Create(ctx, "project-history", testState())
	if err != nil {
		t.Fatal(err)
	}
	turnA := testTurn(project.ProjectID, "turn-a", 0)
	if _, err := store.ApplyTurn(ctx, turnA); err != nil {
		t.Fatal(err)
	}
	turnB := testTurn(project.ProjectID, "turn-b", 1)
	turnB.Ops[0].Text = "后来"
	if _, err := store.ApplyTurn(ctx, turnB); err != nil {
		t.Fatal(err)
	}
	duplicate, err := store.ApplyTurn(ctx, turnA)
	if err != nil {
		t.Fatal(err)
	}
	if !duplicate.Duplicate || duplicate.Project.Revision != 1 || duplicate.Project.SnapshotID != "snapshot-1" || duplicate.Project.State.Words[0].Text != "世界" {
		t.Fatalf("historical duplicate = %#v", duplicate)
	}
	current, err := store.Load(ctx, project.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	if current.Revision != 2 || current.State.Words[0].Text != "后来" {
		t.Fatalf("current project changed by duplicate = %#v", current)
	}
}

func TestStoreRejectsSnapshotRevisionMismatch(t *testing.T) {
	ctx := context.Background()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	project, err := store.Create(ctx, "project-revision", testState())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(`UPDATE snapshots SET revision = 1 WHERE project_id = ? AND snapshot_id = ?`, project.ProjectID, project.SnapshotID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Load(ctx, project.ProjectID); !errors.Is(err, ErrCorruptSnapshot) {
		t.Fatalf("snapshot revision mismatch error = %v", err)
	}
}

func TestStoreRejectsCorruptSnapshot(t *testing.T) {
	ctx := context.Background()
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	project, err := store.Create(ctx, "project-1", testState())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(`UPDATE snapshots SET digest = ? WHERE project_id = ? AND snapshot_id = ?`, strings.Repeat("0", 64), project.ProjectID, project.SnapshotID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Load(ctx, project.ProjectID); !errors.Is(err, ErrCorruptSnapshot) {
		t.Fatalf("corrupt snapshot error = %v", err)
	}
}

func TestStoreRejectsDuplicateProject(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	if _, err := store.Create(context.Background(), "project-1", testState()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Create(context.Background(), "project-1", testState()); !errors.Is(err, ErrProjectExists) {
		t.Fatalf("duplicate project error = %v", err)
	}
}
