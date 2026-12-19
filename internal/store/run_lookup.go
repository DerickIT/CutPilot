package store

import (
	"context"
	"database/sql"
	"errors"

	"cutpilot/internal/workflow"
)

// LatestRunID also includes the interval before a review checkpoint exists.
func LatestRunID(ctx context.Context, path string) (string, error) {
	db, err := openExisting(ctx, path, "ro")
	if err != nil {
		return "", err
	}
	defer db.Close()
	var id string
	err = db.QueryRowContext(ctx, `SELECT id FROM runs WHERE EXISTS (SELECT 1 FROM steps WHERE run_id=runs.id AND step_key='probe' AND status='succeeded') ORDER BY rowid DESC LIMIT 1`).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// An already committed Start receipt survives revoked consent and source loss.
// This read never grants dispatch: BeginAnalysis still arbitrates creation.
func AnalysisExists(ctx context.Context, path, runID, instruction string) (bool, error) {
	db, err := openExisting(ctx, path, "ro")
	if err != nil {
		return false, err
	}
	defer db.Close()
	var original string
	err = db.QueryRowContext(ctx, `SELECT instruction FROM runs WHERE id=? AND EXISTS(SELECT 1 FROM steps WHERE run_id=runs.id AND step_key='probe' AND status='succeeded')`, runID).Scan(&original)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var first string
	err = db.QueryRowContext(ctx, `SELECT instruction FROM plan_attempts WHERE run_id=? AND base_revision=0`, runID).Scan(&first)
	if err == nil {
		original = first
	} else if !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	if original != instruction {
		return false, workflow.ErrConflict
	}
	return true, nil
}
