package app

import (
	"context"
	"database/sql"
	"errors"

	"cutpilot/internal/store"
	"cutpilot/internal/workflow"
)

// Cancel durably marks a run cancelled before stopping local execution. It does
// not acquire a lease and rejects a run owned by another host instance.
func (s *RunService) Cancel(ctx context.Context, runID string) error {
	_, db, err := s.locate(ctx, runID)
	if err != nil {
		return err
	}
	s.commands.Lock()
	defer s.commands.Unlock()

	// The analysis write excludes plan rows inside the transaction. If
	// BeginPlanning won the race, cancel through the review state machine.
	changed, err := store.CancelRun(ctx, db, runID, s.owner)
	if errors.Is(err, sql.ErrNoRows) {
		effects, reviewErr := store.UpdateReview(ctx, db, runID, s.owner, func(state *workflow.ReviewState) (workflow.ReviewEffects, error) {
			return state.Cancel()
		})
		changed, err = len(effects.Events) != 0, reviewErr
	}
	if err != nil {
		return workflow.ErrConflict
	}
	if changed {
		s.notifyRun(runID)
	}
	done := s.stopLocal(runID)
	if done != nil {
		select {
		case <-done:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return nil
}

// Resume is deliberately limited to an interrupted, already approved local
// production checkpoint. It never retries ASR/LLM and never steals a lease.
func (s *RunService) Resume(ctx context.Context, runID string) error {
	pid, db, err := s.locate(ctx, runID)
	if err != nil {
		return err
	}
	s.commands.Lock()
	defer s.commands.Unlock()
	if s.busy() {
		return errBusy
	}
	owner, err := store.ReviewOwner(ctx, db, runID)
	if err != nil || owner != "" {
		return workflow.ErrConflict
	}
	state, err := store.LoadReview(ctx, db, runID)
	if err != nil || state.ProjectID != pid {
		return workflow.ErrConflict
	}
	if state.Status != workflow.Interrupted || state.Approval == nil {
		return workflow.ErrConflict
	}
	if state.EffectivePlan == nil {
		return workflow.ErrConflict
	}
	if len(state.EffectivePlan.Scenes) > 0 {
		if s.connect(ctx) != nil || !s.capable("remotion_chapter_v1") {
			return errRuntime
		}
	}
	a := &execution{id: runID, db: db, project: pid}
	// Verify live inputs before opening the short state transition transaction.
	// The callback must remain pure: no filesystem, DB or provider reads under it.
	in, err := s.inputs(ctx, a)
	if err != nil {
		return err
	}
	effects, err := store.UpdateReview(ctx, db, runID, s.owner, func(cur *workflow.ReviewState) (workflow.ReviewEffects, error) {
		return cur.Resume(in)
	})
	if err != nil {
		return err
	}
	s.notifyRun(runID)
	if effects.Dispatch != workflow.ContinueApproved {
		return workflow.ErrConflict
	}
	s.launch(a, func(ctx context.Context) { s.produce(ctx, a, true) })
	return nil
}

func (s *RunService) stopLocal(runID string) <-chan struct{} {
	s.mu.Lock()
	a := s.active
	s.mu.Unlock()
	if a == nil || a.id != runID {
		return nil
	}
	if a.cancel != nil {
		a.cancel()
	}
	if s.client != nil {
		_ = s.client.Close()
	}
	return a.done
}
