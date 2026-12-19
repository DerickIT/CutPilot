package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"cutpilot/internal/workflow"
)

// CancelRun is the durable half of explicit local cancellation. A run with a
// different live owner is never changed; an empty lease is safe to cancel after
// a crash because cancellation does not acquire or transfer execution rights.
func CancelRun(ctx context.Context, dbPath, runID, ownerID string) (bool, error) {
	if strings.TrimSpace(runID) == "" || strings.TrimSpace(ownerID) == "" {
		return false, workflow.ErrConflict
	}
	changed := false
	err := writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		var status, lease string
		err := tx.QueryRowContext(ctx, `SELECT r.status,coalesce(l.owner_id,'')
			FROM runs r LEFT JOIN execution_leases l ON l.run_id=r.id WHERE r.id=? AND r.revision=0
			AND NOT EXISTS (SELECT 1 FROM steps WHERE run_id=r.id AND step_key='plan')`, runID).
			Scan(&status, &lease)
		if errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err != nil {
			return err
		}
		if status == workflow.Cancelled {
			return nil
		}
		switch status {
		case workflow.Running, workflow.AwaitingConfirmation, workflow.Interrupted, workflow.Failed, "analysis_ready":
		default:
			return workflow.ErrConflict
		}
		if lease != "" && lease != ownerID {
			return workflow.ErrConflict
		}
		if _, err := tx.ExecContext(ctx, `UPDATE steps SET status='interrupted',updated_at=?
			WHERE run_id=? AND status='running'`, now, runID); err != nil {
			return err
		}
		if lease != "" {
			if err := execOne(ctx, tx, `DELETE FROM execution_leases WHERE run_id=? AND owner_id=?`, runID, ownerID); err != nil {
				return err
			}
		}
		if err := execOne(ctx, tx, `UPDATE runs SET status='cancelled',updated_at=? WHERE id=? AND status=?`, now, runID, status); err != nil {
			return err
		}
		s := &workflow.ReviewState{RunID: runID, Status: workflow.Cancelled}
		if err := appendEvents(ctx, tx, s, now, []string{"run.cancelled"}); err != nil {
			return err
		}
		changed = true
		return nil
	})
	return changed, err
}
