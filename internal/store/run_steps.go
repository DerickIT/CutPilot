package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"cutpilot/internal/workflow"
)

// LatestReviewID ignores pre-review runs, including projects still on schema v1.
func LatestReviewID(ctx context.Context, dbPath string) (string, error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return "", err
	}
	defer db.Close()
	var version int
	if err := db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil {
		return "", err
	}
	if version == 1 {
		return "", nil
	}
	if version != schemaVersion {
		return "", fmt.Errorf("unsupported project schema version %d", version)
	}
	var id string
	err = db.QueryRowContext(ctx, `SELECT r.id FROM runs r JOIN steps s ON s.run_id=r.id AND s.step_key='plan'
		WHERE EXISTS (SELECT 1 FROM plan_attempts a WHERE a.run_id=r.id)
		ORDER BY r.rowid DESC LIMIT 1`).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// ReviewView obtains the state, event cursor, production stage and registered
// export in one read snapshot. A missing or replaced file is not a usable export.
func ReviewView(ctx context.Context, dbPath, runID string) (*workflow.ReviewState, int64, string, string, error) {
	s, seq, stage, output, err := reviewView(ctx, dbPath, runID)
	if err != nil {
		return nil, 0, "", "", err
	}
	return s, seq, stage, output.Path, ctx.Err()
}

// ReviewArtifact returns the completed export capability only when the run's
// durable state and artifact row are both valid. The project ID is read from
// the same transaction so callers cannot bind an artifact to another project.
func ReviewArtifact(ctx context.Context, dbPath, runID string) (string, workflow.ExportArtifact, error) {
	s, _, _, output, err := reviewView(ctx, dbPath, runID)
	if err != nil {
		return "", workflow.ExportArtifact{}, err
	}
	if output.Path == "" {
		return s.ProjectID, workflow.ExportArtifact{}, workflow.ErrConflict
	}
	return s.ProjectID, output, nil
}

func reviewView(ctx context.Context, dbPath, runID string) (*workflow.ReviewState, int64, string, workflow.ExportArtifact, error) {
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return nil, 0, "", workflow.ExportArtifact{}, err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, 0, "", workflow.ExportArtifact{}, err
	}
	defer tx.Rollback()
	s, _, err := readReview(ctx, tx, runID)
	if err != nil {
		return nil, 0, "", workflow.ExportArtifact{}, err
	}
	var seq int64
	if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(seq),0) FROM events WHERE run_id=?`, runID).Scan(&seq); err != nil {
		return nil, 0, "", workflow.ExportArtifact{}, err
	}
	stage, status, err := productionStage(ctx, tx, s)
	if err != nil {
		return nil, 0, "", workflow.ExportArtifact{}, err
	}
	var output workflow.ExportArtifact
	if s.Status == "completed" && stage == "verify" && status == "succeeded" && approved(s) {
		err = tx.QueryRowContext(ctx, `SELECT a.file_path,a.sha256,a.size_bytes FROM steps s
			JOIN artifacts a ON a.run_id=s.run_id AND a.id=s.artifact_id AND a.kind='export' AND a.cache_key=s.input_hash
			WHERE s.run_id=? AND s.step_key='verify'`, runID).Scan(&output.Path, &output.SHA256, &output.Size)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, 0, "", workflow.ExportArtifact{}, err
		}
	}
	// Never keep SQLite locks while hashing files.
	if err := tx.Commit(); err != nil {
		return nil, 0, "", workflow.ExportArtifact{}, err
	}
	if output.Path != "" && checkExport(ctx, dbPath, output) != nil {
		output = workflow.ExportArtifact{}
	}
	return s, seq, stage, output, ctx.Err()
}

func approved(s *workflow.ReviewState) bool {
	snapshot := s.Snapshot()
	return snapshot != nil && snapshot.ApprovedRevision != nil && *snapshot.ApprovedRevision == s.Revision
}

// This binds aggregate production steps to this approval, not to a reusable
// media cache. A re-plan cannot inherit successful steps from an old revision.
func productionKey(s *workflow.ReviewState) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%d:%s:%s", s.Revision, s.InputHash, s.PlanHash))))
}

func productionStage(ctx context.Context, tx *sql.Tx, s *workflow.ReviewState) (string, string, error) {
	if s.PlanStep != "succeeded" {
		return "plan", s.PlanStep, nil
	}
	var stage, status string
	err := tx.QueryRowContext(ctx, `SELECT step_key,status FROM steps WHERE run_id=? AND input_hash=?
		AND step_key IN ('render','compose','verify')
		ORDER BY CASE step_key WHEN 'verify' THEN 1 WHEN 'compose' THEN 2 ELSE 3 END LIMIT 1`,
		s.RunID, productionKey(s)).Scan(&stage, &status)
	if errors.Is(err, sql.ErrNoRows) {
		return "plan", s.PlanStep, nil
	}
	return stage, status, err
}

// AdvanceProduction records only host-driven checkpoints. Before entering
// render or compose the host must also call ApprovedPlan with live inputs.
// The media verifier supplies the final artifact, never a UI or worker DTO.
func AdvanceProduction(ctx context.Context, dbPath, runID, ownerID, stage string, artifact *workflow.ExportArtifact) error {
	if strings.TrimSpace(ownerID) == "" || (stage == "completed") != (artifact != nil) {
		return workflow.ErrConflict
	}
	var out workflow.ExportArtifact
	if artifact != nil {
		out = *artifact
		if err := checkExport(ctx, dbPath, out); err != nil {
			return err
		}
	}
	return writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		s, owner, err := readReview(ctx, tx, runID)
		if err != nil {
			return err
		}
		if owner != ownerID || s.Status != workflow.Running || !approved(s) {
			return workflow.ErrConflict
		}
		current, status, err := productionStage(ctx, tx, s)
		if err != nil {
			return err
		}
		next := map[string]string{"plan": "render", "render": "compose", "compose": "verify", "verify": "completed"}
		if (stage != workflow.Failed && next[current] != stage) || (current != "plan" && status != workflow.Running) {
			return workflow.ErrConflict
		}
		key := productionKey(s)
		var artifactID any
		if stage == "completed" {
			artifactID = "export:" + runID + ":" + key
			meta, err := json.Marshal(map[string]any{"revision": s.Revision, "plan_hash": s.PlanHash})
			if err != nil {
				return err
			}
			if err := execOne(ctx, tx, `INSERT INTO artifacts(id,run_id,kind,cache_key,file_path,sha256,size_bytes,meta_json)
				VALUES(?,?,'export',?,?,?,?,?)`, artifactID, runID, key, out.Path, out.SHA256, out.Size, string(meta)); err != nil {
				return err
			}
		}
		terminal := stage == workflow.Failed || stage == "completed"
		if terminal {
			s.Status = stage
			if err := execOne(ctx, tx, `DELETE FROM execution_leases WHERE run_id=? AND owner_id=?`, runID, ownerID); err != nil {
				return err
			}
		}
		if err := execOne(ctx, tx, `UPDATE runs SET status=?,updated_at=? WHERE id=? AND status='running' AND revision=?`,
			s.Status, now, runID, s.Revision); err != nil {
			return err
		}
		if current != "plan" {
			stepStatus, kind := "succeeded", "stage.completed"
			if stage == workflow.Failed {
				stepStatus, kind = workflow.Failed, "stage.failed"
			}
			if err := execOne(ctx, tx, `UPDATE steps SET status=?,artifact_id=?,updated_at=?
				WHERE run_id=? AND step_key=? AND status='running' AND input_hash=?`, stepStatus, artifactID, now, runID, current, key); err != nil {
				return err
			}
			if err := productionEvent(ctx, tx, s, now, current, kind); err != nil {
				return err
			}
		}
		if terminal {
			return appendEvents(ctx, tx, s, now, []string{"run." + stage})
		}
		if err := execOne(ctx, tx, `INSERT INTO steps(run_id,step_key,status,input_hash,attempts,updated_at)
			VALUES(?,?,'running',?,1,?) ON CONFLICT(run_id,step_key) DO UPDATE SET
			status='running',input_hash=excluded.input_hash,attempts=steps.attempts+1,updated_at=excluded.updated_at,
			artifact_id=NULL,last_error=NULL WHERE steps.input_hash IS NOT excluded.input_hash`, runID, stage, key, now); err != nil {
			return err
		}
		return productionEvent(ctx, tx, s, now, stage, "stage.started")
	})
}

func productionEvent(ctx context.Context, tx *sql.Tx, s *workflow.ReviewState, now, stage, kind string) error {
	payload, err := json.Marshal(map[string]any{"revision": s.Revision, "status": s.Status})
	if err != nil {
		return err
	}
	return execOne(ctx, tx, `INSERT INTO events(run_id,type,stage,payload,created_at) VALUES(?,?,?,?,?)`,
		s.RunID, kind, stage, string(payload), now)
}

func checkExport(ctx context.Context, dbPath string, a workflow.ExportArtifact) error {
	path, err := databasePath(dbPath)
	if err != nil {
		return err
	}
	dir := filepath.Join(filepath.Dir(path), "exports")
	if a.Size <= 0 || len(a.SHA256) != 64 || !filepath.IsAbs(a.Path) || filepath.Clean(a.Path) != a.Path ||
		filepath.Dir(a.Path) != dir || !strings.EqualFold(filepath.Ext(a.Path), ".mp4") || strings.Contains(filepath.Base(a.Path), ":") {
		return workflow.ErrConflict
	}
	d, err := os.Lstat(dir)
	if err != nil || !d.IsDir() || d.Mode()&os.ModeSymlink != 0 {
		return workflow.ErrConflict
	}
	info, err := os.Lstat(a.Path)
	if err != nil || !info.Mode().IsRegular() || info.Size() != a.Size {
		return workflow.ErrConflict
	}
	f, err := os.Open(a.Path)
	if err != nil {
		return err
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return workflow.ErrConflict
	}
	h := sha256.New()
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		if _, err := io.CopyN(h, f, 1<<20); err != nil {
			if !errors.Is(err, io.EOF) {
				return err
			}
			break
		}
	}
	if hex.EncodeToString(h.Sum(nil)) != a.SHA256 {
		return workflow.ErrConflict
	}
	return nil
}
