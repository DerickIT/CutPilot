package worker

import (
	"encoding/json"
	"math"
	"unicode/utf8"
)

// PublicAgentPayload rebuilds a small allowlisted record for the event log.
// The wire call_id can be arbitrary private data. Never copy the original
// object, including on validation failure or when new RPC fields are added.
func (e Event) PublicAgentPayload() (json.RawMessage, bool) {
	if len(e.Payload) > MaxLineBytes || !utf8.Valid(e.Payload) {
		return nil, false
	}
	fields, ok := object(e.Payload)
	if !ok {
		return nil, false
	}
	out, ok := publicAgentFields(e.Name, fields)
	if !ok {
		return nil, false
	}
	payload, err := json.Marshal(out)
	return payload, err == nil
}

func publicAgentFields(name string, fields map[string]json.RawMessage) (map[string]any, bool) {
	out := make(map[string]any, 4)
	switch name {
	case "agent.tool.started", "agent.tool.finished":
		var tool, call string
		if json.Unmarshal(fields["tool"], &tool) != nil || !allowedTools[tool] ||
			json.Unmarshal(fields["call_id"], &call) != nil || !validID(call) {
			return nil, false
		}
		out["tool"] = tool
		if name == "agent.tool.finished" {
			var ok *bool
			if len(fields) != 3 || json.Unmarshal(fields["ok"], &ok) != nil || ok == nil {
				return nil, false
			}
			out["ok"] = *ok
		} else if len(fields) != 2 {
			return nil, false
		}
	case "agent.usage":
		if len(fields) != 3 && len(fields) != 4 {
			return nil, false
		}
		for _, key := range []string{"input_tokens", "output_tokens", "total_tokens"} {
			// Both Node and the UI use JavaScript numbers. Reject lossy counts.
			var n *int64
			if json.Unmarshal(fields[key], &n) != nil || n == nil || *n < 0 || *n > 1<<53-1 {
				return nil, false
			}
			out[key] = *n
		}
		if len(fields) == 4 {
			var cost *float64
			if json.Unmarshal(fields["cost"], &cost) != nil || cost == nil || math.IsNaN(*cost) || math.IsInf(*cost, 0) || *cost < 0 {
				return nil, false
			}
			out["cost"] = *cost
		}
	default:
		return nil, false
	}
	return out, true
}

func (s *Supervisor) receiveEvent(f map[string]json.RawMessage) bool {
	var run, name string
	if json.Unmarshal(f["run_id"], &run) != nil || !validID(run) || json.Unmarshal(f["event"], &name) != nil {
		return false
	}
	payload, ok := object(f["payload"])
	if !ok {
		return false
	}
	s.mu.Lock()
	job := s.job
	if job == nil || job.run != run || job.kind == "planning" && !job.accepted {
		s.mu.Unlock()
		return true
	} // stale notifications have no authority
	if job.ctx.Err() != nil && name != "agent.settled" {
		s.mu.Unlock()
		return true
	}
	valid := false
	terminal := false
	switch name {
	case "agent.settled":
		var attempt string
		var success bool
		if json.Unmarshal(payload["attempt_id"], &attempt) != nil || attempt != job.attempt {
			s.mu.Unlock()
			return true
		}
		valid = job.kind == "planning" && (string(payload["ok"]) == "true" || string(payload["ok"]) == "false") && json.Unmarshal(payload["ok"], &success) == nil && (len(payload) == 2 || len(payload) == 3 && !success)
		if len(payload) == 3 {
			var code string
			valid = valid && json.Unmarshal(payload["code"], &code) == nil && knownCode(code)
		}
		if job.ctx.Err() != nil && success {
			s.mu.Unlock()
			return false
		}
		terminal = valid
	case "agent.tool.started", "agent.tool.finished", "agent.usage":
		if job.kind == "planning" {
			_, valid = publicAgentFields(name, payload)
		}
	case "render.progress":
		var scene, stage string
		var rendered, encoded, total int
		valid = job.kind == "render" && len(payload) == 5 && json.Unmarshal(payload["scene_id"], &scene) == nil && scene == job.scene && json.Unmarshal(payload["rendered_frames"], &rendered) == nil && json.Unmarshal(payload["encoded_frames"], &encoded) == nil && json.Unmarshal(payload["total_frames"], &total) == nil && total == job.frames && rendered >= 0 && rendered <= total && encoded >= 0 && encoded <= total && json.Unmarshal(payload["stitch_stage"], &stage) == nil && (stage == "encoding" || stage == "muxing")
	}
	if !valid {
		s.mu.Unlock()
		return false
	}
	if terminal {
		s.job = nil
		job.cancel()
	}
	s.mu.Unlock()
	if s.onEvent == nil {
		return true
	}
	event := Event{RunID: run, AttemptID: job.attempt, Name: name, Payload: append(json.RawMessage(nil), f["payload"]...)}
	select {
	case s.events <- event:
		return true
	default:
		return false
	}
}
func knownCode(code string) bool {
	switch code {
	case "E_SCHEMA_INVALID", "E_MODEL_CONFIG", "E_AUTH", "E_MODEL_TOOLS", "E_PATH_FORBIDDEN", "E_RENDER_FAILED", "E_CANCELLED", "E_CONFLICT", "E_INTERNAL", "E_WORKER_EXITED":
		return true
	}
	return false
}
func (s *Supervisor) eventLoop() {
	for {
		select {
		case event := <-s.events:
			func() {
				defer func() {
					if recover() != nil {
						s.stop(ErrProtocol)
					}
				}()
				if s.onEvent != nil {
					s.onEvent(event)
				}
			}()
		case <-s.life.Done():
			return
		}
	}
}
