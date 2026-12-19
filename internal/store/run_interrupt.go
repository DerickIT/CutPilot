package store

import (
	"context"
	"database/sql"
	"strings"

	"cutpilot/internal/workflow"
)

// InterruptAnalysis is only for a proven dead owner. Do not infer that an
// interrupted request was unbilled, and never schedule a replacement here.
func InterruptAnalysis(ctx context.Context, path, id, owner string) error {
	if strings.TrimSpace(owner) == "" {
		return workflow.ErrConflict
	}
	return writeReview(ctx, path, func(tx *sql.Tx, now string) error {
		if err := execOne(ctx, tx, `DELETE FROM execution_leases WHERE run_id=? AND owner_id=?`, id, owner); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `UPDATE runs SET status='interrupted',updated_at=? WHERE id=? AND status='running'
			AND revision=0 AND NOT EXISTS(SELECT 1 FROM steps WHERE run_id=? AND step_key='plan')`, now, id, id); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `UPDATE steps SET status='interrupted',updated_at=?
			WHERE run_id=? AND step_key='transcribe' AND status='running'`, now, id); err != nil {
			return err
		}
		return appendEvents(ctx, tx, &workflow.ReviewState{RunID: id, Status: workflow.Interrupted}, now, []string{"run.interrupted"})
	})
}
