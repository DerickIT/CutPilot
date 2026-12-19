package app

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cutpilot/internal/domain"
	"cutpilot/internal/media"
	"cutpilot/internal/project"
	"cutpilot/internal/store"
	"cutpilot/internal/workflow"
)

func TestRunCancellationAcrossPlanningHandoff(t *testing.T) {
	for _, stage := range []string{"transcribe", "analysis_ready", "plan"} {
		t.Run(stage, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			dir := t.TempDir()
			lib, err := project.Open(dir)
			if err != nil {
				t.Fatal(err)
			}
			p, err := lib.Create(ctx, filepath.Join(dir, "offline.mp4"), "test", media.Info{
				SHA256: strings.Repeat("a", 64), DurationMS: 30000, Width: 1920, Height: 1080,
			})
			if err != nil {
				t.Fatal(err)
			}
			db, err := lib.DatabasePath(ctx, p.ID)
			if err != nil {
				t.Fatal(err)
			}
			id := "run_" + p.ID[4:] + "_" + strings.Repeat("b", 32)
			s := &RunService{library: lib, owner: "owner", life: ctx}
			if created, err := store.BeginAnalysis(ctx, db, id, "", s.owner); !created || err != nil {
				t.Fatal("begin", err)
			}
			tr := domain.Transcript{SchemaVersion: 1, Provider: "offline", Model: "test", SourceHash: p.SourceHash,
				Segments: []domain.TranscriptSegment{{EndMS: 1000, Text: "fixture"}}}
			if stage != "transcribe" {
				if err := store.SaveTranscript(ctx, db, id, s.owner, tr); err != nil {
					t.Fatal(err)
				}
			}
			state, err := workflow.NewReview(id, "", workflow.ReviewContext{Project: p.Project, Transcript: tr,
				ResourcesHash: "test", NextAttempt: workflow.PlanningAttempt{ID: "a", ConnectionID: "c", Authorized: true}})
			if err != nil {
				t.Fatal(err)
			}
			if stage == "plan" {
				if err := store.BeginPlanning(ctx, db, s.owner, state); err != nil {
					t.Fatal(err)
				}
			}
			if stage != "analysis_ready" {
				other := &RunService{library: lib, owner: "different", life: ctx}
				if !errors.Is(other.Cancel(ctx, id), workflow.ErrConflict) {
					t.Fatal("foreign lease cancelled")
				}
			}
			a := &execution{id: id, project: p.ID, db: db}
			var stoppedAfterCommit bool
			s.launch(a, func(job context.Context) {
				<-job.Done()
				v, err := s.GetSnapshot(ctx, id)
				stoppedAfterCommit = err == nil && v.Status == workflow.Cancelled
			})
			if err := s.Cancel(ctx, id); err != nil || !stoppedAfterCommit || s.busy() {
				t.Fatal("cancel did not wait for durable stop", err)
			}
			if err := s.Cancel(ctx, id); err != nil || s.Resume(ctx, id) == nil {
				t.Fatal("cancel replay or resume", err)
			}
			if store.SaveTranscript(ctx, db, id, s.owner, tr) == nil || store.BeginPlanning(ctx, db, s.owner, state) == nil {
				t.Fatal("late work revived cancelled run")
			}
			if owner, err := store.ReviewOwner(ctx, db, id); err != nil || owner != "" {
				t.Fatal("lease not released", err)
			}
			events, err := s.ListEvents(ctx, id, 0)
			if err != nil || len(events) < 2 || events[len(events)-1].Type != "run.cancelled" || events[len(events)-2].Type == "run.cancelled" {
				t.Fatal("missing or duplicate cancellation", err)
			}
		})
	}
}
