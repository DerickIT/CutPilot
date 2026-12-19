package app

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"cutpilot/internal/domain"
	"cutpilot/internal/media"
	"cutpilot/internal/project"
	"cutpilot/internal/store"
	"cutpilot/internal/worker"
	"cutpilot/internal/workflow"
)

func TestRunAgentEventReplayAndNotifyAfterCommit(t *testing.T) {
	ctx, dir := t.Context(), t.TempDir()
	library, err := project.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	p, err := library.Create(ctx, filepath.Join(dir, "original.mp4"), "offline", media.Info{
		SHA256: strings.Repeat("a", 64), DurationMS: 30000, Width: 1920, Height: 1080,
	})
	if err != nil {
		t.Fatal(err)
	}
	db, err := library.DatabasePath(ctx, p.ID)
	if err != nil {
		t.Fatal(err)
	}
	id := "run_" + p.ID[4:] + "_" + strings.Repeat("b", 32)
	a := &execution{id: id, project: p.ID, attempt: "a", connection: "c", db: db}
	s := &RunService{library: library, owner: "host", life: ctx, active: a}
	if created, err := store.BeginAnalysis(ctx, db, id, "", s.owner); err != nil || !created {
		t.Fatal("begin analysis", err)
	}
	before, err := s.GetSnapshot(ctx, id)
	if err != nil || before.Stage != "transcribe" {
		t.Fatal("analysis snapshot", err)
	}
	events, err := s.ListEvents(ctx, id, 0)
	if err != nil || len(events) != 2 || events[1].Seq != before.LastSeq {
		t.Fatal("analysis replay unavailable", err)
	}
	var notices int
	AttachRunNotifier(s, func(run string) {
		notices++
		if run != id || !s.mu.TryLock() {
			t.Fatal("wrong notification or service mutex held")
		}
		s.mu.Unlock()
		page, err := s.ListEvents(ctx, run, before.LastSeq)
		if err != nil || len(page) != 3 || page[2].Type != "agent.usage" || string(page[2].Payload) != `{"cost":0.003,"input_tokens":7,"output_tokens":3,"total_tokens":10}` {
			t.Fatalf("notification before commit or wrong replay: %+v %v", page, err)
		}
	})
	e := worker.Event{RunID: id, AttemptID: a.attempt, Name: "agent.usage", Payload: json.RawMessage(`{"input_tokens":7,"output_tokens":3,"total_tokens":10,"cost":0.003}`)}
	s.event(e) // transcribing, no planning lease
	transcript := domain.Transcript{SchemaVersion: 1, Provider: "offline", Model: "test", SourceHash: p.SourceHash,
		Segments: []domain.TranscriptSegment{{EndMS: 1000, Text: "private transcript"}}}
	if err := store.SaveTranscript(ctx, db, id, s.owner, transcript); err != nil {
		t.Fatal(err)
	}
	state, err := workflow.NewReview(id, "", workflow.ReviewContext{Project: p.Project, Transcript: transcript,
		ResourcesHash: "offline", NextAttempt: a.planningAttempt()})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.BeginPlanning(ctx, db, s.owner, state); err != nil {
		t.Fatal(err)
	}
	other := e
	other.AttemptID = "stale"
	s.event(other)
	other.AttemptID = ""
	s.event(other)
	other = e
	other.RunID = "other"
	s.event(other)
	other = e
	other.Payload = json.RawMessage(`{"input_tokens":7,"output_tokens":3,"total_tokens":10,"text":"private"}`)
	s.event(other)
	s.active = nil
	s.event(e)
	s.active = a
	if notices != 0 {
		t.Fatal("rejected observations triggered notifications")
	}
	s.event(e)
	if notices != 1 {
		t.Fatalf("expected one commit notification, got %d", notices)
	}
	after, err := s.GetSnapshot(ctx, id)
	if err != nil || after.Stage != "plan" || after.Status != workflow.Running || after.Review != nil {
		t.Fatalf("event advanced workflow: %+v %v", after, err)
	}
	if page, err := s.ListEvents(ctx, id, after.LastSeq); err != nil || len(page) != 0 {
		t.Fatal("snapshot cursor replayed an event", err)
	}
}
