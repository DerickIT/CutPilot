package workflow

import (
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"cutpilot/internal/domain"
)

type fixture struct {
	Transcript domain.Transcript
	Submit     domain.PlanSubmission
	Settled    struct {
		RunID   string `json:"run_id"`
		Payload struct {
			AttemptID string `json:"attempt_id"`
			OK        bool
		}
	}
	Review          ReviewSnapshot
	AfterSelect     ReviewSnapshot `json:"after_select"`
	Select, Confirm domain.ReviewCommand
	Regenerate      domain.ReviewCommand `json:"alternative_regenerate"`
	ctx             ReviewContext
	s               *ReviewState
}

const conn = "worker-1"

func load(t *testing.T) fixture {
	t.Helper()
	data, err := os.ReadFile("../../docs/contracts/examples/plan-review.json")
	if err != nil {
		t.Fatal(err)
	}
	var f fixture
	if err = json.Unmarshal(data, &f); err != nil {
		t.Fatal(err)
	}
	f.ctx = ReviewContext{
		Project:    domain.Project{ID: f.Submit.Plan.ProjectID, Width: 1080, Height: 1920, DurationMS: 30000, SourceHash: f.Transcript.SourceHash},
		Transcript: f.Transcript, Catalog: domain.TemplateCatalog{domain.ChapterTitle: true}, ResourcesHash: "assets-v1",
		NextAttempt: PlanningAttempt{f.Submit.AttemptID, conn, true}, Now: time.Unix(100, 0).UTC(),
	}
	f.s, err = NewReview(f.Submit.RunID, "", f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

func checkEffect(t *testing.T, got ReviewEffects, err error, dispatch ReviewDispatch, events ...string) {
	t.Helper()
	if (dispatch == "" && len(events) == 0 && got.Lease != "") || (dispatch != "" && dispatch != StopExecution && got.Lease != AcquireLease) {
		t.Fatalf("unexpected lease effect: %+v", got)
	}
	if err != nil || got.Dispatch != dispatch || !slices.Equal(got.Events, events) {
		t.Fatalf("effect %+v, error %v; expected %q and %v", got, err, dispatch, events)
	}
}

func reject(t *testing.T, got ReviewEffects, err error) {
	t.Helper()
	if err == nil || got.Dispatch != "" || got.Lease != "" || len(got.Events) != 0 {
		t.Fatalf("expected rejection, got %+v %v", got, err)
	}
}

func (f fixture) submit(t *testing.T) ProposalReceipt {
	t.Helper()
	r, effect, err := f.s.Submit(conn, f.Submit, f.ctx)
	checkEffect(t, effect, err, "", "plan.proposed")
	if !r.Accepted || r.Revision != f.Submit.BaseRevision+1 || r.ProposalID != f.Submit.ProposalID || f.s.Snapshot() != nil {
		t.Fatalf("wrong proposal receipt or premature publication: %+v", r)
	}
	return r
}

func ready(t *testing.T) fixture {
	t.Helper()
	f := load(t)
	f.submit(t)
	e := f.Settled
	effect, err := f.s.Settle(conn, e.RunID, e.Payload.AttemptID, e.Payload.OK)
	checkEffect(t, effect, err, "", "plan.review_ready")
	if effect.Lease != ReleaseLease || f.s.Status != AwaitingConfirmation || f.s.PlanStep != "pending" {
		t.Fatal("not waiting")
	}
	return f
}

func selected(t *testing.T) fixture {
	t.Helper()
	f := ready(t)
	r, effect, err := f.s.ReviewPlan(f.Select, f.ctx)
	checkEffect(t, effect, err, "", "plan.selection_changed")
	if r != (ReviewReceipt{f.Submit.RunID, f.AfterSelect.Revision, AwaitingConfirmation}) {
		t.Fatalf("bad receipt %+v", r)
	}
	return f
}

func reload(t *testing.T, s *ReviewState) *ReviewState {
	t.Helper()
	data, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	var restored ReviewState
	if err = json.Unmarshal(data, &restored); err != nil || !reflect.DeepEqual(*s, restored) {
		t.Fatalf("checkpoint lost state: %v", err)
	}
	return &restored
}

func TestReviewFixtureCaptionsOnly(t *testing.T) {
	f := ready(t)
	check := func(want ReviewSnapshot) {
		t.Helper()
		v := f.s.Snapshot()
		if v == nil || v.Revision != want.Revision || v.ProposalID != want.ProposalID || !reflect.DeepEqual(v.SceneIDs, want.SceneIDs) ||
			v.CaptionsEnabled != want.CaptionsEnabled || v.ApprovedRevision != nil || len(v.Candidate.Scenes) != 1 ||
			len(v.EffectivePlan.Scenes) != len(want.SceneIDs) || v.Evidence[0].TranscriptSegment != f.Transcript.Segments[1] {
			t.Fatalf("review differs from contract fixture: %+v", v)
		}
		if _, err := f.s.ApprovedPlan(f.ctx); err == nil {
			t.Fatal("gate opened before confirmation")
		}
	}
	check(f.Review)
	first, e, err := f.s.ReviewPlan(f.Select, f.ctx)
	checkEffect(t, e, err, "", "plan.selection_changed")
	f.s = reload(t, f.s)
	checkEffect(t, f.s.Reopen(), nil, "")
	e, err = f.s.Resume(f.ctx)
	checkEffect(t, e, err, "")
	check(f.AfterSelect)
	r, e, err := f.s.ReviewPlan(f.Confirm, f.ctx)
	checkEffect(t, e, err, StartCompose, "plan.confirmed", "stage.completed")
	if r.Revision != f.Confirm.Revision || r.Status != Running || f.s.PlanStep != "succeeded" || *f.s.Snapshot().ApprovedRevision != r.Revision {
		t.Fatal("wrong approval")
	}
	p, err := f.s.ApprovedPlan(f.ctx)
	if err != nil || p.Scenes == nil || len(p.Scenes) != 0 || !p.Captions.Enabled || !p.Audio.PreserveOriginal {
		t.Fatalf("wrong final plan: %+v %v", p, err)
	}
	f.s = reload(t, f.s)
	for _, pair := range []struct {
		cmd  domain.ReviewCommand
		want ReviewReceipt
	}{{f.Select, first}, {f.Confirm, r}} {
		replay, e, err := f.s.ReviewPlan(pair.cmd, f.ctx)
		checkEffect(t, e, err, "")
		if replay != pair.want {
			t.Fatal("replay did not return original receipt")
		}
	}
	f.Confirm.RequestID = "window-2"
	_, e, err = f.s.ReviewPlan(f.Confirm, f.ctx)
	reject(t, e, err)
}

func TestReviewAttemptBindingAndIdempotency(t *testing.T) {
	f := load(t)
	for _, edit := range []func(*domain.PlanSubmission){
		func(p *domain.PlanSubmission) { p.RunID = "other" }, func(p *domain.PlanSubmission) { p.AttemptID = "other" },
		func(p *domain.PlanSubmission) { p.Plan.ProjectID = "other" }, func(p *domain.PlanSubmission) { p.BaseRevision = 1 },
		func(p *domain.PlanSubmission) { p.Plan.BaseRevision = 1 }, func(p *domain.PlanSubmission) { p.Summary = " " },
		func(p *domain.PlanSubmission) { p.Plan.Audio.PreserveOriginal = false }, func(p *domain.PlanSubmission) { p.Evidence = nil },
	} {
		p := f.Submit
		edit(&p)
		_, e, err := f.s.Submit(conn, p, f.ctx)
		reject(t, e, err)
	}
	_, e, err := f.s.Submit("stale", f.Submit, f.ctx)
	reject(t, e, err)
	first := f.submit(t)
	f.s = reload(t, f.s)
	r, e, err := f.s.Submit(conn, f.Submit, f.ctx)
	checkEffect(t, e, err, "")
	if r != first {
		t.Fatal("proposal replay changed receipt")
	}
	for _, edit := range []func(*domain.PlanSubmission){func(p *domain.PlanSubmission) { p.Summary += "!" }, func(p *domain.PlanSubmission) { p.ProposalID = "other" }} {
		p := f.Submit
		edit(&p)
		_, e, err = f.s.Submit(conn, p, f.ctx)
		reject(t, e, err)
		if !errors.Is(err, ErrConflict) {
			t.Fatal(err)
		}
	}
	for _, ids := range [][3]string{{"stale", f.s.RunID, f.s.AttemptID}, {conn, "other", f.s.AttemptID}, {conn, f.s.RunID, "other"}} {
		e, err = f.s.Settle(ids[0], ids[1], ids[2], true)
		reject(t, e, err)
	}
	f.Confirm.Revision = 1
	_, e, err = f.s.ReviewPlan(f.Confirm, f.ctx)
	reject(t, e, err)
	if f.s.Revision != 1 || f.s.Approval != nil || f.s.Snapshot() != nil {
		t.Fatal("rejected attempt changed state")
	}
}

func TestReviewRegenerateOnlyOnce(t *testing.T) {
	f := selected(t)
	ctx := f.ctx
	ctx.NextAttempt = PlanningAttempt{"go-2", conn, false}
	if _, err := NewReview(f.s.RunID, "", ctx); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("started without authorization")
	}
	_, e, err := f.s.ReviewPlan(f.Regenerate, ctx)
	reject(t, e, err)
	if !errors.Is(err, ErrUnauthorized) {
		t.Fatal(err)
	}
	_, e, err = f.s.ReviewPlan(f.Regenerate, f.ctx) // attempt ID reuse
	reject(t, e, err)
	ctx.NextAttempt.Authorized = true
	r, e, err := f.s.ReviewPlan(f.Regenerate, ctx)
	checkEffect(t, e, err, StartPlanning, "plan.regeneration_requested")
	if r.Revision != 3 || f.s.Status != Running || f.s.Snapshot() != nil || f.s.Instruction != *f.Regenerate.Instruction {
		t.Fatal("regeneration kept stale candidate")
	}
	f.s = reload(t, f.s)
	replay, e, err := f.s.ReviewPlan(f.Regenerate, f.ctx)
	checkEffect(t, e, err, "")
	if r != replay {
		t.Fatal("regeneration replay lost receipt")
	}
	_, e, err = f.s.Submit(conn, f.Submit, ctx)
	reject(t, e, err)
	e, err = f.s.Settle(conn, f.Submit.RunID, f.Submit.AttemptID, true)
	reject(t, e, err)
	f.Submit.AttemptID, f.Submit.BaseRevision, f.Submit.Plan.BaseRevision = "go-2", 3, 3
	_, e, err = f.s.Submit(conn, f.Submit, ctx) // proposal ID belongs to go-1
	reject(t, e, err)
	f.Submit.ProposalID = "prop_2"
	f.ctx = ctx
	f.submit(t)
	e, err = f.s.Settle(conn, f.s.RunID, "go-2", true)
	checkEffect(t, e, err, "", "plan.review_ready")
	_, e, err = f.s.ReviewPlan(f.Confirm, ctx)
	reject(t, e, err)
	if f.s.Revision != 4 || f.s.Snapshot().ProposalID != "prop_2" {
		t.Fatal("wrong regenerated version")
	}
}
