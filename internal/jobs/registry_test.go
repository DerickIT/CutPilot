package jobs

import (
	"context"
	"errors"
	"sync"
	"testing"
)

func TestCreateDuplicateIsIdempotentAndConflictsOnChangedRequest(t *testing.T) {
	r := NewRegistry()
	first, err := r.Create(CreateRequest{Identity: "render:1", Kind: "render", SourceRevision: 7, Parameters: map[string]string{"preset": "draft"}})
	if err != nil {
		t.Fatal(err)
	}
	duplicate, err := r.Create(CreateRequest{Identity: "render:1", Kind: "render", SourceRevision: 7, Parameters: map[string]string{"preset": "draft"}})
	if err != nil {
		t.Fatal(err)
	}
	if duplicate.ID != first.ID || duplicate.Status != StatusPending {
		t.Fatalf("duplicate create did not return existing job: %#v", duplicate)
	}
	if _, err := r.Create(CreateRequest{Identity: "render:1", Kind: "render", SourceRevision: 8, Parameters: map[string]string{"preset": "draft"}}); err == nil || !hasCode(err, CodeConflict) {
		t.Fatalf("changed duplicate error = %v, want conflict", err)
	}
	if _, err := r.Create(CreateRequest{Identity: "other", ID: first.ID}); err == nil || !hasCode(err, CodeConflict) {
		t.Fatalf("ID collision error = %v, want conflict", err)
	}
}

func TestLifecycleAndStaleArtifact(t *testing.T) {
	r := NewRegistry()
	job, err := r.Create(CreateRequest{Identity: "transcript:1", SourceRevision: 3})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.Complete(job.ID, Artifact{Ref: "out"}); err == nil || !hasCode(err, CodeInvalidTransition) {
		t.Fatalf("complete pending error = %v, want invalid transition", err)
	}
	if _, err := r.Start(job.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Progress(job.ID, 40); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Progress(job.ID, 39); err == nil || !hasCode(err, CodeInvalidProgress) {
		t.Fatalf("decreasing progress error = %v, want invalid progress", err)
	}
	completed, err := r.Complete(job.ID, Artifact{Ref: "out", SourceRevision: 2, Metadata: map[string]string{"format": "json"}})
	if err == nil || !hasCode(err, CodeConflict) {
		t.Fatalf("stale artifact error = %v, want conflict", err)
	}
	completed, err = r.Complete(job.ID, Artifact{Ref: "out", SourceRevision: 3, Metadata: map[string]string{"format": "json"}})
	if err != nil {
		t.Fatal(err)
	}
	if completed.Status != StatusCompleted || completed.Progress != 100 {
		t.Fatalf("unexpected completion: %#v", completed)
	}
	if !completed.ArtifactCurrent(3) {
		t.Fatal("artifact should be current for requested revision 3")
	}
	if completed.ArtifactCurrent(2) {
		t.Fatal("artifact must be stale for requested revision 2")
	}
	if _, err := r.Start(job.ID); err == nil || !hasCode(err, CodeInvalidTransition) {
		t.Fatalf("start completed error = %v, want invalid transition", err)
	}
}

func TestCancellationIsIdempotentAndRetryIncrementsCount(t *testing.T) {
	r := NewRegistry()
	job, err := r.Create(CreateRequest{Identity: "probe:1"})
	if err != nil {
		t.Fatal(err)
	}
	cancelled, err := r.Cancel(job.ID)
	if err != nil {
		t.Fatal(err)
	}
	again, err := r.Cancel(job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if cancelled.Status != StatusCancelled || again.Status != StatusCancelled || again.RetryCount != 0 {
		t.Fatalf("unexpected cancellation snapshots: %#v %#v", cancelled, again)
	}
	retried, err := r.Retry(job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if retried.Status != StatusPending || retried.RetryCount != 1 || retried.Progress != 0 {
		t.Fatalf("unexpected retry snapshot: %#v", retried)
	}
	if _, err := r.Retry(job.ID); err == nil || !hasCode(err, CodeInvalidTransition) {
		t.Fatalf("retry pending error = %v, want invalid transition", err)
	}
}

func TestTypedFailureAndRetry(t *testing.T) {
	r := NewRegistry()
	job, err := r.Create(CreateRequest{Identity: "export:1"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.Start(job.ID); err != nil {
		t.Fatal(err)
	}
	failed, err := r.Fail(job.ID, Error{Code: CodeExecution, Message: "encoder exited", Retryable: true})
	if err != nil {
		t.Fatal(err)
	}
	if failed.Status != StatusFailed || failed.Failure == nil || failed.Failure.Code != CodeExecution || !failed.Failure.Retryable {
		t.Fatalf("unexpected failure snapshot: %#v", failed)
	}
	if _, err := r.Fail(job.ID, Error{Message: "second failure"}); err == nil || !hasCode(err, CodeInvalidTransition) {
		t.Fatalf("fail completed error = %v, want invalid transition", err)
	}
	if _, err := r.Retry(job.ID); err != nil {
		t.Fatal(err)
	}
}

func TestNonRetryableFailureCannotRetry(t *testing.T) {
	r := NewRegistry()
	job, err := r.Create(CreateRequest{Identity: "fatal"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.Start(job.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Fail(job.ID, Error{Code: CodeExecution, Message: "fatal", Retryable: false}); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Retry(job.ID); err == nil || !hasCode(err, CodeInvalidTransition) {
		t.Fatalf("retry non-retryable error = %v", err)
	}
}

func TestRunHonorsCancellationAndCompletes(t *testing.T) {
	r := NewRegistry()
	cancelJob, err := r.Create(CreateRequest{Identity: "cancel-run"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	got, runErr := r.Run(ctx, cancelJob.ID, func(context.Context) error { t.Fatal("cancelled work must not run"); return nil })
	if runErr == nil || !hasCode(runErr, CodeCancelled) || got.Status != StatusCancelled {
		t.Fatalf("cancelled run = job %#v, err %v", got, runErr)
	}

	completeJob, err := r.Create(CreateRequest{Identity: "complete-run", SourceRevision: 9})
	if err != nil {
		t.Fatal(err)
	}
	got, runErr = r.Run(context.Background(), completeJob.ID, func(ctx context.Context) error {
		if err := ctx.Err(); err != nil {
			t.Fatal(err)
		}
		return nil
	})
	if runErr != nil || got.Status != StatusCompleted || !got.ArtifactCurrent(9) {
		t.Fatalf("successful run = job %#v, err %v", got, runErr)
	}
}

func TestRunWithArtifactStoresProvidedArtifact(t *testing.T) {
	r := NewRegistry()
	job, err := r.Create(CreateRequest{Identity: "export-artifact", SourceRevision: 12})
	if err != nil {
		t.Fatal(err)
	}
	artifact := &Artifact{Ref: "C:\\exports\\render.mp4", SourceRevision: 12, Metadata: map[string]string{"output_path": "C:\\exports\\render.mp4"}}
	got, err := r.RunWithArtifact(context.Background(), job.ID, func(context.Context) error { return nil }, artifact)
	if err != nil || got.Status != StatusCompleted || got.Artifact == nil {
		t.Fatalf("run with artifact = %#v, err %v", got, err)
	}
	if got.Artifact.Ref != artifact.Ref || got.Artifact.Metadata["output_path"] != artifact.Ref {
		t.Fatalf("artifact = %#v", got.Artifact)
	}
}

func TestConcurrentRegistryAccess(t *testing.T) {
	r := NewRegistry()
	job, err := r.Create(CreateRequest{Identity: "concurrent"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.Start(job.ID); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = r.Progress(job.ID, 50)
			_, _ = r.Get(job.ID)
			_ = r.List()
		}()
	}
	wg.Wait()
	got, err := r.Progress(job.ID, 100)
	if err != nil {
		t.Fatal(err)
	}
	if got.Progress != 100 {
		t.Fatalf("concurrent progress = %d, want 100", got.Progress)
	}
}

func TestLateWorkerCannotFinishRetriedAttempt(t *testing.T) {
	r := NewRegistry()
	job, err := r.Create(CreateRequest{Identity: "late-worker", SourceRevision: 4})
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{})
	release := make(chan struct{})
	firstDone := make(chan struct{})
	go func() {
		defer close(firstDone)
		_, _ = r.Run(context.Background(), job.ID, func(context.Context) error {
			close(started)
			<-release
			return nil
		})
	}()
	<-started
	if _, err := r.Cancel(job.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Retry(job.ID); err != nil {
		t.Fatal(err)
	}
	second, err := r.Run(context.Background(), job.ID, func(context.Context) error { return nil })
	if err != nil || second.Status != StatusCompleted {
		t.Fatalf("retry run = %#v, err %v", second, err)
	}
	close(release)
	<-firstDone
	current, err := r.Get(job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if current.Status != StatusCompleted || !current.ArtifactCurrent(4) {
		t.Fatalf("late worker changed current attempt: %#v", current)
	}
}

func hasCode(err error, code ErrorCode) bool {
	var typed Error
	return errors.As(err, &typed) && typed.Code == code
}
