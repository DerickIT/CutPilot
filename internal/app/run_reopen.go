package app

import (
	"context"
	"database/sql"
	"errors"

	"cutpilot/internal/store"
	"cutpilot/internal/workflow"
)

// Called on project/task open. A process check outside SQLite can only justify
// releasing that exact lease, not whichever lease a later transaction sees.
func (s *RunService) reopenOrphan(ctx context.Context, db, id string) error {
	owner, err := store.ReviewOwner(ctx, db, id)
	if err != nil || owner == "" || owner == s.owner || !ownerExited(owner) {
		return err
	}
	_, _, _, _, analysisErr := store.AnalysisView(ctx, db, id)
	if analysisErr == nil {
		err = store.InterruptAnalysis(ctx, db, id, owner)
	} else if !errors.Is(analysisErr, sql.ErrNoRows) {
		return analysisErr
	} else {
		var effects workflow.ReviewEffects
		effects, err = store.UpdateReview(ctx, db, id, owner, func(state *workflow.ReviewState) (workflow.ReviewEffects, error) {
			return state.Reopen(), nil
		})
		if err == nil && len(effects.Events) == 0 {
			return nil
		}
	}
	if errors.Is(err, workflow.ErrConflict) {
		// A concurrent host may already have interrupted or resumed the run.
		return nil
	}
	if err == nil {
		s.notifyRun(id)
	}
	return err
}
