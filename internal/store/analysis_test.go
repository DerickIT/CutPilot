package store

import (
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"cutpilot/internal/domain"
	"cutpilot/internal/workflow"
)

func analysisDB(t *testing.T) reviewFixture {
	t.Helper()
	f := newReviewDB(t)
	f.path = filepath.Join(t.TempDir(), "project.db")
	if err := Create(t.Context(), f.path, f.live.Project); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f reviewFixture) analysis(t *testing.T, wantStatus string) int64 {
	t.Helper()
	ctx, id := t.Context(), f.Submit.RunID
	project, status, stage, seq, err := AnalysisView(ctx, f.path, id)
	if err != nil || project != f.live.Project.ID || status != wantStatus || stage != "transcribe" {
		t.Fatalf("analysis: %q %q %q %d %v", project, status, stage, seq, err)
	}
	events, err := ReviewEvents(ctx, f.path, id, 0)
	if err != nil || len(events) == 0 || events[len(events)-1].Seq != seq {
		t.Fatalf("bad event cursor %d: %+v %v", seq, events, err)
	}
	return seq
}

func TestSQLiteAnalysisAndPlanningOneRun(t *testing.T) {
	f := analysisDB(t)
	ctx, id := t.Context(), f.Submit.RunID
	if created, err := BeginAnalysis(ctx, f.path, id, "", testOwner); err != nil || !created {
		t.Fatalf("start: %t %v", created, err)
	}
	f.owner(t, testOwner)
	seq := f.analysis(t, workflow.Running)
	if created, err := BeginAnalysis(ctx, f.path, id, "other", testOwner); created || !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("same ID and different payload: %t %v", created, err)
	}
	if _, err := LoadTranscript(ctx, f.path, id); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("missing transcript: %v", err)
	}
	if err := SaveTranscript(ctx, f.path, id, "not-owner", f.Transcript); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("wrong owner saved transcript: %v", err)
	}
	if got := f.analysis(t, workflow.Running); got != seq {
		t.Fatal("rejected operation appended events")
	}
	if err := SaveTranscript(ctx, f.path, id, testOwner, f.Transcript); err != nil {
		t.Fatal(err)
	}
	f.owner(t, testOwner)
	f.analysis(t, analysisReady)
	if err := SaveTranscript(ctx, f.path, id, testOwner, f.Transcript); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("transcript replaced: %v", err)
	}
	got, err := LoadTranscript(ctx, f.path, id)
	if err != nil || !reflect.DeepEqual(got, f.Transcript) {
		t.Fatalf("transcript round trip: %+v %v", got, err)
	}
	f.live.Transcript = got
	s, err := workflow.NewReview(id, "", f.live)
	if err != nil {
		t.Fatal(err)
	}
	if err := BeginPlanning(ctx, f.path, "other", s); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("foreign planning dispatch: %v", err)
	}
	if err := FailAnalysis(ctx, f.path, id, "other"); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("foreign failure during handoff: %v", err)
	}
	if err := InterruptAnalysis(ctx, f.path, id, "other"); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("foreign interruption during handoff: %v", err)
	}
	f.owner(t, testOwner)
	bad := *s
	bad.Instruction = "not original"
	if err := BeginPlanning(ctx, f.path, testOwner, &bad); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("unexpected instruction accepted: %v", err)
	}
	if err := BeginPlanning(ctx, f.path, testOwner, s); err != nil {
		t.Fatal(err)
	}
	if err := BeginPlanning(ctx, f.path, testOwner, s); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("duplicate planning: %v", err)
	}
	if err := FailAnalysis(ctx, f.path, id, testOwner); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("stale ASR failure took the plan lease: %v", err)
	}
	f.owner(t, testOwner)
	if _, _, _, _, err := AnalysisView(ctx, f.path, id); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("plan still reported as transcribing: %v", err)
	}
	if !reflect.DeepEqual(f.load(t), s) {
		t.Fatal("initial plan state lost on handover")
	}
	events, err := ReviewEvents(ctx, f.path, id, 0)
	if err != nil {
		t.Fatal(err)
	}
	var types []string
	for _, e := range events {
		types = append(types, e.Type+":"+e.Stage)
		if strings.Contains(string(e.Payload), f.Transcript.Segments[0].Text) {
			t.Fatal("transcript leaked to events")
		}
	}
	if !slices.Equal(types, []string{"stage.completed:probe", "stage.started:transcribe", "stage.completed:transcribe", "stage.started:plan"}) {
		t.Fatalf("wrong event history: %v", types)
	}
	f.submit(t)
	f.settle(t)
	if _, _, err := f.command(ctx, testOwner, f.Select); err != nil {
		t.Fatal(err)
	}
	f.live.NextAttempt.ID = "another-attempt"
	if _, _, err := f.command(ctx, testOwner, f.Regenerate); err != nil {
		t.Fatal(err)
	}
	if created, err := BeginAnalysis(ctx, f.path, id, "", "new-owner"); created || err != nil {
		t.Fatalf("start replay after regeneration: %t %v", created, err)
	}
	if created, err := BeginAnalysis(ctx, f.path, id, *f.Regenerate.Instruction, "new-owner"); created || !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("regeneration changed the original start receipt: %t %v", created, err)
	}
}

func TestSQLiteAnalysisConcurrencyCrashAndFailure(t *testing.T) {
	f := analysisDB(t)
	ctx, id := t.Context(), f.Submit.RunID
	type result struct {
		owner   string
		created bool
		err     error
	}
	results := make(chan result, 2)
	start := make(chan struct{})
	for _, owner := range []string{"first", "second"} {
		go func() {
			<-start
			created, err := BeginAnalysis(ctx, f.path, id, "instruction", owner)
			results <- result{owner, created, err}
		}()
	}
	close(start)
	winner := ""
	for range 2 {
		got := <-results
		if got.err != nil || (got.created && winner != "") {
			t.Fatalf("concurrent start: %+v", got)
		}
		if got.created {
			winner = got.owner
		}
	}
	if winner == "" {
		t.Fatal("no ASR lease granted")
	}
	f.owner(t, winner)
	seq := f.analysis(t, workflow.Running)
	if created, err := BeginAnalysis(ctx, f.path, id, "instruction", "restart"); created || err != nil {
		t.Fatalf("ambiguous paid attempt retried: %t %v", created, err)
	}
	if err := FailAnalysis(ctx, f.path, id, "restart"); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("wrong owner released lease: %v", err)
	}
	if f.analysis(t, workflow.Running) != seq {
		t.Fatal("restart changed the run")
	}
	if err := FailAnalysis(ctx, f.path, id, winner); err != nil {
		t.Fatal(err)
	}
	f.owner(t, "")
	f.analysis(t, workflow.Failed)
	if created, err := BeginAnalysis(ctx, f.path, id, "instruction", "restart"); created || err != nil {
		t.Fatalf("failed run re-billed: %t %v", created, err)
	}
	if err := SaveTranscript(ctx, f.path, id, winner, f.Transcript); !errors.Is(err, workflow.ErrConflict) {
		t.Fatalf("late completion revived failed run: %v", err)
	}
}

func TestSQLiteTranscriptBoundHashAndRollback(t *testing.T) {
	f := analysisDB(t)
	ctx, id := t.Context(), f.Submit.RunID
	if created, err := BeginAnalysis(ctx, f.path, id, "", testOwner); err != nil || !created {
		t.Fatalf("begin: %t %v", created, err)
	}
	bad := f.Transcript
	bad.SourceHash = strings.Repeat("1", 64)
	if err := SaveTranscript(ctx, f.path, id, testOwner, bad); err == nil {
		t.Fatal("unrelated source accepted")
	}
	bad = f.Transcript
	bad.Segments = []domain.TranscriptSegment{{StartMS: 0, EndMS: 1, Text: strings.Repeat("x", maxTranscriptBytes)}}
	if err := SaveTranscript(ctx, f.path, id, testOwner, bad); err == nil {
		t.Fatal("oversized transcript accepted")
	}
	db, err := open(f.path, "rw")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(ctx, `CREATE TRIGGER fail_transcript BEFORE INSERT ON events WHEN NEW.type='stage.completed'
		BEGIN SELECT RAISE(ABORT, 'injected failure'); END`); err != nil {
		t.Fatal(err)
	}
	if err := SaveTranscript(ctx, f.path, id, testOwner, f.Transcript); err == nil {
		t.Fatal("failed event committed")
	}
	f.owner(t, testOwner)
	f.analysis(t, workflow.Running)
	if _, err := LoadTranscript(ctx, f.path, id); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("partial transcript persisted: %v", err)
	}
	if _, err := db.ExecContext(ctx, `DROP TRIGGER fail_transcript`); err != nil {
		t.Fatal(err)
	}
	if err := SaveTranscript(ctx, f.path, id, testOwner, f.Transcript); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE projects SET source_hash=?`, strings.Repeat("2", 64)); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadTranscript(ctx, f.path, id); err == nil {
		t.Fatal("stale transcript returned after source changed")
	}
	if _, err := db.ExecContext(ctx, `UPDATE projects SET source_hash=?`, f.Transcript.SourceHash); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE artifacts SET sha256='bad'`); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadTranscript(ctx, f.path, id); err == nil {
		t.Fatal("corrupt transcript returned")
	}
	s, err := workflow.NewReview(id, "", f.live)
	if err != nil {
		t.Fatal(err)
	}
	if err := BeginPlanning(ctx, f.path, testOwner, s); err == nil {
		t.Fatal("corrupt transcript allowed planning")
	}
	f.owner(t, testOwner)
	f.analysis(t, analysisReady)
	if err := FailAnalysis(ctx, f.path, id, testOwner); err != nil {
		t.Fatal(err)
	}
	f.owner(t, "")
	f.analysis(t, workflow.Failed)
}
