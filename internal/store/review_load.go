package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"cutpilot/internal/workflow"
)

// ReviewEvents pages committed events without exposing a database connection.
func ReviewEvents(ctx context.Context, dbPath, runID string, afterSeq int64) ([]RunEvent, error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	return ListEvents(ctx, db, runID, afterSeq)
}

// ReviewOwner returns an empty ID for an existing run with no execution lease.
// A recorded ID alone is not proof that its process is dead.
func ReviewOwner(ctx context.Context, dbPath, runID string) (string, error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return "", err
	}
	defer db.Close()
	var owner string
	err = db.QueryRowContext(ctx, `SELECT coalesce(l.owner_id,'') FROM runs r
		LEFT JOIN execution_leases l ON l.run_id=r.id WHERE r.id=?`, runID).Scan(&owner)
	return owner, err
}

// LoadReview reads a consistent checkpoint. It never interrupts a live run or
// replays effects. Startup recovery is an explicit UpdateReview with Reopen.
func LoadReview(ctx context.Context, dbPath, runID string) (*workflow.ReviewState, error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	s, _, err := readReview(ctx, tx, runID)
	if err != nil {
		return nil, fmt.Errorf("load review: %w", err)
	}
	return s, nil
}

func readReview(ctx context.Context, tx *sql.Tx, runID string) (*workflow.ReviewState, string, error) {
	s := &workflow.ReviewState{RunID: runID, Attempts: make(map[string]bool),
		Proposals: make(map[string]workflow.Recorded[workflow.ProposalReceipt]),
		Commands:  make(map[string]workflow.Recorded[workflow.ReviewReceipt])}
	var owner string
	err := tx.QueryRowContext(ctx, `SELECT r.project_id,r.instruction,r.status,r.revision,s.status,s.input_hash,coalesce(l.owner_id,'')
		FROM runs r JOIN steps s ON s.run_id=r.id AND s.step_key='plan'
		LEFT JOIN execution_leases l ON l.run_id=r.id WHERE r.id=?`, runID).
		Scan(&s.ProjectID, &s.Instruction, &s.Status, &s.Revision, &s.PlanStep, &s.InputHash, &owner)
	if err != nil {
		return nil, "", err
	}
	// New attempts always have a strictly higher base revision. Do not use a
	// wall-clock timestamp or a previous settled proposal as the current one.
	var attemptStatus, input string
	var base int64
	err = reviewRows(ctx, tx, runID, `SELECT attempt_id,connection_id,status,input_hash,base_revision
		FROM plan_attempts WHERE run_id=? ORDER BY base_revision`, func(rows *sql.Rows) error {
		if err := rows.Scan(&s.AttemptID, &s.ConnectionID, &attemptStatus, &input, &base); err != nil {
			return err
		}
		s.Attempts[s.AttemptID] = true
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	if s.AttemptID == "" || input != s.InputHash || base > s.Revision {
		return nil, "", workflow.ErrConflict
	}
	if attemptStatus == "settled" {
		s.SettledAttemptID = s.AttemptID
	}
	err = reviewRows(ctx, tx, runID, `SELECT proposal_id,payload_hash,revision FROM plan_proposals WHERE run_id=?`, func(rows *sql.Rows) error {
		var p workflow.Recorded[workflow.ProposalReceipt]
		if err := rows.Scan(&p.Receipt.ProposalID, &p.PayloadHash, &p.Receipt.Revision); err != nil {
			return err
		}
		p.Receipt.Accepted = true
		s.Proposals[p.Receipt.ProposalID] = p
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	err = reviewRows(ctx, tx, runID, `SELECT request_id,payload_hash,revision,status FROM review_commands WHERE run_id=?`, func(rows *sql.Rows) error {
		var id string
		var c workflow.Recorded[workflow.ReviewReceipt]
		if err := rows.Scan(&id, &c.PayloadHash, &c.Receipt.Revision, &c.Receipt.Status); err != nil {
			return err
		}
		c.Receipt.RunID = runID
		s.Commands[id] = c
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	if s.Revision > base {
		if err := readVersion(ctx, tx, s); err != nil {
			return nil, "", err
		}
	}
	return s, owner, nil
}

func reviewRows(ctx context.Context, tx *sql.Tx, runID, query string, scan func(*sql.Rows) error) error {
	rows, err := tx.QueryContext(ctx, query, runID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := scan(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

func readVersion(ctx context.Context, tx *sql.Tx, s *workflow.ReviewState) error {
	var candidate, evidence, effective []byte
	var a workflow.Approval
	var approvedAt string
	// Historical approvals stay immutable after Resume invalidates an input.
	// A missing approval must stay missing so Resume can return to review.
	err := tx.QueryRowContext(ctx, `SELECT p.candidate_json,p.evidence_json,v.effective_json,v.plan_hash,
		coalesce(a.request_id,''),coalesce(a.input_hash,''),coalesce(a.plan_hash,''),coalesce(a.approved_at,'')
		FROM review_versions v JOIN plan_proposals p ON p.run_id=v.run_id AND p.proposal_id=v.proposal_id
		LEFT JOIN plan_approvals a ON a.run_id=v.run_id AND a.revision=v.revision
		WHERE v.run_id=? AND v.revision=? AND p.attempt_id=? AND v.input_hash=?`,
		s.RunID, s.Revision, s.AttemptID, s.InputHash).Scan(&candidate, &evidence, &effective, &s.PlanHash,
		&a.RequestID, &a.InputHash, &a.PlanHash, &approvedAt)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(candidate, &s.Candidate); err != nil {
		return err
	}
	if err := json.Unmarshal(evidence, &s.Evidence); err != nil {
		return err
	}
	if err := json.Unmarshal(effective, &s.EffectivePlan); err != nil {
		return err
	}
	if s.PlanStep == "succeeded" && approvedAt != "" {
		a.RunID, a.Revision = s.RunID, s.Revision
		a.ApprovedAt, err = time.Parse(time.RFC3339Nano, approvedAt)
		if err != nil {
			return err
		}
		s.Approval = &a
	}
	return nil
}
