package store

import (
	"errors"
	"testing"

	"cutpilot/internal/workflow"
)

func TestCancelReviewAndProductionNeverReleasesForeignLease(t *testing.T) {
	for _, stage := range []string{"awaiting_confirmation", "render", "compose", "verify"} {
		t.Run(stage, func(t *testing.T) {
			ctx := t.Context()
			f := selectedReview(t)
			id := f.Submit.RunID
			cancel := func(s *workflow.ReviewState) (workflow.ReviewEffects, error) { return s.Cancel() }
			if stage != "awaiting_confirmation" {
				if _, _, err := f.command(ctx, testOwner, f.Confirm); err != nil {
					t.Fatal(err)
				}
				for _, next := range []string{"render", "compose", "verify"} {
					if err := AdvanceProduction(ctx, f.path, id, testOwner, next, nil); err != nil {
						t.Fatal(err)
					}
					if next == stage {
						break
					}
				}
				if _, err := UpdateReview(ctx, f.path, id, "other", cancel); !errors.Is(err, workflow.ErrConflict) {
					t.Fatal("foreign cancellation", err)
				}
				f.owner(t, testOwner)
			}
			if e, err := UpdateReview(ctx, f.path, id, testOwner, cancel); err != nil || len(e.Events) != 1 || e.Events[0] != "run.cancelled" {
				t.Fatal("cancel", e, err)
			}
			f.owner(t, "")
			if e, err := UpdateReview(ctx, f.path, id, testOwner, cancel); err != nil || len(e.Events) != 0 {
				t.Fatal("replay", e, err)
			}
			if err := AdvanceProduction(ctx, f.path, id, testOwner, workflow.Failed, nil); !errors.Is(err, workflow.ErrConflict) {
				t.Fatal("late failure", err)
			}
			db, err := open(f.path, "ro")
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			var running int
			if err := db.QueryRowContext(ctx, `SELECT count(*) FROM steps WHERE run_id=? AND status='running'`, id).Scan(&running); err != nil || running != 0 {
				t.Fatal("cancelled run still has running steps", err)
			}
		})
	}
}
