package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"maps"
	"strings"
	"time"

	"cutpilot/internal/domain"
	"cutpilot/internal/workflow"
)

func writeReview(ctx context.Context, dbPath string, change func(*sql.Tx, string) error) error {
	db, err := openExisting(ctx, dbPath, "rw")
	if err != nil {
		return err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := migrateReview(ctx, tx); err != nil {
		return err
	}
	if err := change(tx, time.Now().UTC().Format(time.RFC3339Nano)); err != nil {
		return err
	}
	return tx.Commit()
}

func execOne(ctx context.Context, tx *sql.Tx, query string, args ...any) error {
	res, err := tx.ExecContext(ctx, query, args...)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return workflow.ErrConflict
	}
	return nil
}

// CreateReview commits the initial NewReview checkpoint. Only a successful
// creator may start the planning attempt; duplicate run IDs never reacquire it.
func CreateReview(ctx context.Context, dbPath, ownerID string, s *workflow.ReviewState) error {
	if s == nil || strings.TrimSpace(ownerID) == "" || s.RunID == "" || s.Revision != 0 ||
		s.Status != workflow.Running || s.PlanStep != workflow.Running || !s.Attempts[s.AttemptID] ||
		s.AttemptID == "" || s.ConnectionID == "" || s.Candidate != nil || s.Approval != nil {
		return workflow.ErrConflict
	}
	return writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		if err := execOne(ctx, tx, `INSERT INTO runs(id,project_id,instruction,status,created_at,updated_at)
			VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`, s.RunID, s.ProjectID, s.Instruction, s.Status, now, now); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `INSERT INTO steps(run_id,step_key,status,input_hash,attempts,updated_at)
			VALUES(?,'plan',?,?,1,?)`, s.RunID, s.PlanStep, s.InputHash, now); err != nil {
			return err
		}
		if err := insertAttempt(ctx, tx, s, now); err != nil {
			return err
		}
		if err := acquire(ctx, tx, s.RunID, ownerID, now); err != nil {
			return err
		}
		return appendEvents(ctx, tx, s, now, []string{"stage.started"})
	})
}

// UpdateReview applies ONE workflow transition on a freshly loaded private copy.
// The callback must not perform I/O or dispatch. Captured receipts and returned
// effects are usable only after a successful commit. Replays never dispatch.
func UpdateReview(ctx context.Context, dbPath, runID, ownerID string, change func(*workflow.ReviewState) (workflow.ReviewEffects, error)) (workflow.ReviewEffects, error) {
	var effects workflow.ReviewEffects
	if change == nil || strings.TrimSpace(ownerID) == "" {
		return effects, workflow.ErrConflict
	}
	err := writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		s, owner, err := readReview(ctx, tx, runID)
		if err != nil {
			return err
		}
		before := *s
		before.Commands = maps.Clone(s.Commands)
		effects, err = change(s)
		if err != nil {
			return err
		}
		if len(effects.Events) == 0 {
			if effects.Lease != "" || effects.Dispatch != "" {
				return workflow.ErrConflict
			}
			return nil // Original receipt, including a replay from another window.
		}
		if s.RunID != runID || s.ProjectID != before.ProjectID || (owner != "" && owner != ownerID) ||
			(before.Status == workflow.Running && owner == "") {
			return workflow.ErrConflict
		}
		switch effects.Lease {
		case workflow.AcquireLease:
			if err := acquire(ctx, tx, runID, ownerID, now); err != nil {
				return err
			}
		case workflow.ReleaseLease:
			if err := execOne(ctx, tx, `DELETE FROM execution_leases WHERE run_id=? AND owner_id=?`, runID, ownerID); err != nil {
				return err
			}
		case "":
		default:
			return workflow.ErrConflict
		}
		if err := persistChange(ctx, tx, &before, s, now, effects.Dispatch == workflow.ContinueApproved); err != nil {
			return err
		}
		return appendEvents(ctx, tx, s, now, effects.Events)
	})
	if err != nil {
		return workflow.ReviewEffects{}, err
	}
	return effects, nil
}

func acquire(ctx context.Context, tx *sql.Tx, runID, ownerID, now string) error {
	return execOne(ctx, tx, `INSERT INTO execution_leases(run_id,owner_id,acquired_at)
		VALUES(?,?,?) ON CONFLICT(run_id) DO NOTHING`, runID, ownerID, now)
}

func insertAttempt(ctx context.Context, tx *sql.Tx, s *workflow.ReviewState, now string) error {
	return execOne(ctx, tx, `INSERT INTO plan_attempts(run_id,attempt_id,connection_id,base_revision,instruction,input_hash,status,started_at)
		VALUES(?,?,?,?,?,?,'running',?)`, s.RunID, s.AttemptID, s.ConnectionID, s.Revision, s.Instruction, s.InputHash, now)
}

func persistChange(ctx context.Context, tx *sql.Tx, before, s *workflow.ReviewState, now string, resetProduction bool) error {
	var added int
	if s.Status == workflow.Interrupted || s.Status == workflow.Cancelled {
		if _, err := tx.ExecContext(ctx, `UPDATE steps SET status='interrupted',updated_at=?
			WHERE run_id=? AND step_key IN ('render','compose','verify') AND status='running'`, now, s.RunID); err != nil {
			return err
		}
	}
	if resetProduction {
		// Only render:<scene> artifacts survive. Compose/verify depend on a
		// private temporary directory that is never trusted after a restart.
		if before.Status != workflow.Interrupted || s.Status != workflow.Running || !approved(s) {
			return workflow.ErrConflict
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM steps WHERE run_id=? AND step_key IN ('compose','verify')`, s.RunID); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `INSERT INTO steps(run_id,step_key,status,input_hash,attempts,updated_at)
			VALUES(?,'render','running',?,1,?) ON CONFLICT(run_id,step_key) DO UPDATE SET
			status='running',input_hash=excluded.input_hash,attempts=steps.attempts+1,updated_at=excluded.updated_at,
			artifact_id=NULL,last_error=NULL`, s.RunID, productionKey(s), now); err != nil {
			return err
		}
	}
	if s.AttemptID != before.AttemptID {
		if err := insertAttempt(ctx, tx, s, now); err != nil {
			return err
		}
		added = 1
	} else if before.PlanStep == workflow.Running && s.PlanStep != workflow.Running {
		status := s.Status
		if s.SettledAttemptID == s.AttemptID {
			status = "settled"
		}
		if err := execOne(ctx, tx, `UPDATE plan_attempts SET status=?,settled_at=?
			WHERE run_id=? AND attempt_id=? AND status='running'`, status, now, s.RunID, s.AttemptID); err != nil {
			return err
		}
	}
	if s.Revision != before.Revision && s.Candidate != nil {
		if err := insertVersion(ctx, tx, s, now); err != nil {
			return err
		}
	}
	for id, c := range s.Commands {
		if _, exists := before.Commands[id]; exists {
			continue
		}
		action := domain.ReviewSelect
		if added != 0 {
			action = domain.ReviewRegenerate
		} else if s.Approval != nil && s.Approval.RequestID == id {
			action = domain.ReviewConfirm
		}
		if err := execOne(ctx, tx, `INSERT INTO review_commands(run_id,request_id,action,payload_hash,revision,status)
			VALUES(?,?,?,?,?,?)`, s.RunID, id, action, c.PayloadHash, c.Receipt.Revision, c.Receipt.Status); err != nil {
			return err
		}
	}
	// require_current_review checks the old run and step plus the new receipt.
	if a := s.Approval; a != nil && before.Approval == nil {
		if err := execOne(ctx, tx, `INSERT INTO plan_approvals(run_id,revision,request_id,input_hash,plan_hash,approved_at)
			VALUES(?,?,?,?,?,?)`, a.RunID, a.Revision, a.RequestID, a.InputHash, a.PlanHash, a.ApprovedAt.Format(time.RFC3339Nano)); err != nil {
			return err
		}
	}
	if err := execOne(ctx, tx, `UPDATE runs SET instruction=?,status=?,revision=?,updated_at=?
		WHERE id=? AND project_id=? AND status=? AND revision=?`, s.Instruction, s.Status, s.Revision, now,
		s.RunID, s.ProjectID, before.Status, before.Revision); err != nil {
		return err
	}
	return execOne(ctx, tx, `UPDATE steps SET status=?,input_hash=?,attempts=attempts+?,updated_at=?
		WHERE run_id=? AND step_key='plan' AND status=? AND input_hash=?`, s.PlanStep, s.InputHash, added, now,
		s.RunID, before.PlanStep, before.InputHash)
}

func insertVersion(ctx context.Context, tx *sql.Tx, s *workflow.ReviewState, now string) error {
	p := s.Candidate
	r := s.Proposals[p.ProposalID]
	if r.Receipt.Revision == s.Revision {
		candidate, err := json.Marshal(p)
		if err != nil {
			return err
		}
		evidence, err := json.Marshal(s.Evidence)
		if err != nil {
			return err
		}
		if err := execOne(ctx, tx, `INSERT INTO plan_proposals(run_id,proposal_id,attempt_id,revision,payload_hash,candidate_json,evidence_json)
			VALUES(?,?,?,?,?,?,?)`, s.RunID, p.ProposalID, p.AttemptID, s.Revision, r.PayloadHash, string(candidate), string(evidence)); err != nil {
			return err
		}
	}
	plan := s.EffectivePlan
	if plan == nil {
		return workflow.ErrConflict
	}
	effective, err := json.Marshal(plan)
	if err != nil {
		return err
	}
	ids := make([]string, len(plan.Scenes))
	for i, scene := range plan.Scenes {
		ids[i] = scene.ID
	}
	selection, err := json.Marshal(map[string]any{"scene_ids": ids, "captions_enabled": plan.Captions.Enabled})
	if err != nil {
		return err
	}
	return execOne(ctx, tx, `INSERT INTO review_versions(run_id,revision,proposal_id,selection_json,effective_json,input_hash,plan_hash,created_at)
		VALUES(?,?,?,?,?,?,?,?)`, s.RunID, s.Revision, p.ProposalID, string(selection), string(effective), s.InputHash, s.PlanHash, now)
}

func appendEvents(ctx context.Context, tx *sql.Tx, s *workflow.ReviewState, now string, events []string) error {
	payload, err := json.Marshal(map[string]any{"revision": s.Revision, "status": s.Status})
	if err != nil {
		return err
	}
	for _, kind := range events {
		stage := "plan"
		if strings.HasPrefix(kind, "run.") {
			stage = ""
		}
		if err := execOne(ctx, tx, `INSERT INTO events(run_id,type,stage,payload,created_at) VALUES(?,?,?,?,?)`,
			s.RunID, kind, stage, string(payload), now); err != nil {
			return err
		}
	}
	return nil
}
