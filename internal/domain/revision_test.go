package domain

import (
	"reflect"
	"testing"
)

func revisionTurn(id string, base uint64, ops ...Op) Turn {
	return Turn{
		ID:           id,
		ProjectID:    "project-1",
		BaseRevision: base,
		Actor:        "user",
		Ops:          ops,
	}
}

func TestApplyRevisionTurnIsIdempotent(t *testing.T) {
	initial, err := NewRevisionedState("project-1", validState())
	if err != nil {
		t.Fatal(err)
	}
	turn := revisionTurn("turn-1", 0, Op{Kind: OpAddAsset, Asset: &Asset{ID: "b", Role: "audio", DurationUS: 500}})
	committed, inverse, err := ApplyRevisionTurn(initial, turn)
	if err != nil {
		t.Fatal(err)
	}
	if committed.Revision != 1 || committed.State.Assets["b"].ID != "b" {
		t.Fatalf("unexpected first commit: revision=%d state=%#v", committed.Revision, committed.State)
	}

	repeated, repeatedInverse, err := ApplyRevisionTurn(committed, turn)
	if err != nil {
		t.Fatal(err)
	}
	if repeated.Revision != committed.Revision || !reflect.DeepEqual(repeated.State, committed.State) {
		t.Fatalf("duplicate turn changed state: got revision=%d state=%#v", repeated.Revision, repeated.State)
	}
	if !reflect.DeepEqual(repeatedInverse, inverse) {
		t.Fatalf("duplicate turn returned a different inverse: got %#v want %#v", repeatedInverse, inverse)
	}
}

func TestApplyRevisionTurnRejectsIDConflictAndStaleRevision(t *testing.T) {
	initial, err := NewRevisionedState("project-1", validState())
	if err != nil {
		t.Fatal(err)
	}
	turn := revisionTurn("turn-1", 0, Op{Kind: OpAddAsset, Asset: &Asset{ID: "b", DurationUS: 500}})
	committed, _, err := ApplyRevisionTurn(initial, turn)
	if err != nil {
		t.Fatal(err)
	}

	conflict := revisionTurn("turn-1", 0, Op{Kind: OpAddAsset, Asset: &Asset{ID: "c", DurationUS: 500}})
	unchanged, _, err := ApplyRevisionTurn(committed, conflict)
	if err == nil || unchanged.Revision != committed.Revision || !reflect.DeepEqual(unchanged.State, committed.State) {
		t.Fatalf("conflicting duplicate was accepted: state=%#v revision=%d err=%v", unchanged.State, unchanged.Revision, err)
	}

	stale := revisionTurn("turn-2", 0, Op{Kind: OpAddAsset, Asset: &Asset{ID: "d", DurationUS: 500}})
	unchanged, _, err = ApplyRevisionTurn(committed, stale)
	if err == nil || unchanged.Revision != committed.Revision || !reflect.DeepEqual(unchanged.State, committed.State) {
		t.Fatalf("stale turn was accepted: state=%#v revision=%d err=%v", unchanged.State, unchanged.Revision, err)
	}
}

func TestApplyRevisionTurnFailureIsAtomic(t *testing.T) {
	initial, err := NewRevisionedState("project-1", validState())
	if err != nil {
		t.Fatal(err)
	}
	turn := revisionTurn("turn-fail", 0,
		Op{Kind: OpAddAsset, Asset: &Asset{ID: "b", DurationUS: 500}},
		Op{Kind: OpAddAsset, Asset: &Asset{ID: "b", DurationUS: 600}},
	)
	unchanged, _, err := ApplyRevisionTurn(initial, turn)
	if err == nil || unchanged.Revision != 0 || !reflect.DeepEqual(unchanged.State, initial.State) {
		t.Fatalf("failed turn mutated project: state=%#v revision=%d err=%v", unchanged.State, unchanged.Revision, err)
	}
}

func TestInverseTurnRestoresStateAtNewRevision(t *testing.T) {
	initial, err := NewRevisionedState("project-1", validState())
	if err != nil {
		t.Fatal(err)
	}
	turn := revisionTurn("turn-1", 0, Op{Kind: OpAddAsset, Asset: &Asset{ID: "b", DurationUS: 500}})
	committed, inverse, err := ApplyRevisionTurn(initial, turn)
	if err != nil {
		t.Fatal(err)
	}
	undone, _, err := ApplyRevisionTurn(committed, inverse)
	if err != nil {
		t.Fatal(err)
	}
	if undone.Revision != 2 || !reflect.DeepEqual(undone.State, initial.State) {
		t.Fatalf("inverse did not restore state: revision=%d state=%#v want=%#v", undone.Revision, undone.State, initial.State)
	}
}

func TestRevisionTurnRejectsProjectMismatch(t *testing.T) {
	initial, err := NewRevisionedState("project-1", validState())
	if err != nil {
		t.Fatal(err)
	}
	turn := revisionTurn("turn-1", 0, Op{Kind: OpAddAsset, Asset: &Asset{ID: "b", DurationUS: 500}})
	turn.ProjectID = "project-2"
	unchanged, _, err := ApplyRevisionTurn(initial, turn)
	if err == nil || unchanged.Revision != 0 || !reflect.DeepEqual(unchanged.State, initial.State) {
		t.Fatalf("project mismatch was accepted: state=%#v revision=%d err=%v", unchanged.State, unchanged.Revision, err)
	}
}
