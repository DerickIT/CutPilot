package store

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"cutpilot/internal/domain"
	"cutpilot/internal/workflow"
)

const (
	analysisReady      = "analysis_ready"
	maxTranscriptBytes = 1 << 20
)

// BeginAnalysis is called only after the host has verified the source probe.
// Only created=true permits a new ASR call. An abandoned lease is not evidence
// that a previous provider request was unbilled; replay never starts work.
func BeginAnalysis(ctx context.Context, dbPath, runID, instruction, ownerID string) (bool, error) {
	if strings.TrimSpace(runID) == "" || strings.TrimSpace(ownerID) == "" || !utf8.ValidString(instruction) {
		return false, workflow.ErrConflict
	}
	created := false
	err := writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		// Regeneration updates runs.instruction, not the original plan attempt.
		var original string
		var hasProbe bool
		err := tx.QueryRowContext(ctx, `SELECT coalesce((SELECT instruction FROM plan_attempts
			WHERE run_id=r.id AND base_revision=0),r.instruction),
			EXISTS(SELECT 1 FROM steps WHERE run_id=r.id AND step_key='probe' AND status='succeeded')
			FROM runs r WHERE r.id=?`, runID).Scan(&original, &hasProbe)
		if err == nil {
			if !hasProbe || original != instruction {
				return workflow.ErrConflict
			}
			return nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		var project, source string
		if err := tx.QueryRowContext(ctx, `SELECT id,source_hash FROM projects`).Scan(&project, &source); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `INSERT INTO runs(id,project_id,instruction,status,created_at,updated_at)
			VALUES(?,?,?,'running',?,?)`, runID, project, instruction, now, now); err != nil {
			return err
		}
		if err := acquire(ctx, tx, runID, ownerID, now); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO steps(run_id,step_key,status,input_hash,attempts,updated_at)
			VALUES(?,'probe','succeeded',?,1,?),(?,'transcribe','running',?,1,?)`, runID, source, now, runID, source, now); err != nil {
			return err
		}
		s := &workflow.ReviewState{RunID: runID, Status: workflow.Running}
		if err := productionEvent(ctx, tx, s, now, "probe", "stage.completed"); err != nil {
			return err
		}
		if err := productionEvent(ctx, tx, s, now, "transcribe", "stage.started"); err != nil {
			return err
		}
		created = true
		return nil
	})
	return created && err == nil, err
}

// AnalysisView is only for runs that have not yet entered planning. Once a
// plan step exists the caller must switch to the full ReviewView snapshot.
func AnalysisView(ctx context.Context, dbPath, runID string) (projectID, status, stage string, seq int64, err error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return "", "", "", 0, err
	}
	defer db.Close()
	err = db.QueryRowContext(ctx, `SELECT r.project_id,r.status,t.step_key,
		(SELECT coalesce(max(seq),0) FROM events WHERE run_id=r.id)
		FROM runs r JOIN steps t ON t.run_id=r.id AND t.step_key='transcribe'
		WHERE r.id=? AND NOT EXISTS(SELECT 1 FROM steps WHERE run_id=r.id AND step_key='plan')`, runID).
		Scan(&projectID, &status, &stage, &seq)
	return
}

// SaveTranscript commits a bounded, inline artifact. No path or transcript text
// is exposed in events. Keep the run lease across input verification so a
// crash before BeginPlanning can still be attributed to the exact host.
func SaveTranscript(ctx context.Context, dbPath, runID, ownerID string, transcript domain.Transcript) error {
	data, err := json.Marshal(transcript)
	if err != nil || len(data) > maxTranscriptBytes || !validTranscriptMetadata(transcript) {
		return workflow.ErrConflict
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(data))
	return writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		var project domain.Project
		err := tx.QueryRowContext(ctx, `SELECT p.source_hash,p.duration_ms FROM runs r
			JOIN projects p ON p.id=r.project_id
			JOIN steps t ON t.run_id=r.id AND t.step_key='transcribe' AND t.status='running' AND t.input_hash=p.source_hash
			JOIN steps b ON b.run_id=r.id AND b.step_key='probe' AND b.status='succeeded' AND b.input_hash=p.source_hash
			WHERE r.id=? AND r.status='running' AND r.revision=0`, runID).Scan(&project.SourceHash, &project.DurationMS)
		if errors.Is(err, sql.ErrNoRows) {
			return workflow.ErrConflict
		}
		if err != nil {
			return err
		}
		if err := transcript.Validate(project); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `UPDATE runs SET status=?,updated_at=? WHERE id=? AND status='running'
			AND EXISTS(SELECT 1 FROM execution_leases WHERE run_id=? AND owner_id=?)`, analysisReady, now, runID, runID, ownerID); err != nil {
			return err
		}
		artifactID := "transcript:" + runID
		if err := execOne(ctx, tx, `INSERT INTO artifacts(id,run_id,kind,cache_key,file_path,sha256,size_bytes,meta_json)
			VALUES(?,?,'transcript',?,'',?,?,?)`, artifactID, runID, project.SourceHash, digest, len(data), string(data)); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `UPDATE steps SET status='succeeded',artifact_id=?,updated_at=?
			WHERE run_id=? AND step_key='transcribe' AND status='running'`, artifactID, now, runID); err != nil {
			return err
		}
		return productionEvent(ctx, tx, &workflow.ReviewState{RunID: runID, Status: analysisReady}, now, "transcribe", "stage.completed")
	})
}

func validTranscriptMetadata(t domain.Transcript) bool {
	return utf8.ValidString(t.Provider) && utf8.ValidString(t.Model) && strings.TrimSpace(t.Provider) != "" && strings.TrimSpace(t.Model) != ""
}

// LoadTranscript never falls back to another run or to an unverified file.
func LoadTranscript(ctx context.Context, dbPath, runID string) (domain.Transcript, error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return domain.Transcript{}, err
	}
	defer db.Close()
	return readTranscript(ctx, db, runID)
}

type transcriptReader interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func readTranscript(ctx context.Context, db transcriptReader, runID string) (domain.Transcript, error) {
	var p domain.Project
	var data []byte
	var digest string
	var zero domain.Transcript
	err := db.QueryRowContext(ctx, `SELECT p.source_hash,p.duration_ms,a.meta_json,a.sha256 FROM runs r
		JOIN projects p ON p.id=r.project_id
		JOIN steps b ON b.run_id=r.id AND b.step_key='probe' AND b.status='succeeded' AND b.input_hash=p.source_hash
		JOIN steps t ON t.run_id=r.id AND t.step_key='transcribe' AND t.status='succeeded' AND t.input_hash=p.source_hash
		JOIN artifacts a ON a.run_id=r.id AND a.id=t.artifact_id AND a.kind='transcript' AND a.cache_key=p.source_hash
		WHERE r.id=? AND a.size_bytes BETWEEN 1 AND ? AND length(CAST(a.meta_json AS BLOB))=a.size_bytes`,
		runID, maxTranscriptBytes).Scan(&p.SourceHash, &p.DurationMS, &data, &digest)
	if err != nil {
		return zero, err
	}
	if !utf8.Valid(data) || !json.Valid(data) || fmt.Sprintf("%x", sha256.Sum256(data)) != digest {
		return zero, workflow.ErrConflict
	}
	var transcript domain.Transcript
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&transcript); err != nil || !validTranscriptMetadata(transcript) {
		return zero, workflow.ErrConflict
	}
	if err := transcript.Validate(p); err != nil {
		return zero, err
	}
	return transcript, nil
}

// BeginPlanning attaches a freshly authorized NewReview to the existing run.
// Only the winning commit may dispatch the initial planning attempt.
func BeginPlanning(ctx context.Context, dbPath, ownerID string, s *workflow.ReviewState) error {
	if s == nil || strings.TrimSpace(ownerID) == "" || s.RunID == "" || s.Revision != 0 ||
		s.Status != workflow.Running || s.PlanStep != workflow.Running || !s.Attempts[s.AttemptID] ||
		s.AttemptID == "" || s.ConnectionID == "" || s.Candidate != nil || s.Approval != nil {
		return workflow.ErrConflict
	}
	return writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		if err := execOne(ctx, tx, `UPDATE runs SET status='running',updated_at=?
			WHERE id=? AND project_id=? AND instruction=? AND status=? AND revision=0
			AND EXISTS(SELECT 1 FROM execution_leases WHERE run_id=? AND owner_id=?)`,
			now, s.RunID, s.ProjectID, s.Instruction, analysisReady, s.RunID, ownerID); err != nil {
			return err
		}
		if _, err := readTranscript(ctx, tx, s.RunID); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `INSERT INTO steps(run_id,step_key,status,input_hash,attempts,updated_at)
			VALUES(?,'plan',?,?,1,?)`, s.RunID, s.PlanStep, s.InputHash, now); err != nil {
			return err
		}
		if err := insertAttempt(ctx, tx, s, now); err != nil {
			return err
		}
		return appendEvents(ctx, tx, s, now, []string{"stage.started"})
	})
}

// FailAnalysis cannot release a planning lease, even if both stages use the
// same host ID. A verified transcript survives a subsequent setup failure.
func FailAnalysis(ctx context.Context, dbPath, runID, ownerID string) error {
	return stopAnalysis(ctx, dbPath, runID, ownerID, workflow.Failed)
}

func stopAnalysis(ctx context.Context, dbPath, runID, ownerID, target string) error {
	if strings.TrimSpace(ownerID) == "" {
		return workflow.ErrConflict
	}
	return writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		var status string
		err := tx.QueryRowContext(ctx, `SELECT r.status FROM runs r JOIN steps t ON t.run_id=r.id AND t.step_key='transcribe'
			WHERE r.id=? AND r.revision=0 AND NOT EXISTS(SELECT 1 FROM steps WHERE run_id=r.id AND step_key='plan')
			AND ((r.status='running' AND t.status='running') OR (r.status=? AND t.status='succeeded'))`, runID, analysisReady).Scan(&status)
		if errors.Is(err, sql.ErrNoRows) {
			return workflow.ErrConflict
		}
		if err != nil {
			return err
		}
		if err := execOne(ctx, tx, `DELETE FROM execution_leases WHERE run_id=? AND owner_id=?`, runID, ownerID); err != nil {
			return err
		}
		s := &workflow.ReviewState{RunID: runID, Status: target}
		if status == workflow.Running {
			if err := execOne(ctx, tx, `UPDATE steps SET status=?,updated_at=?
				WHERE run_id=? AND step_key='transcribe' AND status='running'`, target, now, runID); err != nil {
				return err
			}
			if target == workflow.Failed {
				if err := productionEvent(ctx, tx, s, now, "transcribe", "stage.failed"); err != nil {
					return err
				}
			}
		}
		if err := execOne(ctx, tx, `UPDATE runs SET status=?,updated_at=? WHERE id=? AND status=?`, target, now, runID, status); err != nil {
			return err
		}
		return appendEvents(ctx, tx, s, now, []string{"run." + target})
	})
}
