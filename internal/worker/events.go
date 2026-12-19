package worker

import (
	"encoding/json"
	"math"
)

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
	case "agent.tool.started", "agent.tool.finished":
		var tool, call string
		valid = job.kind == "planning" && json.Unmarshal(payload["tool"], &tool) == nil && allowedTools[tool] && json.Unmarshal(payload["call_id"], &call) == nil && validID(call)
		if name == "agent.tool.finished" {
			var success bool
			valid = valid && len(payload) == 3 && json.Unmarshal(payload["ok"], &success) == nil
		} else {
			valid = valid && len(payload) == 2
		}
	case "agent.usage":
		valid = job.kind == "planning" && (len(payload) == 3 || len(payload) == 4)
		for _, key := range []string{"input_tokens", "output_tokens", "total_tokens"} {
			var n int64
			valid = valid && json.Unmarshal(payload[key], &n) == nil && n >= 0
		}
		if len(payload) == 4 {
			var cost float64
			valid = valid && json.Unmarshal(payload["cost"], &cost) == nil && !math.IsNaN(cost) && !math.IsInf(cost, 0) && cost >= 0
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
	event := Event{RunID: run, Name: name, Payload: append(json.RawMessage(nil), f["payload"]...)}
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
