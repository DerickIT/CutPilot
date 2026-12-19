package workflow

import (
	"errors"
	"testing"

	"cutpilot/internal/domain"
)

func TestReviewRejectsStaleOrInvalidCommands(t *testing.T) {
	f := selected(t)
	before := digest(f.s)
	for _, cmd := range []domain.ReviewCommand{
		{RunID: f.s.RunID, RequestID: "stale", Action: domain.ReviewConfirm, Revision: 1},
		{RunID: "other", RequestID: "other", Action: domain.ReviewConfirm, Revision: 2},
		{RunID: f.s.RunID, RequestID: f.Select.RequestID, Action: domain.ReviewConfirm, Revision: 2},
		{RunID: f.s.RunID, RequestID: "empty", Action: domain.ReviewSelect, Revision: 2, SceneIDs: []string{}, CaptionsEnabled: new(false)},
		{RunID: f.s.RunID, RequestID: "unknown", Action: domain.ReviewSelect, Revision: 2, SceneIDs: []string{"scene_other"}, CaptionsEnabled: new(true)},
		{RunID: f.s.RunID, RequestID: "extra", Action: domain.ReviewConfirm, Revision: 2, CaptionsEnabled: new(true)},
	} {
		_, e, err := f.s.ReviewPlan(cmd, f.ctx)
		reject(t, e, err)
		if cmd.RequestID == f.Select.RequestID && !errors.Is(err, ErrConflict) {
			t.Fatal("payload conflict not reported")
		}
	}
	other := f.ctx
	other.Project.ID = "other"
	_, e, err := f.s.ReviewPlan(f.Select, other) // prior receipt must not bypass ownership
	reject(t, e, err)
	if digest(f.s) != before {
		t.Fatal("failed command modified checkpoint")
	}
}

func TestReviewUnprovenCompletionNeverRetries(t *testing.T) {
	for _, mode := range []string{"missing proposal", "failed settle", "interrupted"} {
		t.Run(mode, func(t *testing.T) {
			f := load(t)
			if mode != "missing proposal" {
				f.submit(t)
			}
			if mode == "interrupted" {
				f.s = reload(t, f.s)
				checkEffect(t, f.s.Reopen(), nil, "", "run.interrupted")
				if f.s.Status != Interrupted || f.s.Candidate == nil {
					t.Fatal("lost unsettled checkpoint")
				}
			} else {
				e, err := f.s.Settle(conn, f.s.RunID, f.s.AttemptID, mode == "missing proposal")
				checkEffect(t, e, err, "", "stage.failed")
			}
			e, err := f.s.Resume(f.ctx)
			reject(t, e, err)
			e, err = f.s.Settle(conn, f.s.RunID, f.s.AttemptID, true)
			reject(t, e, err)
			if f.s.Snapshot() != nil || f.s.Approval != nil {
				t.Fatal("unproven completion became reviewable")
			}
		})
	}
}

func approved(t *testing.T) fixture {
	t.Helper()
	f := selected(t)
	f.Select.Revision, f.Select.RequestID, f.Select.SceneIDs = 2, "restore", f.Review.SceneIDs
	_, e, err := f.s.ReviewPlan(f.Select, f.ctx)
	checkEffect(t, e, err, "", "plan.selection_changed")
	f.Confirm.Revision = 3
	_, e, err = f.s.ReviewPlan(f.Confirm, f.ctx)
	checkEffect(t, e, err, StartRender, "plan.confirmed", "stage.completed")
	return f
}

func TestReviewManualResumeAndPlanIsolation(t *testing.T) {
	f := approved(t)
	f.s = reload(t, f.s)
	checkEffect(t, f.s.Reopen(), nil, "", "run.interrupted")
	if _, err := f.s.ApprovedPlan(f.ctx); err == nil {
		t.Fatal("ran before manual resume")
	}
	_, e, err := f.s.ReviewPlan(f.Confirm, f.ctx)
	checkEffect(t, e, err, "") // lost ACK does not resume
	e, err = f.s.Resume(f.ctx)
	checkEffect(t, e, err, ContinueApproved, "run.resumed")
	e, err = f.s.Resume(f.ctx)
	reject(t, e, err)
	p, err := f.s.ApprovedPlan(f.ctx)
	if err != nil || len(p.Scenes) != 1 {
		t.Fatalf("restored scene missing: %v", err)
	}
	f.Submit.Plan.Scenes[0].Props.Title = "mutated input"
	p.Scenes[0].Props.Title = "mutated output"
	v := f.s.Snapshot()
	v.Candidate.Scenes[0].Props.Title = "mutated candidate"
	v.EffectivePlan.Scenes[0].Props.Title = "mutated snapshot"
	v.Evidence[0].Text = "mutated quote"
	if _, err := f.s.ApprovedPlan(f.ctx); err != nil {
		t.Fatalf("checkpoint aliased external slices: %v", err)
	}
}

func TestReviewGateRejectsStaleEvidenceAndApproval(t *testing.T) {
	for name, mutate := range map[string]func(*fixture){
		"source":            func(f *fixture) { f.ctx.Project.SourceHash = "different" },
		"transcript":        func(f *fixture) { f.ctx.Transcript.Segments[0].Text = "changed" },
		"templates":         func(f *fixture) { delete(f.ctx.Catalog, domain.ChapterTitle) },
		"resources":         func(f *fixture) { f.ctx.ResourcesHash = "assets-v2" },
		"citation":          func(f *fixture) { f.s.Evidence[0].Text = "changed" },
		"candidate":         func(f *fixture) { f.s.Candidate.Summary = "changed" },
		"effective plan":    func(f *fixture) { f.s.EffectivePlan.Scenes[0].Props.Title = "changed" },
		"approval run":      func(f *fixture) { f.s.Approval.RunID = "other" },
		"approval revision": func(f *fixture) { f.s.Approval.Revision-- },
		"approval hash":     func(f *fixture) { f.s.Approval.PlanHash = "changed" },
		"missing approval":  func(f *fixture) { f.s.Approval = nil },
		"missing receipt":   func(f *fixture) { delete(f.s.Commands, f.Confirm.RequestID) },
	} {
		t.Run(name, func(t *testing.T) {
			f := approved(t)
			mutate(&f)
			if _, err := f.s.ApprovedPlan(f.ctx); err == nil {
				t.Fatal("stale approval passed execution gate")
			}
			f.s.Reopen()
			e, err := f.s.Resume(f.ctx)
			checkEffect(t, e, err, "", "plan.review_ready")
			if f.s.Status != AwaitingConfirmation || f.s.Snapshot().ApprovedRevision != nil {
				t.Fatal("stale approval reinstated")
			}
			if name == "resources" {
				f.Confirm.RequestID = "try-again"
				_, e, err = f.s.ReviewPlan(f.Confirm, f.ctx)
				reject(t, e, err)
			}
		})
	}
}

func TestReviewCancellationIsTerminal(t *testing.T) {
	for _, start := range []func(*testing.T) fixture{load, selected, approved} {
		f := start(t)
		var want ReviewDispatch
		if f.s.Status == Running {
			want = StopExecution
		}
		e, err := f.s.Cancel()
		checkEffect(t, e, err, want, "run.cancelled")
		e, err = f.s.Cancel()
		checkEffect(t, e, err, "")
		f.Confirm.RequestID = "late"
		_, e, err = f.s.ReviewPlan(f.Confirm, f.ctx)
		reject(t, e, err)
		_, e, err = f.s.Submit(conn, f.Submit, f.ctx)
		reject(t, e, err)
		e, err = f.s.Settle(conn, f.s.RunID, f.s.AttemptID, true)
		reject(t, e, err)
		e, err = f.s.Resume(f.ctx)
		reject(t, e, err)
		if _, err := f.s.ApprovedPlan(f.ctx); err == nil || f.s.Status != Cancelled {
			t.Fatal("cancelled run revived")
		}
	}
}
