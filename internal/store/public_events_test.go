package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"cutpilot/internal/worker"
	"cutpilot/internal/workflow"
)

func TestPublicAgentEventsReplayAcrossSubmission(t *testing.T) {
	f := newReviewDB(t)
	ctx, id := t.Context(), f.Submit.RunID
	before, cursor, _, _, err := ReviewView(ctx, f.path, id)
	if err != nil {
		t.Fatal(err)
	}
	appendEvent := func(name, raw string) {
		t.Helper()
		e := worker.Event{RunID: id, AttemptID: f.Submit.AttemptID, Name: name, Payload: json.RawMessage(raw)}
		if err := RecordAgentEvent(ctx, f.path, before.ProjectID, testOwner, before.ConnectionID, e); err != nil {
			t.Fatal(err)
		}
	}
	appendEvent("agent.usage", `{"input_tokens":7,"output_tokens":0,"total_tokens":9}`)
	appendEvent("agent.tool.started", `{"tool":"plan.submit","call_id":"synthetic-secret"}`)
	if !reflect.DeepEqual(before, f.load(t)) {
		t.Fatal("observations changed the workflow checkpoint")
	}
	f.submit(t)
	appendEvent("agent.tool.finished", `{"tool":"plan.submit","call_id":"synthetic-secret","ok":true}`)
	appendEvent("agent.usage", `{"input_tokens":5,"output_tokens":3,"total_tokens":8,"cost":0}`)
	f.settle(t)
	state, last, _, _, err := ReviewView(ctx, f.path, id)
	if err != nil || state.Status != workflow.AwaitingConfirmation || state.Revision != 1 {
		t.Fatalf("review after events: %v %v", state, err)
	}
	page, err := ReviewEvents(ctx, f.path, id, cursor)
	want := []struct{ name, payload string }{
		{"agent.usage", `{"input_tokens":7,"output_tokens":0,"total_tokens":9}`},
		{"agent.tool.started", `{"tool":"plan.submit"}`},
		{"plan.proposed", `{"revision":1,"status":"running"}`},
		{"agent.tool.finished", `{"ok":true,"tool":"plan.submit"}`},
		{"agent.usage", `{"cost":0,"input_tokens":5,"output_tokens":3,"total_tokens":8}`},
		{"plan.review_ready", `{"revision":1,"status":"awaiting_confirmation"}`},
	}
	if err != nil || len(page) != len(want) {
		t.Fatalf("replay length: %d %v", len(page), err)
	}
	for i, e := range page {
		if e.Seq <= cursor || e.RunID != id || e.At == "" || e.Stage != "plan" || e.Type != want[i].name || string(e.Payload) != want[i].payload {
			t.Fatalf("unexpected public event %d: %+v %s", i, e, e.Payload)
		}
		cursor = e.Seq
	}
	if cursor != last {
		t.Fatal("last_seq does not match committed history")
	}
}

func TestPublicAgentEventsPageAcrossRuns(t *testing.T) {
	f := newReviewDB(t)
	ctx, id := t.Context(), f.Submit.RunID
	if created, err := BeginAnalysis(ctx, f.path, "other", "", "other-host"); err != nil || !created {
		t.Fatal("second run", err)
	}
	// Fill one page using a single transaction, leaving a gap for the other
	// run. The real agent event must be found by advancing the returned seq,
	// not counting rows or replaying events from another run.
	if err := writeReview(ctx, f.path, func(tx *sql.Tx, now string) error {
		for range EventPageSize - 1 {
			if err := execOne(ctx, tx, `INSERT INTO events(run_id,type,stage,payload,created_at) VALUES(?,'stage.started','plan','{}',?)`, id, now); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	e := worker.Event{RunID: id, AttemptID: f.Submit.AttemptID, Name: "agent.tool.finished", Payload: json.RawMessage(`{"tool":"templates.list","call_id":"private","ok":false}`)}
	if err := RecordAgentEvent(ctx, f.path, f.live.Project.ID, testOwner, f.live.NextAttempt.ConnectionID, e); err != nil {
		t.Fatal(err)
	}
	page, err := ReviewEvents(ctx, f.path, id, 0)
	if err != nil || len(page) != EventPageSize || page[1].Seq != page[0].Seq+3 {
		t.Fatalf("first page: %d %v", len(page), err)
	}
	next, err := ReviewEvents(ctx, f.path, id, page[len(page)-1].Seq)
	if err != nil || len(next) != 1 || next[0].Type != e.Name || string(next[0].Payload) != `{"ok":false,"tool":"templates.list"}` {
		t.Fatalf("second page: %+v %v", next, err)
	}
}

func TestPublicAgentEventRequiresCurrentLeaseAndAttempt(t *testing.T) {
	f := newReviewDB(t)
	ctx, id := t.Context(), f.Submit.RunID
	p, conn := f.live.Project.ID, f.live.NextAttempt.ConnectionID
	e := worker.Event{RunID: id, AttemptID: f.Submit.AttemptID, Name: "agent.tool.finished", Payload: json.RawMessage(`{"tool":"workflow.status","call_id":"call_2","ok":false}`)}
	reject := func(project, owner, connection string, event worker.Event) {
		t.Helper()
		if err := RecordAgentEvent(ctx, f.path, project, owner, connection, event); !errors.Is(err, workflow.ErrConflict) {
			t.Fatalf("expected conflict, got %v", err)
		}
	}
	reject("other", testOwner, conn, e)
	reject(p, "other", conn, e)
	reject(p, testOwner, "other", e)
	bad := e
	bad.RunID = "other"
	reject(p, testOwner, conn, bad)
	bad = e
	bad.AttemptID = "other"
	reject(p, testOwner, conn, bad)
	bad = e
	bad.Name = "stage.completed"
	reject(p, testOwner, conn, bad)
	bad = e
	bad.Payload = json.RawMessage(`{"tool":"plan.submit","call_id":"call_1","ok":true,"args":"private"}`)
	reject(p, testOwner, conn, bad)
	if page, err := ReviewEvents(ctx, f.path, id, 0); err != nil || len(page) != 1 {
		t.Fatalf("rejected events persisted: %d %v", len(page), err)
	}
	f.submit(t)
	f.settle(t)
	reject(p, testOwner, conn, e)
	if _, _, err := f.command(ctx, testOwner, f.Select); err != nil {
		t.Fatal(err)
	}
	f.live.NextAttempt.ID = "new-attempt"
	if _, _, err := f.command(ctx, testOwner, f.Regenerate); err != nil {
		t.Fatal(err)
	}
	reject(p, testOwner, conn, e) // same run, owner and connection; stale attempt
	e.AttemptID = f.live.NextAttempt.ID
	if err := RecordAgentEvent(ctx, f.path, p, testOwner, conn, e); err != nil {
		t.Fatal(err)
	}
	f.owner(t, testOwner)
	if _, err := UpdateReview(ctx, f.path, id, testOwner, reopen); err != nil {
		t.Fatal(err)
	}
	reject(p, testOwner, conn, e)
}
