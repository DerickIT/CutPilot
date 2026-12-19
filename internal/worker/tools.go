package worker

import (
	"context"
	"encoding/json"
	"time"
)

var allowedTools = map[string]bool{"project.get": true, "transcript.get": true, "templates.list": true, "workflow.status": true, "plan.submit": true}

// Validate the envelope ACL before handing any model data to trusted Go code.
// Payload schemas and transaction semantics remain the host handler's job.
func (s *Supervisor) receiveTool(id, method string, raw json.RawMessage) bool {
	s.mu.Lock()
	if s.seen == nil {
		s.seen = make(map[string]bool)
	}
	if s.seen[id] || len(s.seen) >= 4096 {
		s.mu.Unlock()
		return false
	}
	s.seen[id] = true
	job := s.job
	authorized := job != nil && job.kind == "planning" && job.accepted && job.ctx.Err() == nil && s.tools != nil && allowedTools[method]
	if authorized {
		fields, ok := object(raw)
		var run, attempt, project string
		authorized = ok && json.Unmarshal(fields["run_id"], &run) == nil && run == job.run
		switch method {
		case "plan.submit":
			plan, ok := object(fields["plan"])
			authorized = authorized && ok && json.Unmarshal(fields["attempt_id"], &attempt) == nil && attempt == job.attempt &&
				json.Unmarshal(plan["project_id"], &project) == nil && project == job.project
			for key := range fields {
				switch key {
				case "run_id", "attempt_id", "proposal_id", "base_revision", "plan", "summary", "evidence":
				default:
					authorized = false
				}
			}
		case "transcript.get":
			for key := range fields {
				if key != "run_id" && key != "from_ms" && key != "to_ms" && key != "cursor" {
					authorized = false
				}
			}
		default:
			authorized = authorized && len(fields) == 1
		}
	}
	s.mu.Unlock()
	if !authorized {
		return s.toolReply(id, nil, "E_AUTH")
	}
	select {
	case s.toolSlots <- struct{}{}:
	default:
		return s.toolReply(id, nil, "E_CONFLICT")
	}
	raw = append(json.RawMessage(nil), raw...)
	go func() {
		defer func() { <-s.toolSlots }()
		ctx, cancel := context.WithTimeout(job.ctx, 30*time.Second)
		defer cancel()
		value, err := safeTool(s.tools, ctx, method, raw)
		s.mu.Lock()
		current := s.job == job && job.ctx.Err() == nil && s.stopped == nil
		s.mu.Unlock()
		code := ""
		if !current || ctx.Err() != nil {
			code = "E_CANCELLED"
		} else if err != nil {
			code = "E_SCHEMA_INVALID"
		}
		if !s.toolReply(id, value, code) {
			s.stop(ErrProtocol)
		}
	}()
	return true
}
func safeTool(handler func(context.Context, string, json.RawMessage) (any, error), ctx context.Context, method string, raw json.RawMessage) (value any, err error) {
	defer func() {
		if recover() != nil {
			value = nil
			err = ErrProtocol
		}
	}()
	return handler(ctx, method, raw)
}
func (s *Supervisor) toolReply(id string, value any, code string) bool {
	frame := map[string]any{"v": 1, "kind": "response", "id": id, "ok": code == ""}
	if code == "" {
		frame["result"] = value
	} else {
		frame["error"] = map[string]any{"code": code, "message": code, "retryable": false}
	}
	line, err := json.Marshal(frame)
	if err != nil || len(line) > MaxLineBytes {
		return false
	}
	select {
	case s.outbound <- line:
		return true
	default:
		return false
	}
}
