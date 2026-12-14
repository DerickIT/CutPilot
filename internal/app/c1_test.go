package app

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"example.com/cutpilot/internal/media"
)

type c1TestRunner struct {
	run func(context.Context, string, []string) (media.ProcessResult, error)
}

func (r c1TestRunner) Run(ctx context.Context, executable string, args []string) (media.ProcessResult, error) {
	return r.run(ctx, executable, args)
}

const c1ValidJSON = `{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1280,"height":720,"time_base":"1/90000","tags":{}},{"index":1,"codec_type":"audio","codec_name":"aac","time_base":"1/48000","tags":{}}],"format":{"duration":"12.5","format_name":"mov,mp4"}}`

func c1TestService(t *testing.T, runner media.ProcessRunner) (*B1Service, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "素材 video.mp4")
	if err := os.WriteFile(path, []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	service, err := NewB1ServiceWithPicker(t.TempDir(), b1TestPicker(path, false, nil))
	if err != nil {
		t.Fatal(err)
	}
	probe, err := media.NewProbeService(media.ProbeConfig{ExecutablePath: "ffprobe-test", Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	service.mediaProbe = probe
	t.Cleanup(func() { _ = service.Close() })
	return service, path
}

func c1RunnerJSON(json string) media.ProcessRunner {
	return c1TestRunner{run: func(_ context.Context, _ string, args []string) (media.ProcessResult, error) {
		for _, arg := range args {
			if arg == "-show_packets" {
				return media.ProcessResult{}, errors.New("packet probing must not be requested")
			}
		}
		return media.ProcessResult{Stdout: []byte(json)}, nil
	}}
}

func waitC1(t *testing.T, service *B1Service, id string, status string) C1ProbeOperation {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		response := service.GetSourceVideoProbe(id)
		if response.OK && response.Data != nil && response.Data.Status == status {
			return *response.Data
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("operation %s did not reach %s", id, status)
	return C1ProbeOperation{}
}

func TestC1CandidateProbeReadOnlyAndDoesNotConsumeCandidate(t *testing.T) {
	service, _ := c1TestService(t, c1RunnerJSON(c1ValidJSON))
	candidate := b1SelectCandidate(t, service)
	start := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "candidate", CandidateToken: candidate.CandidateToken}})
	if !start.OK || start.Data == nil || start.Data.Status != "running" {
		t.Fatalf("start = %#v", start)
	}
	completed := waitC1(t, service, start.Data.OperationID, "completed")
	if completed.Media == nil || completed.Media.DurationUS != "12500000" || completed.Media.Source.DisplayName != candidate.DisplayName || len(completed.Media.VideoStreams) != 1 || len(completed.Media.AudioStreams) != 1 {
		t.Fatalf("media = %#v", completed.Media)
	}
	if _, ok := service.candidates[candidate.CandidateToken]; !ok {
		t.Fatal("probe consumed candidate")
	}
	loaded := service.LoadCurrentProject()
	if !loaded.OK || loaded.Data == nil || loaded.Data.Status != "empty" {
		t.Fatalf("probe mutated B1: %#v", loaded)
	}
}

func TestC1CurrentProbeBindsRevisionAndRejectsStale(t *testing.T) {
	service, path := c1TestService(t, c1RunnerJSON(c1ValidJSON))
	candidate := b1SelectCandidate(t, service)
	created := b1Create(t, service, "稿件", &candidate)
	loaded := service.LoadCurrentProject()
	before := loaded.Data.Project
	start := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "current", ProjectID: before.ProjectID, ExpectedRevision: before.Revision}})
	if !start.OK || start.Data == nil {
		t.Fatalf("start = %#v", start)
	}
	waitC1(t, service, start.Data.OperationID, "completed")
	stale := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "current", ProjectID: created.Project.ProjectID, ExpectedRevision: "2"}})
	if stale.OK || stale.Error == nil || stale.Error.Code != "stale_revision" {
		t.Fatalf("stale = %#v", stale)
	}
	if err := os.WriteFile(path, []byte("identity changed"), 0o600); err != nil {
		t.Fatal(err)
	}
	changed := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "current", ProjectID: before.ProjectID, ExpectedRevision: before.Revision}})
	if changed.OK || changed.Error == nil || changed.Error.Code != "source_video_changed" {
		t.Fatalf("changed = %#v", changed)
	}
	after := service.LoadCurrentProject()
	if after.Data.Project.Revision != before.Revision || after.Data.Project.Manuscript.Text != before.Manuscript.Text {
		t.Fatal("probe changed persisted project")
	}
}

func TestC1StartReturnsRunningSnapshotEvenWhenWorkerFinishesImmediately(t *testing.T) {
	service, _ := c1TestService(t, c1RunnerJSON(c1ValidJSON))
	candidate := b1SelectCandidate(t, service)
	start := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "candidate", CandidateToken: candidate.CandidateToken}})
	if !start.OK || start.Data == nil || start.Data.Status != "running" || start.Data.Media != nil {
		t.Fatalf("start did not capture initial state: %#v", start)
	}
	completed := waitC1(t, service, start.Data.OperationID, "completed")
	if completed.Media == nil {
		t.Fatal("worker did not publish result")
	}
}

func TestC1CancelAndLateResultCannotComplete(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	runner := c1TestRunner{run: func(context.Context, string, []string) (media.ProcessResult, error) {
		close(started)
		<-release
		return media.ProcessResult{Stdout: []byte(c1ValidJSON)}, nil
	}}
	service, _ := c1TestService(t, runner)
	candidate := b1SelectCandidate(t, service)
	start := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "candidate", CandidateToken: candidate.CandidateToken}})
	<-started
	cancelled := service.CancelSourceVideoProbe(start.Data.OperationID)
	if !cancelled.OK || cancelled.Data.Status != "cancelled" {
		t.Fatalf("cancel = %#v", cancelled)
	}
	close(release)
	time.Sleep(10 * time.Millisecond)
	got := service.GetSourceVideoProbe(start.Data.OperationID)
	if !got.OK || got.Data.Status != "cancelled" || got.Data.Media != nil {
		t.Fatalf("late result changed operation: %#v", got)
	}
}

func TestC1ErrorMappingDoesNotExposePathsOrStderr(t *testing.T) {
	path := `C:\秘密\私有视频.mp4`
	service, _ := c1TestService(t, c1TestRunner{run: func(context.Context, string, []string) (media.ProcessResult, error) {
		return media.ProcessResult{Stderr: []byte(path + " secret details")}, errors.New("exit status 1")
	}})
	candidate := b1SelectCandidate(t, service)
	start := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "candidate", CandidateToken: candidate.CandidateToken}})
	failed := waitC1(t, service, start.Data.OperationID, "failed")
	if failed.Error == nil || failed.Error.Code != "probe_failed" || strings.Contains(failed.Error.Message, path) || strings.Contains(failed.Error.Message, "secret details") {
		t.Fatalf("failure leaked details: %#v", failed.Error)
	}
}

func TestC1CloseCancelsAndDiscardsOperations(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	runner := c1TestRunner{run: func(context.Context, string, []string) (media.ProcessResult, error) {
		close(started)
		<-release
		return media.ProcessResult{Stdout: []byte(c1ValidJSON)}, nil
	}}
	service, _ := c1TestService(t, runner)
	candidate := b1SelectCandidate(t, service)
	start := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: C1ProbeSource{Kind: "candidate", CandidateToken: candidate.CandidateToken}})
	<-started
	if err := service.Close(); err != nil {
		t.Fatal(err)
	}
	if response := service.GetSourceVideoProbe(start.Data.OperationID); response.OK || response.Error == nil || response.Error.Code != "service_closing" {
		t.Fatalf("get after close = %#v", response)
	}
	close(release)
}

func TestC1EmptyInvalidUnionAndOperationLookup(t *testing.T) {
	service, _ := c1TestService(t, c1RunnerJSON(c1ValidJSON))
	for _, source := range []C1ProbeSource{{Kind: "current", ProjectID: "missing", ExpectedRevision: "1"}, {Kind: "candidate", CandidateToken: "forged"}, {Kind: "candidate", CandidateToken: "forged", ProjectID: "x"}, {Kind: "path"}} {
		response := service.StartSourceVideoProbe(C1StartSourceVideoProbeRequest{Source: source})
		if response.OK || response.Error == nil {
			t.Fatalf("accepted source %#v: %#v", source, response)
		}
	}
	missing := service.GetSourceVideoProbe("missing")
	if missing.OK || missing.Error == nil || missing.Error.Code != "operation_not_found" {
		t.Fatalf("missing operation = %#v", missing)
	}
}
