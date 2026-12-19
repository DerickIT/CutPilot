package app

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cutpilot/internal/domain"
	"cutpilot/internal/media"
	"cutpilot/internal/project"
	"cutpilot/internal/store"
	"cutpilot/internal/workflow"
)

func TestRunOwnerChild(t *testing.T) {
	if os.Getenv("CUTPILOT_TEST_OWNER_CHILD") == "1" {
		fmt.Println(newRunOwner())
	}
}

func exitedTestOwner(t *testing.T) string {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestRunOwnerChild$")
	cmd.Env = append(os.Environ(), "CUTPILOT_TEST_OWNER_CHILD=1")
	data, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	owner, _, _ := strings.Cut(string(data), "\n")
	owner = strings.TrimSpace(owner)
	if !ownerExited(owner) {
		t.Fatal("exited helper not recognized")
	}
	return owner
}

func TestReopenOrphanedPaidStagesNeverDispatch(t *testing.T) {
	ctx, dir := t.Context(), t.TempDir()
	old, current := exitedTestOwner(t), newRunOwner()
	for _, owner := range []string{current, newRunOwner(), "", "legacy", "win1:0:1:x", "win1:1:bad:1234567890123456"} {
		if ownerExited(owner) {
			t.Fatal("unverified owner treated as dead")
		}
	}
	lib, err := project.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	p, err := lib.Create(ctx, filepath.Join(dir, "synthetic.mp4"), "offline", media.Info{
		SHA256: strings.Repeat("a", 64), DurationMS: 30000, Width: 1920, Height: 1080,
	})
	if err != nil {
		t.Fatal(err)
	}
	db, err := lib.DatabasePath(ctx, p.ID)
	if err != nil {
		t.Fatal(err)
	}
	s := &RunService{library: lib, owner: current, life: ctx}
	for i, stage := range []string{"transcribe", "analysis_ready", "plan"} {
		id := fmt.Sprintf("run_%s_%032x", p.ID[4:], i+1)
		if created, err := store.BeginAnalysis(ctx, db, id, "", old); err != nil || !created {
			t.Fatal("begin", err)
		}
		tr := domain.Transcript{SchemaVersion: 1, Provider: "offline", Model: "test", SourceHash: p.SourceHash,
			Segments: []domain.TranscriptSegment{{EndMS: 1000, Text: "fixture"}}}
		if stage != "transcribe" {
			if err := store.SaveTranscript(ctx, db, id, old, tr); err != nil {
				t.Fatal(err)
			}
		}
		if stage == "plan" {
			state, err := workflow.NewReview(id, "", workflow.ReviewContext{Project: p.Project, Transcript: tr,
				ResourcesHash: "offline", NextAttempt: workflow.PlanningAttempt{ID: "a", ConnectionID: "c", Authorized: true}})
			if err != nil || store.BeginPlanning(ctx, db, old, state) != nil {
				t.Fatal("planning", err)
			}
		}
		v, err := s.GetSnapshot(ctx, id)
		wantStage := stage
		if stage == "analysis_ready" {
			wantStage = "transcribe" // Planning did not start; retain the successful transcript.
			got, err := store.LoadTranscript(ctx, db, id)
			if err != nil || len(got.Segments) != 1 || got.Segments[0].Text != "fixture" {
				t.Fatal("lost committed transcript", err)
			}
		}
		if err != nil || v.Stage != wantStage || v.Status != workflow.Interrupted || v.Review != nil {
			t.Fatal("dead host checkpoint", stage, v, err)
		}
		if s.Resume(ctx, id) == nil || s.busy() {
			t.Fatal("ambiguous paid stage retried")
		}
		again, err := s.GetSnapshot(ctx, id)
		if err != nil || again.LastSeq != v.LastSeq || again.Status != workflow.Interrupted {
			t.Fatal("reopen not idempotent", err)
		}
		if owner, err := store.ReviewOwner(ctx, db, id); err != nil || owner != "" {
			t.Fatal("orphan lease retained", err)
		}
	}
}
