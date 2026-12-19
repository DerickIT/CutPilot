package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"

	"cutpilot/internal/domain"
	"cutpilot/internal/workflow"
)

// Bind the scene to the exact plan, source, template code, renderer, fonts and
// output preset through the approval hashes. Never share between runs.
func overlayKey(s *workflow.ReviewState, scene domain.Scene) string {
	data, _ := json.Marshal([]any{"overlay-v1", s.RunID, productionKey(s), scene})
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

// OverlayCheckpoint is metadata only. Consumers must verify the bytes and
// probe the private copy before allowing it into a composition.
func OverlayCheckpoint(ctx context.Context, dbPath string, s *workflow.ReviewState, scene domain.Scene) (workflow.ExportArtifact, error) {
	var a workflow.ExportArtifact
	db, err := openExisting(ctx, dbPath, "ro")
	if err != nil {
		return a, err
	}
	defer db.Close()
	err = db.QueryRowContext(ctx, `SELECT a.file_path,a.sha256,a.size_bytes FROM artifacts a
		JOIN steps t ON t.run_id=a.run_id AND t.artifact_id=a.id AND t.input_hash=a.cache_key
		WHERE a.run_id=? AND a.kind='overlay' AND a.cache_key=? AND t.step_key=? AND t.status='succeeded'`,
		s.RunID, overlayKey(s, scene), "render:"+scene.ID).Scan(&a.Path, &a.SHA256, &a.Size)
	return a, err
}

// SaveOverlayCheckpoint runs only after media verification and file publication.
func SaveOverlayCheckpoint(ctx context.Context, dbPath, owner string, state *workflow.ReviewState, scene domain.Scene, a workflow.ExportArtifact) error {
	key := overlayKey(state, scene)
	return writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		s, current, err := readReview(ctx, tx, state.RunID)
		if err != nil {
			return err
		}
		if current != owner || owner == "" || s.Status != workflow.Running || !approved(s) ||
			overlayKey(s, scene) != key || !slices.Contains(s.EffectivePlan.Scenes, scene) || len(a.SHA256) != 64 || a.Size <= 0 {
			return workflow.ErrConflict
		}
		stage, status, err := productionStage(ctx, tx, s)
		if err != nil || stage != "render" || status != workflow.Running {
			return workflow.ErrConflict
		}
		id := "overlay:" + key
		if err := execOne(ctx, tx, `INSERT INTO artifacts(id,run_id,kind,cache_key,file_path,sha256,size_bytes,meta_json)
			VALUES(?,?,'overlay',?,?,?,?,'{}') ON CONFLICT(id) DO UPDATE SET file_path=excluded.file_path,
			sha256=excluded.sha256,size_bytes=excluded.size_bytes WHERE artifacts.run_id=excluded.run_id
			AND artifacts.kind='overlay' AND artifacts.cache_key=excluded.cache_key`, id, s.RunID, key, a.Path, a.SHA256, a.Size); err != nil {
			return err
		}
		if err := execOne(ctx, tx, `INSERT INTO steps(run_id,step_key,status,input_hash,artifact_id,attempts,updated_at)
			VALUES(?,?,'succeeded',?,?,1,?) ON CONFLICT(run_id,step_key) DO UPDATE SET status='succeeded',
			input_hash=excluded.input_hash,artifact_id=excluded.artifact_id,attempts=steps.attempts+1,updated_at=excluded.updated_at`,
			s.RunID, "render:"+scene.ID, key, id, now); err != nil {
			return err
		}
		return productionEvent(ctx, tx, s, now, "render", "overlay.verified")
	})
}
