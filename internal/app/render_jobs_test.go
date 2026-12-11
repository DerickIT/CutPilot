//go:build windows

package app

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"example.com/cutpilot/internal/jobs"
	"example.com/cutpilot/internal/media"
)

type exportTestRunner struct {
	fail  bool
	block bool
}

func (r exportTestRunner) Run(ctx context.Context, _ string, args []string) (media.ProcessResult, error) {
	if r.block {
		<-ctx.Done()
		return media.ProcessResult{}, ctx.Err()
	}
	if r.fail {
		return media.ProcessResult{Stderr: []byte("test ffmpeg failure")}, errors.New("test ffmpeg failure")
	}
	if err := os.WriteFile(args[len(args)-1], []byte("mp4"), 0o600); err != nil {
		return media.ProcessResult{}, err
	}
	return media.ProcessResult{}, nil
}

func exportTestService(t *testing.T, runner media.ProcessRunner) *Service {
	t.Helper()
	service := NewService()
	source, err := os.CreateTemp(t.TempDir(), "source-*.mp4")
	if err != nil {
		t.Fatal(err)
	}
	if err := source.Close(); err != nil {
		t.Fatal(err)
	}
	service.mu.Lock()
	asset := service.project.State.Assets["a1"]
	asset.SourcePath = source.Name()
	service.project.State.Assets["a1"] = asset
	service.exportRunner = runner
	service.mu.Unlock()
	return service
}

func waitExportStatus(t *testing.T, service *Service, id string, want jobs.Status) JobSnapshot {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		response := service.GetJob(GetJobRequest{ProjectID: "fixture-project", ID: id})
		if response.OK && response.Data != nil && response.Data.Status == string(want) {
			return *response.Data
		}
		time.Sleep(time.Millisecond)
	}
	response := service.GetJob(GetJobRequest{ProjectID: "fixture-project", ID: id})
	t.Fatalf("job did not reach %s: %#v", want, response)
	return JobSnapshot{}
}

func TestExportProjectCompletesWithStableOutputArtifact(t *testing.T) {
	exportDir := t.TempDir()
	t.Setenv("CUTPILOT_EXPORT_DIR", exportDir)
	service := exportTestService(t, exportTestRunner{})

	created := service.ExportProject(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if !created.OK || created.Data == nil || created.Data.OutputPath == "" {
		t.Fatalf("export response = %#v", created)
	}
	completed := waitExportStatus(t, service, created.Data.Job.ID, jobs.StatusCompleted)
	if completed.Progress != 100 || completed.Artifact == nil {
		t.Fatalf("completed job = %#v", completed)
	}
	if completed.Artifact.Ref != created.Data.OutputPath || completed.Artifact.Metadata["output_path"] != created.Data.OutputPath {
		t.Fatalf("artifact = %#v, output = %q", completed.Artifact, created.Data.OutputPath)
	}
	if _, err := os.Stat(created.Data.OutputPath); err != nil {
		t.Fatalf("output = %v", err)
	}

	duplicate := service.ExportProject(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if !duplicate.OK || duplicate.Data == nil || duplicate.Data.OutputPath != created.Data.OutputPath || duplicate.Data.Job.Status != string(jobs.StatusCompleted) {
		t.Fatalf("duplicate export = %#v", duplicate)
	}
}

func TestExportProjectFailureAndCancellationRemoveOutput(t *testing.T) {
	exportDir := t.TempDir()
	t.Setenv("CUTPILOT_EXPORT_DIR", exportDir)
	service := exportTestService(t, exportTestRunner{fail: true})
	outputPath, err := exportOutputPath("export-r0")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(outputPath, []byte("stale"), 0o600); err != nil {
		t.Fatal(err)
	}
	failed := service.ExportProject(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if !failed.OK || failed.Data == nil {
		t.Fatalf("failed export response = %#v", failed)
	}
	failedJob := waitExportStatus(t, service, failed.Data.Job.ID, jobs.StatusFailed)
	if failedJob.Artifact != nil {
		t.Fatalf("failed artifact = %#v", failedJob.Artifact)
	}
	if _, err := os.Stat(failed.Data.OutputPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("failed output stat = %v", err)
	}

	cancelService := exportTestService(t, exportTestRunner{block: true})
	cancelled := cancelService.ExportProject(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if !cancelled.OK || cancelled.Data == nil {
		t.Fatalf("cancel export response = %#v", cancelled)
	}
	waitExportStatus(t, cancelService, cancelled.Data.Job.ID, jobs.StatusRunning)
	cancelResponse := cancelService.CancelJob(JobRequest{ProjectID: "fixture-project", ID: cancelled.Data.Job.ID})
	if !cancelResponse.OK || cancelResponse.Data == nil || cancelResponse.Data.Status != string(jobs.StatusCancelled) {
		t.Fatalf("cancel response = %#v", cancelResponse)
	}
	waitExportStatus(t, cancelService, cancelled.Data.Job.ID, jobs.StatusCancelled)
	if _, err := os.Stat(cancelled.Data.OutputPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("cancelled output stat = %v", err)
	}
}
func TestRetryExportJobRestartsWorker(t *testing.T) {
	t.Setenv("CUTPILOT_EXPORT_DIR", t.TempDir())
	service := exportTestService(t, exportTestRunner{fail: true})
	created := service.ExportProject(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if !created.OK || created.Data == nil {
		t.Fatalf("export response = %#v", created)
	}
	waitExportStatus(t, service, created.Data.Job.ID, jobs.StatusFailed)
	service.mu.Lock()
	service.exportRunner = exportTestRunner{}
	service.mu.Unlock()
	retried := service.RetryJob(JobRequest{ProjectID: "fixture-project", ID: created.Data.Job.ID, BaseRevision: "0"})
	if !retried.OK || retried.Data == nil || retried.Data.Status != string(jobs.StatusPending) || retried.Data.RetryCount != 1 {
		t.Fatalf("retry response = %#v", retried)
	}
	completed := waitExportStatus(t, service, created.Data.Job.ID, jobs.StatusCompleted)
	if completed.Artifact == nil || completed.Artifact.Ref != created.Data.OutputPath {
		t.Fatalf("retried artifact = %#v", completed.Artifact)
	}
}

func TestExportProjectValidatesBeforeCreatingOutputDirectory(t *testing.T) {
	directory := t.TempDir() + string(os.PathSeparator) + "exports"
	t.Setenv("CUTPILOT_EXPORT_DIR", directory)
	service := NewService()
	response := service.ExportProject(ExportProjectRequest{ProjectID: "other", SourceRevision: "0"})
	if response.OK || response.Error == nil || response.Error.Code != "project_mismatch" {
		t.Fatalf("response = %#v", response)
	}
	if _, err := os.Stat(directory); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("output directory stat = %v", err)
	}
}
