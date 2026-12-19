package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	"cutpilot/internal/domain"
	"cutpilot/internal/workflow"
)

type reviewFixture struct {
	Transcript      domain.Transcript
	Submit          domain.PlanSubmission
	Select, Confirm domain.ReviewCommand
	Regenerate      domain.ReviewCommand `json:"alternative_regenerate"`
	path            string
	live            workflow.ReviewContext
}

const testOwner = "host-1"

func newReviewDB(t *testing.T) reviewFixture {
	t.Helper()
	var f reviewFixture
	data, err := os.ReadFile("../../docs/contracts/examples/plan-review.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatal(err)
	}
	f.path = filepath.Join(t.TempDir(), "中文 100%23 #&mode=rwc", "project.db")
	p := domain.Project{ID: f.Submit.Plan.ProjectID, Name: "项目", SourcePath: "source.mp4", SourceHash: f.Transcript.SourceHash,
		DurationMS: 30000, Width: 1080, Height: 1920, CreatedAt: time.Unix(100, 0).UTC().Format(time.RFC3339Nano)}
	ctx := t.Context()
	if err := Create(ctx, f.path, p); err != nil {
		t.Fatal(err)
	}
	if got, err := Load(ctx, f.path); err != nil || got != p {
		t.Fatalf("project round trip: %+v, %v", got, err)
	}
	f.live = workflow.ReviewContext{Project: p, Transcript: f.Transcript, Catalog: domain.TemplateCatalog{domain.ChapterTitle: true},
		ResourcesHash: "resources-v1", Now: time.Unix(101, 998).UTC(),
		NextAttempt: workflow.PlanningAttempt{ID: f.Submit.AttemptID, ConnectionID: "worker-1", Authorized: true}}
	s, err := workflow.NewReview(f.Submit.RunID, "", f.live)
	if err != nil {
		t.Fatal(err)
	}
	if err := CreateReview(ctx, f.path, testOwner, s); err != nil {
		t.Fatal(err)
	}
	if err := CreateReview(ctx, f.path, testOwner, s); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("duplicate creation: %v", err)
	}
	if got := f.load(t); !reflect.DeepEqual(got, s) {
		t.Fatalf("initial state differs: %+v", got)
	}
	return f
}

func (f reviewFixture) load(t *testing.T) *workflow.ReviewState {
	t.Helper()
	s, err := LoadReview(t.Context(), f.path, f.Submit.RunID)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func (f reviewFixture) owner(t *testing.T, want string) {
	t.Helper()
	if owner, err := ReviewOwner(t.Context(), f.path, f.Submit.RunID); err != nil || owner != want {
		t.Fatalf("owner %q, want %q: %v", owner, want, err)
	}
}

func (f reviewFixture) submit(t *testing.T) {
	t.Helper()
	for i := range 2 {
		var receipt workflow.ProposalReceipt
		e, err := UpdateReview(t.Context(), f.path, f.Submit.RunID, testOwner, func(s *workflow.ReviewState) (workflow.ReviewEffects, error) {
			r, e, err := s.Submit(f.live.NextAttempt.ConnectionID, f.Submit, f.live)
			receipt = r
			return e, err
		})
		if err != nil || !receipt.Accepted || receipt.Revision != f.Submit.BaseRevision+1 || len(e.Events) != 1-i || e.Dispatch != "" {
			t.Fatalf("submission %d: %+v, %+v, %v", i, receipt, e, err)
		}
	}
	if s := f.load(t); s.Candidate == nil || s.Snapshot() != nil || s.Status != workflow.Running {
		t.Fatalf("submission treated as successful settle: %+v", s)
	}
}

func (f reviewFixture) settle(t *testing.T) {
	t.Helper()
	e, err := UpdateReview(t.Context(), f.path, f.Submit.RunID, testOwner, func(s *workflow.ReviewState) (workflow.ReviewEffects, error) {
		return s.Settle(f.live.NextAttempt.ConnectionID, f.Submit.RunID, f.Submit.AttemptID, true)
	})
	if err != nil || e.Lease != workflow.ReleaseLease || e.Dispatch != "" {
		t.Fatalf("settle: %+v, %v", e, err)
	}
	f.owner(t, "")
}

func (f reviewFixture) command(ctx context.Context, owner string, cmd domain.ReviewCommand) (workflow.ReviewReceipt, workflow.ReviewEffects, error) {
	var receipt workflow.ReviewReceipt
	e, err := UpdateReview(ctx, f.path, f.Submit.RunID, owner, func(s *workflow.ReviewState) (workflow.ReviewEffects, error) {
		r, e, err := s.ReviewPlan(cmd, f.live)
		receipt = r
		return e, err
	})
	return receipt, e, err
}

func selectedReview(t *testing.T) reviewFixture {
	t.Helper()
	f := newReviewDB(t)
	f.submit(t)
	f.settle(t)
	r, e, err := f.command(t.Context(), testOwner, f.Select)
	if err != nil || e.Dispatch != "" || r.Revision != 2 || r.Status != workflow.AwaitingConfirmation {
		t.Fatalf("select: %+v, %+v, %v", r, e, err)
	}
	return f
}

func reopen(s *workflow.ReviewState) (workflow.ReviewEffects, error) { return s.Reopen(), nil }

func TestSQLiteReviewConcurrentConfirmationAndRecovery(t *testing.T) {
	f := selectedReview(t)
	ctx, id := t.Context(), f.Submit.RunID
	if e, err := UpdateReview(ctx, f.path, id, testOwner, reopen); err != nil || len(e.Events) != 0 {
		t.Fatalf("waiting run interrupted: %+v %v", e, err)
	}
	if snap := f.load(t).Snapshot(); snap == nil || snap.Revision != 2 || snap.SceneIDs == nil || len(snap.SceneIDs) != 0 || len(snap.Candidate.Scenes) != 1 || snap.ApprovedRevision != nil {
		t.Fatalf("lost review selection: %+v", snap)
	}
	type result struct {
		owner string
		r     workflow.ReviewReceipt
		e     workflow.ReviewEffects
		err   error
	}
	start := make(chan struct{})
	results := make(chan result, 2)
	for _, owner := range []string{testOwner, "host-2"} {
		go func() {
			<-start
			r, e, err := f.command(ctx, owner, f.Confirm)
			results <- result{owner, r, e, err}
		}()
	}
	close(start)
	winner := ""
	for range 2 {
		got := <-results
		if got.err != nil || got.r != (workflow.ReviewReceipt{RunID: id, Revision: 2, Status: workflow.Running}) {
			t.Fatalf("concurrent confirmation failed: %+v", got)
		}
		if got.e.Dispatch != "" {
			if winner != "" || got.e.Dispatch != workflow.StartCompose || got.e.Lease != workflow.AcquireLease {
				t.Fatalf("unexpected dispatch: %+v", got)
			}
			winner = got.owner
		} else if got.e.Lease != "" || len(got.e.Events) != 0 {
			t.Fatalf("replayed effects: %+v", got)
		}
	}
	if winner == "" {
		t.Fatal("no confirmed dispatch")
	}
	f.owner(t, winner)
	if plan, err := f.load(t).ApprovedPlan(f.live); err != nil || plan.Scenes == nil || len(plan.Scenes) != 0 || !plan.Captions.Enabled {
		t.Fatalf("approved plan: %+v %v", plan, err)
	}
	events, err := ReviewEvents(ctx, f.path, id, 0)
	if err != nil {
		t.Fatal(err)
	}
	var types []string
	for _, event := range events {
		types = append(types, event.Type)
		var payload map[string]any
		if err := json.Unmarshal(event.Payload, &payload); err != nil || len(payload) != 2 || payload["status"] == nil || payload["revision"] == nil {
			t.Fatalf("unexpected public event: %+v", event)
		}
	}
	if !slices.Equal(types, []string{"stage.started", "plan.proposed", "plan.review_ready", "plan.selection_changed", "plan.confirmed", "stage.completed"}) {
		t.Fatalf("wrong events: %v", types)
	}
	if e, err := UpdateReview(ctx, f.path, id, "not-owner", reopen); !errors.Is(err, workflow.ErrConflict) || len(e.Events) != 0 {
		t.Fatalf("wrong owner interrupted run: %+v, %v", e, err)
	}
	if e, err := UpdateReview(ctx, f.path, id, winner, reopen); err != nil || e.Lease != workflow.ReleaseLease || e.Dispatch != "" {
		t.Fatalf("interrupt: %+v %v", e, err)
	}
	f.owner(t, "")
	if s := f.load(t); s.Status != workflow.Interrupted || s.Approval == nil || s.PlanStep != "succeeded" {
		t.Fatalf("lost approval on interruption: %+v", s)
	}
	if _, e, err := f.command(ctx, "third", f.Confirm); err != nil || e.Dispatch != "" || len(e.Events) != 0 {
		t.Fatalf("old confirmation dispatched: %+v %v", e, err)
	}
	e, err := UpdateReview(ctx, f.path, id, "third", func(s *workflow.ReviewState) (workflow.ReviewEffects, error) { return s.Resume(f.live) })
	if err != nil || e.Dispatch != workflow.ContinueApproved {
		t.Fatalf("manual resume: %+v %v", e, err)
	}
	f.owner(t, "third")
	if page, err := ReviewEvents(ctx, f.path, id, events[len(events)-1].Seq); err != nil || len(page) != 2 || page[0].Type != "run.interrupted" || page[1].Type != "run.resumed" {
		t.Fatalf("resume replay: %+v %v", page, err)
	}
}

func TestSQLiteConfirmationRollsBackOnFinalEventFailure(t *testing.T) {
	f := selectedReview(t)
	ctx := t.Context()
	db, err := open(f.path, "rw")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_event BEFORE INSERT ON events WHEN NEW.type='stage.completed'
		BEGIN SELECT RAISE(ABORT, 'injected event failure'); END`); err != nil {
		t.Fatal(err)
	}
	before := f.load(t)
	if _, e, err := f.command(ctx, testOwner, f.Confirm); err == nil || !reflect.DeepEqual(e, workflow.ReviewEffects{}) {
		t.Fatalf("failed transaction returned dispatch: %+v %v", e, err)
	}
	if got := f.load(t); !reflect.DeepEqual(got, before) {
		t.Fatalf("partial state persisted: %+v", got)
	}
	f.owner(t, "")
	if events, err := ReviewEvents(ctx, f.path, f.Submit.RunID, 0); err != nil || len(events) != 4 {
		t.Fatalf("partial event persisted: %+v %v", events, err)
	}
	if _, err := db.ExecContext(ctx, `DROP TRIGGER fail_event`); err != nil {
		t.Fatal(err)
	}
	if _, e, err := f.command(ctx, testOwner, f.Confirm); err != nil || e.Dispatch != workflow.StartCompose {
		t.Fatalf("confirmation not retryable after rollback: %+v %v", e, err)
	}
}

func TestSQLiteUnsettledCrashNeverRetries(t *testing.T) {
	f := newReviewDB(t)
	f.submit(t)
	ctx, id := t.Context(), f.Submit.RunID
	if _, err := UpdateReview(ctx, f.path, id, testOwner, reopen); err != nil {
		t.Fatal(err)
	}
	if s := f.load(t); s.Candidate == nil || s.SettledAttemptID != "" || s.Snapshot() != nil || s.Status != workflow.Interrupted {
		t.Fatalf("ambiguous attempt promoted or lost: %+v", s)
	}
	e, err := UpdateReview(ctx, f.path, id, testOwner, func(s *workflow.ReviewState) (workflow.ReviewEffects, error) { return s.Resume(f.live) })
	if !errors.Is(err, workflow.ErrConflict) || e.Dispatch != "" {
		t.Fatalf("paid attempt retried: %+v %v", e, err)
	}
	f.owner(t, "")
	if _, err := LoadReview(ctx, f.path, "nonexistent"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("missing run: %v", err)
	}
}

func TestSQLiteV1MigrationAndImmutableRows(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "legacy.db")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	db, err := open(path, "rw")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(ctx, initialSchema); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := MigrateReview(ctx, db); err != nil {
			t.Fatal(err)
		}
	}
	var version, fk int
	if err := db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil || version != 2 {
		t.Fatalf("schema version %d: %v", version, err)
	}
	if err := db.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&fk); err != nil || fk != 1 {
		t.Fatalf("foreign key setting %d: %v", fk, err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO execution_leases VALUES('missing-run','owner','now')`); err == nil {
		t.Fatal("foreign key was not enforced")
	}
	f := selectedReview(t)
	db2, err := open(f.path, "rw")
	if err != nil {
		t.Fatal(err)
	}
	defer db2.Close()
	for _, query := range []string{
		`UPDATE plan_proposals SET payload_hash='other'`,
		`DELETE FROM review_versions`,
		`DELETE FROM review_commands`,
		`INSERT OR REPLACE INTO review_versions SELECT * FROM review_versions LIMIT 1`,
	} {
		if _, err := db2.ExecContext(ctx, query); err == nil {
			t.Fatalf("immutable record changed: %s", query)
		}
	}
	if _, e, err := f.command(ctx, testOwner, f.Confirm); err != nil || e.Dispatch != workflow.StartCompose {
		t.Fatalf("immutable guards broke valid approval: %+v %v", e, err)
	}
	if _, err := db2.ExecContext(ctx, `DELETE FROM plan_approvals`); err == nil {
		t.Fatal("approval could be deleted")
	}
}

func TestSQLiteStaleInputsAndCancellationCannotApprove(t *testing.T) {
	f := selectedReview(t)
	ctx, id := t.Context(), f.Submit.RunID
	f.live.Project.SourceHash = "changed-source"
	if _, e, err := f.command(ctx, testOwner, f.Confirm); !errors.Is(err, workflow.ErrConflict) || e.Dispatch != "" {
		t.Fatalf("stale inputs approved: %+v %v", e, err)
	}
	f.owner(t, "")
	if s := f.load(t); s.Approval != nil || len(s.Commands) != 1 || s.Status != workflow.AwaitingConfirmation {
		t.Fatalf("rejected confirmation changed checkpoint: %+v", s)
	}
	if _, err := UpdateReview(ctx, f.path, id, testOwner, func(s *workflow.ReviewState) (workflow.ReviewEffects, error) { return s.Cancel() }); err != nil {
		t.Fatal(err)
	}
	f.live.Project.SourceHash = f.Transcript.SourceHash
	if _, e, err := f.command(ctx, testOwner, f.Confirm); !errors.Is(err, workflow.ErrConflict) || e.Dispatch != "" {
		t.Fatalf("cancelled run revived: %+v %v", e, err)
	}
	if s := f.load(t); s.Status != workflow.Cancelled || s.Snapshot() == nil || s.Approval != nil {
		t.Fatalf("cancel checkpoint lost: %+v", s)
	}
}

func TestSQLiteRegenerationKeepsHistoryWithoutStaleApproval(t *testing.T) {
	f := selectedReview(t)
	ctx := t.Context()
	f.live.NextAttempt.ID = "new-attempt"
	r, e, err := f.command(ctx, testOwner, f.Regenerate)
	if err != nil || r.Revision != 3 || e.Dispatch != workflow.StartPlanning {
		t.Fatalf("regenerate: %+v %+v %v", r, e, err)
	}
	if s := f.load(t); s.Candidate != nil || len(s.Commands) != 2 || len(s.Attempts) != 2 || s.Instruction != *f.Regenerate.Instruction {
		t.Fatalf("wrong regeneration checkpoint: %+v", s)
	}
	if replay, e, err := f.command(ctx, testOwner, f.Regenerate); err != nil || replay != r || e.Dispatch != "" {
		t.Fatalf("regeneration replay: %+v %+v %v", replay, e, err)
	}
	f.Submit.AttemptID, f.Submit.ProposalID = f.live.NextAttempt.ID, "proposal-2"
	f.Submit.BaseRevision, f.Submit.Plan.BaseRevision = 3, 3
	f.submit(t)
	f.settle(t)
	if _, _, err := f.command(ctx, testOwner, f.Confirm); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("stale confirmation: %v", err)
	}
	f.Confirm.Revision = 4
	if _, e, err := f.command(ctx, testOwner, f.Confirm); err != nil || e.Dispatch != workflow.StartRender {
		t.Fatalf("confirmation: %+v %v", e, err)
	}
	if s := f.load(t); s.Snapshot().Revision != 4 || len(s.Proposals) != 2 || len(s.Commands) != 3 {
		t.Fatalf("missing revision history: %+v", s)
	}
}
