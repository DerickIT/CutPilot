package app

import (
	"context"
	"encoding/json"
	"unicode/utf8"

	"cutpilot/internal/domain"
	"cutpilot/internal/store"
	"cutpilot/internal/validation"
	"cutpilot/internal/workflow"
)

// A second business ACL protects against stale connections even when the
// transport already checked run/attempt identity. No model-selected paths.
func (s *RunService) tool(ctx context.Context, method string, raw json.RawMessage) (any, error) {
	s.mu.Lock()
	a := s.active
	s.mu.Unlock()
	if a == nil || a.attempt == "" {
		return nil, workflow.ErrUnauthorized
	}
	// Reuse the contract's bounded recursive duplicate-key scanner as well as
	// the envelope shape before any typed decode can discard unknown fields.
	frame, _ := json.Marshal(map[string]any{"v": 1, "kind": "request", "id": "tool", "method": method, "params": raw})
	if validation.Check("rpc-envelope.schema.json", frame) != nil {
		return nil, validation.ErrInvalid
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return nil, validation.ErrInvalid
	}
	var runID string
	if json.Unmarshal(fields["run_id"], &runID) != nil || runID != a.id {
		return nil, workflow.ErrUnauthorized
	}
	allowed := map[string]bool{"run_id": true}
	if method == "transcript.get" {
		for _, k := range []string{"from_ms", "to_ms", "cursor"} {
			allowed[k] = true
		}
	}
	if method != "plan.submit" {
		for k := range fields {
			if !allowed[k] {
				return nil, validation.ErrInvalid
			}
		}
	}
	state, err := store.LoadReview(ctx, a.db, a.id)
	if err != nil || state.ConnectionID != a.connection || state.AttemptID != a.attempt || state.ProjectID != a.project || state.Status != workflow.Running || state.PlanStep != workflow.Running {
		return nil, workflow.ErrConflict
	}
	if method == "workflow.status" {
		return map[string]any{"stage": "plan", "status": state.Status, "cloud_authorized": s.authorized(ctx, a)}, nil
	}
	if !s.authorized(ctx, a) {
		return nil, workflow.ErrUnauthorized
	}
	in, err := s.inputs(ctx, a)
	if err != nil {
		return nil, err
	}
	switch method {
	case "project.get":
		p := in.Project
		return map[string]any{"id": p.ID, "width": p.Width, "height": p.Height, "duration_ms": p.DurationMS, "base_revision": state.Revision}, nil
	case "templates.list":
		items := []map[string]string{}
		if in.Catalog[domain.ChapterTitle] {
			items = append(items, map[string]string{"id": domain.ChapterTitle, "description": "中文章节标题透明叠加，入场、停留和退场；不识别视频画面"})
		}
		return map[string]any{"templates": items}, nil
	case "transcript.get":
		return transcriptPage(raw, in.Transcript)
	case "plan.submit":
		var p domain.PlanSubmission
		if validation.Check("plan-submit.schema.json", raw) != nil || json.Unmarshal(raw, &p) != nil {
			return nil, validation.ErrInvalid
		}
		var receipt workflow.ProposalReceipt
		effects, err := store.UpdateReview(ctx, a.db, a.id, s.owner, func(cur *workflow.ReviewState) (workflow.ReviewEffects, error) {
			r, e, err := cur.Submit(a.connection, p, in)
			receipt = r
			return e, err
		})
		if err != nil {
			return nil, workflow.ErrConflict
		}
		if len(effects.Events) > 0 {
			s.notifyRun(a.id)
		}
		return receipt, nil
	default:
		return nil, workflow.ErrUnauthorized
	}
}
func transcriptPage(raw json.RawMessage, t domain.Transcript) (any, error) {
	var args struct {
		Cursor int    `json:"cursor"`
		From   int64  `json:"from_ms"`
		To     *int64 `json:"to_ms"`
	}
	if json.Unmarshal(raw, &args) != nil || args.Cursor < 0 || args.Cursor > len(t.Segments) || args.From < 0 || (args.To != nil && *args.To <= args.From) {
		return nil, validation.ErrInvalid
	}
	type row struct {
		Index int    `json:"index"`
		Start int64  `json:"start_ms"`
		End   int64  `json:"end_ms"`
		Text  string `json:"text"`
	}
	rows := []row{}
	size := 0
	var next *int
	for i := args.Cursor; i < len(t.Segments); i++ {
		seg := t.Segments[i]
		if seg.EndMS <= args.From || (args.To != nil && seg.StartMS >= *args.To) {
			continue
		}
		n := utf8.RuneCountInString(seg.Text)
		if n > 5000 {
			return nil, validation.ErrInvalid
		}
		if size+n > 5000 {
			next = new(i)
			break
		}
		size += n
		rows = append(rows, row{i, seg.StartMS, seg.EndMS, seg.Text})
	}
	return map[string]any{"segments": rows, "next_cursor": next}, nil
}
