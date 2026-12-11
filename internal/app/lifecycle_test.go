//go:build windows

package app

import (
	"testing"

	"example.com/cutpilot/internal/jobs"
)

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
