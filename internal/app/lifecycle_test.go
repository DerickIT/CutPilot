//go:build windows

package app

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/jobs"
	"example.com/cutpilot/internal/media"
	"example.com/cutpilot/internal/store"
)

func TestPersistentServiceLoadsManifestProjectID(t *testing.T) {
	directory := t.TempDir()
	persistent, err := store.Open(directory)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := persistent.Create(context.Background(), "persisted-project", domain.NewState()); err != nil {
		persistent.Close()
		t.Fatal(err)
	}
	if err := persistent.Close(); err != nil {
		t.Fatal(err)
	}
	service, err := NewPersistentService(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer service.ServiceShutdown()
	if service.project.ProjectID != "persisted-project" || service.project.Revision != 0 {
		t.Fatalf("loaded project = %#v", service.project)
	}
}

func TestProjectRecoveryReopensPersistedProjectAndReportsMissingMedia(t *testing.T) {
	directory := t.TempDir()
	videoPath := filepath.Join(t.TempDir(), "source.mp4")
	if err := os.WriteFile(videoPath, []byte("video fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	service, err := NewPersistentService(directory)
	if err != nil {
		t.Fatal(err)
	}
	probe, err := media.NewProbeService(media.ProbeConfig{ExecutablePath: "test-probe", Runner: importProbeRunner{}})
	if err != nil {
		t.Fatal(err)
	}
	service.probe = probe
	imported := service.ImportProject(importProjectRequest{
		ProjectID:      "fixture-project",
		VideoPath:      videoPath,
		TranscriptJSON: []byte(`{"words":[{"id":"w1","text":"恢复","start_us":100000,"end_us":400000}]}`),
	})
	if !imported.OK || imported.Data == nil || imported.Data.Revision != "1" {
		t.Fatalf("import = %#v", imported)
	}
	var expectedAsset domain.Asset
	for _, asset := range service.project.State.Assets {
		expectedAsset = asset
	}
	if expectedAsset.SourcePath == "" || expectedAsset.Digest == "" {
		t.Fatalf("imported asset metadata = %#v", expectedAsset)
	}
	if err := service.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}

	reopened, err := NewPersistentService(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.ServiceShutdown()
	recovery := reopened.ProjectRecovery()
	if !recovery.OK || recovery.Data == nil {
		t.Fatalf("recovery = %#v", recovery)
	}
	if recovery.Data.ProjectID != "fixture-project" || recovery.Data.Revision != "1" || recovery.Data.AssetID != expectedAsset.ID {
		t.Fatalf("recovered identity = %#v", recovery.Data)
	}
	if recovery.Data.Digest != expectedAsset.Digest || recovery.Data.SourcePath != expectedAsset.SourcePath || !recovery.Data.SourceAvailable || recovery.Data.Status != "ready" {
		t.Fatalf("recovered source = %#v", recovery.Data)
	}

	before := reopened.project.State.Clone()
	if err := os.Remove(videoPath); err != nil {
		t.Fatal(err)
	}
	missing := reopened.ProjectRecovery()
	if !missing.OK || missing.Data == nil || missing.Data.ProjectID != "fixture-project" || missing.Data.Revision != "1" || missing.Data.SourceAvailable || missing.Data.Status != "missing_media" {
		t.Fatalf("missing source recovery = %#v", missing)
	}
	if !reflect.DeepEqual(reopened.project.State, before) || reopened.project.Revision != 1 {
		t.Fatal("missing source recovery mutated canonical state")
	}
}
func TestServiceShutdownCancelsPendingJobsAndPreservesProject(t *testing.T) {
	directory := t.TempDir()
	service, err := NewPersistentService(directory)
	if err != nil {
		t.Fatal(err)
	}
	created := service.CreateJob(CreateJobRequest{
		ProjectID: "fixture-project", SourceRevision: "0", Identity: "shutdown-export", Kind: "export",
	})
	if !created.OK || created.Data == nil {
		t.Fatalf("create = %#v", created)
	}
	if err := service.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}
	job, err := service.jobs.Get(created.Data.ID)
	if err != nil || job.Status != jobs.StatusCancelled {
		t.Fatalf("shutdown job = %#v, error %v", job, err)
	}
	response := service.ExportProject(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if response.OK || response.Error == nil || response.Error.Code != "service_closing" {
		t.Fatalf("export after shutdown = %#v", response)
	}
	if err := service.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewPersistentService(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.ServiceShutdown()
	if reopened.project.Revision != 0 || len(reopened.project.State.Assets) != 0 {
		t.Fatalf("reopened state = %#v", reopened.project)
	}
}

func TestServiceShutdownWaitsForRunningExport(t *testing.T) {
	t.Setenv("CUTPILOT_EXPORT_DIR", t.TempDir())
	service := exportTestService(t, exportTestRunner{block: true})
	response := service.ExportProject(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if !response.OK || response.Data == nil {
		t.Fatalf("export = %#v", response)
	}
	waitExportStatus(t, service, response.Data.Job.ID, jobs.StatusRunning)
	if err := service.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}
	job, err := service.jobs.Get(response.Data.Job.ID)
	if err != nil || job.Status != jobs.StatusCancelled {
		t.Fatalf("shutdown export = %#v, error %v", job, err)
	}
}
