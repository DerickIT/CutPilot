//go:build windows

package app

import (
	"context"
	"errors"
	"os"
	"reflect"
	"strings"
	"testing"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
	"example.com/cutpilot/internal/transcript"
)

type importProbeRunner struct{}

func (importProbeRunner) Run(context.Context, string, []string) (media.ProcessResult, error) {
	return media.ProcessResult{Stdout: []byte(`{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","time_base":"1/1000","duration":"12.000"}],"format":{"duration":"12.000","format_name":"mov,mp4"},"packets":[]}`)}, nil
}

type importTranscriber struct {
	data []byte
	err  error
}

func (r importTranscriber) Transcribe(context.Context, string, domain.US) ([]byte, error) {
	return r.data, r.err
}

func TestImportProjectVideoPreservesStateWhenASRFails(t *testing.T) {
	service, videoPath := testImportService(t, false)
	before := service.project.State.Clone()
	service.transcriber = importTranscriber{err: errors.New("runtime failed")}
	response := service.ImportProjectVideo(importProjectVideoRequest{ProjectID: "fixture-project", VideoPath: videoPath})
	if response.OK || response.Error == nil || response.Error.Code != "asr_failed" {
		t.Fatalf("response = %#v", response)
	}
	if !reflect.DeepEqual(before, service.project.State) {
		t.Fatal("ASR failure mutated project state")
	}
}

func TestImportProjectVideoMapsInvalidGeneratedTranscriptWithoutMutation(t *testing.T) {
	service, videoPath := testImportService(t, false)
	before := service.project.State.Clone()
	service.transcriber = importTranscriber{data: []byte(`{"words":[{"text":"超出","start_us":11000000,"end_us":12000001}]}`)}
	response := service.ImportProjectVideo(importProjectVideoRequest{ProjectID: "fixture-project", VideoPath: videoPath})
	if response.OK || response.Error == nil || response.Error.Code != "transcript_invalid" {
		t.Fatalf("response = %#v", response)
	}
	if !reflect.DeepEqual(before, service.project.State) {
		t.Fatal("invalid generated transcript mutated project state")
	}
}

func TestImportProjectVideoCommitsGeneratedTranscript(t *testing.T) {
	service, videoPath := testImportService(t, false)
	service.transcriber = importTranscriber{data: []byte(`{"words":[{"text":"本地生成","start_us":100000,"end_us":400000}]}`)}
	response := service.ImportProjectVideo(importProjectVideoRequest{ProjectID: "fixture-project", VideoPath: videoPath})
	if !response.OK || response.Data == nil || response.Data.WordCount != 1 || response.Data.Revision != "1" {
		t.Fatalf("response = %#v", response)
	}
	if len(service.project.State.Assets) != 1 || len(service.project.State.Clips) != 1 || len(service.project.State.Words) != 1 || service.project.State.Words[0].Text != "本地生成" {
		t.Fatalf("imported state = %#v", service.project.State)
	}
}

type blockingImportTranscriber struct {
	started chan<- struct{}
	release <-chan struct{}
}

func (r blockingImportTranscriber) Transcribe(context.Context, string, domain.US) ([]byte, error) {
	r.started <- struct{}{}
	<-r.release
	return []byte(`{"words":[{"text":"本地生成","start_us":100000,"end_us":400000}]}`), nil
}

func TestImportProjectVideoRejectsEditsMadeDuringASR(t *testing.T) {
	service, videoPath := testImportService(t, true)
	started := make(chan struct{})
	release := make(chan struct{})
	service.transcriber = blockingImportTranscriber{started: started, release: release}
	result := make(chan importProjectEnvelope, 1)
	go func() {
		result <- service.ImportProjectVideo(importProjectVideoRequest{ProjectID: "fixture-project", VideoPath: videoPath})
	}()
	<-started
	edited := service.DispatchTurn(dispatchTurnRequest{Turn: wireTurn{
		ID: "edit-during-asr", ProjectID: "fixture-project", BaseRevision: "0", Actor: "user",
		Ops: []wireOp{{Kind: string(domain.OpAddAsset), Asset: &wireAsset{ID: "preserved", Role: "main", DurationUS: "1000000"}}},
	}})
	if !edited.OK {
		t.Fatalf("edit response = %#v", edited)
	}
	close(release)
	response := <-result
	if response.OK || response.Error == nil || response.Error.Code != "stale_revision" {
		t.Fatalf("stale video import response = %#v", response)
	}
	if service.project.Revision != 1 || service.project.State.Assets["preserved"].ID != "preserved" {
		t.Fatalf("stale video import replaced edit: revision %d state %#v", service.project.Revision, service.project.State)
	}
}

func TestImportProjectDocumentGeneratesWordsAndEffects(t *testing.T) {
	service, videoPath := testImportService(t, false)
	documentPath := t.TempDir() + string(os.PathSeparator) + "文稿.txt"
	if err := os.WriteFile(documentPath, []byte("# 开场\n这是第一段文稿。\n\n这是第二段文稿。"), 0o600); err != nil {
		t.Fatal(err)
	}
	response := service.ImportProjectDocument(importProjectDocumentRequest{ProjectID: "fixture-project", VideoPath: videoPath, DocumentPath: documentPath})
	if !response.OK || response.Data == nil || response.Data.WordCount == 0 {
		t.Fatalf("document import response = %#v", response)
	}
	if len(service.project.State.Words) == 0 || len(service.project.State.Overlays) != 2 {
		t.Fatalf("document import state = %#v", service.project.State)
	}
	if service.project.State.Overlays[0].TemplateID != "builtin/chapter@0.1.0" {
		t.Fatalf("document effects = %#v", service.project.State.Overlays)
	}
}

func testImportService(t *testing.T, persistent bool) (*Service, string) {
	t.Helper()
	videoPath := t.TempDir() + string(os.PathSeparator) + "视频.mp4"
	if err := os.WriteFile(videoPath, []byte("video fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	var service *Service
	var err error
	if persistent {
		service, err = NewPersistentService(t.TempDir())
	} else {
		service = NewService()
	}
	if err != nil {
		t.Fatal(err)
	}
	probe, err := media.NewProbeService(media.ProbeConfig{ExecutablePath: "test-probe", Runner: importProbeRunner{}})
	if err != nil {
		t.Fatal(err)
	}
	service.probe = probe
	t.Cleanup(func() {
		if service.store != nil {
			_ = service.store.Close()
		}
	})
	return service, videoPath
}

func importRequest(videoPath string) importProjectRequest {
	return importProjectRequest{
		ProjectID:      "fixture-project",
		VideoPath:      videoPath,
		TranscriptJSON: []byte(`{"words":[{"id":"w1","text":"第一句","start_us":100000,"end_us":400000},{"id":"w2","text":"第二句","start_us":500000,"end_us":900000}]}`),
	}
}

func TestImportProjectReplacesFixtureWithCleanSingleVideoState(t *testing.T) {
	service, videoPath := testImportService(t, false)
	response := service.ImportProject(importRequest(videoPath))
	if !response.OK || response.Data == nil || response.Data.Revision != "1" {
		t.Fatalf("import response = %#v", response)
	}
	if len(service.project.State.Assets) != 1 || len(service.project.State.Clips) != 1 || len(service.project.State.Words) != 2 || len(service.project.State.Overlays) != 0 {
		t.Fatalf("import state is not clean: %#v", service.project.State)
	}
	for _, asset := range service.project.State.Assets {
		if asset.Role != "main" || asset.SourcePath == "" {
			t.Fatalf("imported asset = %#v", asset)
		}
	}
}
func TestImportProjectFilesReportsMissingTranscriptWithoutMutatingState(t *testing.T) {
	service, videoPath := testImportService(t, false)
	before := service.project.State.Clone()
	response := service.ImportProjectFiles(importProjectFilesRequest{
		ProjectID: "fixture-project", VideoPath: videoPath, TranscriptPath: t.TempDir() + string(os.PathSeparator) + "missing.json",
	})
	if response.OK || response.Error == nil || response.Error.Code != "transcript_unavailable" || response.Error.Path != "transcript_path" {
		t.Fatalf("missing transcript response = %#v", response)
	}
	if service.project.Revision != 0 || !reflect.DeepEqual(service.project.State, before) {
		t.Fatalf("missing transcript mutated project = revision %d state %#v", service.project.Revision, service.project.State)
	}
}

func TestImportProjectFilesRejectsOversizeTranscriptWithoutMutatingState(t *testing.T) {
	service, videoPath := testImportService(t, false)
	before := service.project.State.Clone()
	path := t.TempDir() + string(os.PathSeparator) + "oversize.json"
	if err := os.WriteFile(path, []byte(strings.Repeat("x", transcript.MaxBytes+1)), 0o600); err != nil {
		t.Fatal(err)
	}
	response := service.ImportProjectFiles(importProjectFilesRequest{
		ProjectID: "fixture-project", VideoPath: videoPath, TranscriptPath: path,
	})
	if response.OK || response.Error == nil || response.Error.Code != "transcript_invalid" || response.Error.Path != "transcript_path" {
		t.Fatalf("oversize transcript response = %#v", response)
	}
	if service.project.Revision != 0 || !reflect.DeepEqual(service.project.State, before) {
		t.Fatalf("oversize transcript mutated project = revision %d state %#v", service.project.Revision, service.project.State)
	}
}

func TestImportProjectRejectsStrictTranscriptWithoutMutatingState(t *testing.T) {
	service, videoPath := testImportService(t, false)
	before := service.project.State.Clone()
	request := importRequest(videoPath)
	request.TranscriptJSON = []byte(`{"words":[{"id":"w1","text":"第一句","start_us":100000,"end_us":400000}],"extra":true}`)
	response := service.ImportProject(request)
	if response.OK || response.Error == nil || response.Error.Code != "transcript_invalid" || response.Error.Path != "transcript_json" {
		t.Fatalf("strict transcript response = %#v", response)
	}
	if service.project.Revision != 0 || !reflect.DeepEqual(service.project.State, before) {
		t.Fatalf("invalid transcript mutated project = revision %d state %#v", service.project.Revision, service.project.State)
	}
}

type staleImportProbeRunner struct {
	started chan<- struct{}
	release <-chan struct{}
}

func (r staleImportProbeRunner) Run(context.Context, string, []string) (media.ProcessResult, error) {
	r.started <- struct{}{}
	<-r.release
	return importProbeRunner{}.Run(context.Background(), "", nil)
}

func TestImportProjectRejectsStaleRevisionWithoutReplacingEdits(t *testing.T) {
	service, videoPath := testImportService(t, true)
	started := make(chan struct{})
	release := make(chan struct{})
	probe, err := media.NewProbeService(media.ProbeConfig{ExecutablePath: "test-probe", Runner: staleImportProbeRunner{started: started, release: release}})
	if err != nil {
		t.Fatal(err)
	}
	service.probe = probe
	result := make(chan importProjectEnvelope, 1)
	go func() { result <- service.ImportProject(importRequest(videoPath)) }()
	<-started
	edited := service.DispatchTurn(dispatchTurnRequest{Turn: wireTurn{
		ID: "asset-before-import", ProjectID: "fixture-project", BaseRevision: "0", Actor: "user",
		Ops: []wireOp{{Kind: string(domain.OpAddAsset), Asset: &wireAsset{ID: "preserved", Role: "main", DurationUS: "1000000"}}},
	}})
	if !edited.OK {
		t.Fatalf("edit response = %#v", edited)
	}
	close(release)
	response := <-result
	if response.OK || response.Error == nil || response.Error.Code != "stale_revision" {
		t.Fatalf("stale import response = %#v", response)
	}
	if service.project.Revision != 1 || service.project.State.Assets["preserved"].ID != "preserved" {
		t.Fatalf("stale import replaced edit: revision %d state %#v", service.project.Revision, service.project.State)
	}
}

func TestDispatchTurnSupportsEditAndRippleWireSemantics(t *testing.T) {
	service, videoPath := testImportService(t, false)
	if response := service.ImportProject(importRequest(videoPath)); !response.OK {
		t.Fatalf("import response = %#v", response)
	}

	edit := wireTurn{
		ID: "edit-1", ProjectID: "fixture-project", BaseRevision: "1", Actor: "user",
		Ops: []wireOp{{Kind: string(domain.OpEditWord), WordID: "w1", Text: "修订后"}},
	}
	editResponse := service.DispatchTurn(dispatchTurnRequest{Turn: edit})
	if !editResponse.OK || editResponse.Data == nil || editResponse.Data.Revision != "2" {
		t.Fatalf("edit response = %#v", editResponse)
	}
	if got := service.project.State.Words[0].Text; got != "修订后" {
		t.Fatalf("edited word = %q", got)
	}

	ripple := wireTurn{
		ID: "ripple-1", ProjectID: "fixture-project", BaseRevision: "2", Actor: "user",
		Ops: []wireOp{{Kind: string(domain.OpRippleDeleteSourceRange), Source: wireRange{StartUS: "600000", EndUS: "800000"}}},
	}
	rippleResponse := service.DispatchTurn(dispatchTurnRequest{Turn: ripple})
	if !rippleResponse.OK || rippleResponse.Data == nil || rippleResponse.Data.Revision != "3" {
		t.Fatalf("ripple response = %#v", rippleResponse)
	}
	if len(service.project.State.Clips) != 2 || len(service.project.State.Words) != 1 {
		t.Fatalf("ripple state = %#v", service.project.State)
	}
	if service.project.State.Words[0].ID != "w1" || service.project.State.Words[0].Text != "修订后" {
		t.Fatalf("ripple words = %#v", service.project.State.Words)
	}
	summary := service.ProjectSummary()
	if !summary.OK || summary.Data == nil || summary.Data.DurationUS != "11800000" {
		t.Fatalf("ripple project summary = %#v, want 11800000 timeline microseconds", summary)
	}
}

func TestImportEditRipplePersistAcrossReopen(t *testing.T) {
	projectDir := t.TempDir()
	videoDir := t.TempDir()
	videoPath := videoDir + string(os.PathSeparator) + "source.mp4"
	if err := os.WriteFile(videoPath, []byte("video fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	service, err := NewPersistentService(projectDir)
	if err != nil {
		t.Fatal(err)
	}
	probe, err := media.NewProbeService(media.ProbeConfig{ExecutablePath: "test-probe", Runner: importProbeRunner{}})
	if err != nil {
		t.Fatal(err)
	}
	service.probe = probe
	imported := service.ImportProject(importRequest(videoPath))
	if !imported.OK {
		t.Fatalf("import response = %#v", imported)
	}
	edit := service.DispatchTurn(dispatchTurnRequest{Turn: wireTurn{
		ID: "edit-persist", ProjectID: "fixture-project", BaseRevision: "1", Actor: "user",
		Ops: []wireOp{{Kind: string(domain.OpEditWord), WordID: "w1", Text: "持久化修订"}},
	}})
	if !edit.OK {
		t.Fatalf("edit response = %#v", edit)
	}
	ripple := service.DispatchTurn(dispatchTurnRequest{Turn: wireTurn{
		ID: "ripple-persist", ProjectID: "fixture-project", BaseRevision: "2", Actor: "user",
		Ops: []wireOp{{Kind: string(domain.OpRippleDeleteSourceRange), Range: wireRange{StartUS: "600000", EndUS: "800000"}}},
	}})
	if !ripple.OK {
		t.Fatalf("ripple response = %#v", ripple)
	}
	if err := service.store.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := NewPersistentService(projectDir)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.store.Close()
	if reopened.project.Revision != 3 || len(reopened.project.State.Clips) != 2 || len(reopened.project.State.Words) != 1 || reopened.project.State.Words[0].Text != "持久化修订" {
		t.Fatalf("reopened project = revision %d state %#v", reopened.project.Revision, reopened.project.State)
	}
	if !reflect.DeepEqual(reopened.project.State, service.project.State) {
		t.Fatalf("reopened state differs from committed state: %#v != %#v", reopened.project.State, service.project.State)
	}
}
