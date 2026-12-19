package app

import (
	"context"
	"time"

	"cutpilot/internal/store"
	"cutpilot/internal/worker"
)

// Called serially by the supervisor before the next event (including settled).
// Do not hold the service mutex across SQLite I/O or a UI notification.
func (s *RunService) recordAgentEvent(e worker.Event) {
	switch e.Name {
	case "agent.tool.started", "agent.tool.finished", "agent.usage":
	default:
		return
	}
	s.mu.Lock()
	a := s.active
	if a == nil || e.RunID != a.id || e.AttemptID == "" || e.AttemptID != a.attempt {
		s.mu.Unlock()
		return
	}
	db, project, connection := a.db, a.project, a.connection
	s.mu.Unlock()

	ctx, cancel := context.WithTimeout(s.life, 4*time.Second)
	defer cancel()
	if store.RecordAgentEvent(ctx, db, project, s.owner, connection, e) == nil {
		s.notifyRun(e.RunID)
	}
}
