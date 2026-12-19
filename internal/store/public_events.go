package store

import (
	"context"
	"database/sql"

	"cutpilot/internal/worker"
	"cutpilot/internal/workflow"
)

// RecordAgentEvent appends a public observation, not a workflow transition.
// Check the lease and current attempt in the insert, including the interval
// after plan.submit has advanced the revision but before successful settlement.
func RecordAgentEvent(ctx context.Context, dbPath, projectID, ownerID, connectionID string, e worker.Event) error {
	payload, ok := e.PublicAgentPayload()
	if !ok || projectID == "" || ownerID == "" || connectionID == "" || e.RunID == "" || e.AttemptID == "" {
		return workflow.ErrConflict
	}
	return writeReview(ctx, dbPath, func(tx *sql.Tx, now string) error {
		return execOne(ctx, tx, `INSERT INTO events(run_id,type,stage,payload,created_at)
			SELECT r.id,?,'plan',?,? FROM runs r
			JOIN execution_leases l ON l.run_id=r.id AND l.owner_id=?
			JOIN steps s ON s.run_id=r.id AND s.step_key='plan' AND s.status='running'
			JOIN plan_attempts a ON a.run_id=r.id AND a.status='running' AND a.input_hash=s.input_hash
			WHERE r.id=? AND r.project_id=? AND r.status='running'
			AND a.attempt_id=? AND a.connection_id=? AND a.base_revision<=r.revision
			AND a.base_revision=(SELECT max(base_revision) FROM plan_attempts WHERE run_id=r.id)`,
			e.Name, string(payload), now, ownerID, e.RunID, projectID, e.AttemptID, connectionID)
	})
}
