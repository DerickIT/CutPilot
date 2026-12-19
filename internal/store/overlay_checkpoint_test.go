package store

import (
	"database/sql"
	"errors"
	"strings"
	"testing"

	"cutpilot/internal/workflow"
)

func TestOverlayCheckpointScopedToApprovedSceneAndLease(t *testing.T) {
	ctx := t.Context()
	f := newReviewDB(t)
	f.submit(t)
	f.settle(t)
	f.Confirm.Revision = f.load(t).Revision
	if _, _, err := f.command(ctx, testOwner, f.Confirm); err != nil {
		t.Fatal(err)
	}
	state := f.load(t)
	scene := state.EffectivePlan.Scenes[0]
	a := workflow.ExportArtifact{Path: "scene-TEST.mov", Size: 123, SHA256: strings.Repeat("a", 64)}
	if SaveOverlayCheckpoint(ctx, f.path, testOwner, state, scene, a) == nil {
		t.Fatal("checkpoint before render")
	}
	if err := AdvanceProduction(ctx, f.path, state.RunID, testOwner, "render", nil); err != nil {
		t.Fatal(err)
	}
	if SaveOverlayCheckpoint(ctx, f.path, "other", state, scene, a) == nil {
		t.Fatal("wrong lease accepted")
	}
	if err := SaveOverlayCheckpoint(ctx, f.path, testOwner, state, scene, a); err != nil {
		t.Fatal(err)
	}
	changed := scene
	changed.Props.Title += "!"
	if _, err := OverlayCheckpoint(ctx, f.path, state, changed); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("modified props hit cache", err)
	}
	if SaveOverlayCheckpoint(ctx, f.path, testOwner, state, changed, a) == nil {
		t.Fatal("modified scene saved")
	}
	if _, err := UpdateReview(ctx, f.path, state.RunID, testOwner, reopen); err != nil {
		t.Fatal(err)
	}
	if SaveOverlayCheckpoint(ctx, f.path, testOwner, state, scene, a) == nil {
		t.Fatal("late checkpoint after interruption")
	}
	if got, err := OverlayCheckpoint(ctx, f.path, f.load(t), scene); err != nil || got != a {
		t.Fatal("lost verified scene", err)
	}
}
