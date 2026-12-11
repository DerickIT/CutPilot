// Package jobs provides an in-memory registry for revision-bound operational jobs.
package jobs

import (
	"context"
	"fmt"
	"sort"
	"sync"
)

// Status is the lifecycle state of a job.
type Status string

const (
	StatusPending   Status = "pending"
	StatusRunning   Status = "running"
	StatusCompleted Status = "completed"
	StatusFailed    Status = "failed"
	StatusCancelled Status = "cancelled"
)

// ErrorCode classifies a registry failure.
type ErrorCode string

const (
	CodeInvalidInput      ErrorCode = "invalid_input"
	CodeDuplicate         ErrorCode = "duplicate"
	CodeNotFound          ErrorCode = "not_found"
	CodeConflict          ErrorCode = "conflict"
	CodeInvalidTransition ErrorCode = "invalid_transition"
	CodeInvalidProgress   ErrorCode = "invalid_progress"
	CodeExecution         ErrorCode = "execution_failed"
	CodeCancelled         ErrorCode = "cancelled"
)

// Error is a typed, stable failure returned by registry operations and stored on
// failed jobs. It contains no infrastructure-specific details.
type Error struct {
	Code      ErrorCode
	Message   string
	JobID     string
	Retryable bool
}

func (e Error) Error() string {
	if e.Message == "" {
		return string(e.Code)
	}
	return string(e.Code) + ": " + e.Message
}

func (e Error) clone() *Error { return &e }

// Artifact is an output produced for a particular source revision. The
// registry never interprets Ref or Digest; callers decide how to resolve them.
type Artifact struct {
	Ref            string
	Digest         string
	SourceRevision uint64
	Metadata       map[string]string
}

func (a *Artifact) clone() *Artifact {
	if a == nil {
		return nil
	}
	copy := *a
	if a.Metadata != nil {
		copy.Metadata = make(map[string]string, len(a.Metadata))
		for k, v := range a.Metadata {
			copy.Metadata[k] = v
		}
	}
	return &copy
}

// CreateRequest identifies one logical operation. Identity is the preferred
// idempotency key; Key and ID are accepted as aliases for transport adapters.
// ID, when present, is the externally visible job ID. A missing ID uses the
// logical identity as the job ID.
type CreateRequest struct {
	Identity       string
	Key            string
	ID             string
	Kind           string
	Type           string
	SourceRevision uint64
	Parameters     map[string]string
}

// Job is an immutable snapshot returned by Registry methods. Artifact and
// Failure are copied on every read, so callers cannot mutate registry state.
type Job struct {
	ID             string
	Identity       string
	Kind           string
	Type           string
	SourceRevision uint64
	Status         Status
	Progress       int
	RetryCount     uint
	Artifact       *Artifact
	Failure        *Error
	Parameters     map[string]string
}

// ArtifactCurrent reports whether this completed artifact can be used for the
// requested source revision. A prior revision's successful artifact is stale
// as soon as the caller requests a different revision.
func (j Job) ArtifactCurrent(requestedRevision uint64) bool {
	return j.Status == StatusCompleted && j.Artifact != nil &&
		j.Artifact.SourceRevision == requestedRevision
}

// IsArtifactCurrent is the same check as Job.ArtifactCurrent, exposed on the
// registry for callers that do not already hold a job snapshot.
func (r *Registry) IsArtifactCurrent(id string, requestedRevision uint64) (bool, error) {
	job, err := r.Get(id)
	if err != nil {
		return false, err
	}
	return job.ArtifactCurrent(requestedRevision), nil
}

// Registry stores operational jobs in memory. It is safe for concurrent use.
type Registry struct {
	mu         sync.RWMutex
	jobs       map[string]jobRecord
	activeRuns map[string]runRegistration
	nextToken  uint64
}

type jobRecord struct {
	job Job
}

type runRegistration struct {
	token  uint64
	cancel context.CancelFunc
}

// NewRegistry returns an empty job registry.
func NewRegistry() *Registry {
	return &Registry{jobs: make(map[string]jobRecord), activeRuns: make(map[string]runRegistration)}
}

// Create adds a pending job. Creating the same logical identity with the same
// request is idempotent and returns its existing snapshot. Reusing an identity
// with a different source revision or operation parameters is a conflict.
func (r *Registry) Create(req CreateRequest) (Job, error) {
	job, _, err := r.CreateOrGet(req)
	return job, err
}

// CreateOrGet returns whether the pending job was newly inserted. Callers that
// own execution should start a worker only when created is true.
func (r *Registry) CreateOrGet(req CreateRequest) (Job, bool, error) {
	identity := req.Identity
	if identity == "" {
		identity = req.Key
	}
	if identity == "" {
		identity = req.ID
	}
	if identity == "" {
		return Job{}, false, Error{Code: CodeInvalidInput, Message: "identity is required"}
	}
	id := req.ID
	if id == "" {
		id = identity
	}
	kind := req.Kind
	if kind == "" {
		kind = req.Type
	}
	params := cloneStrings(req.Parameters)

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.jobs == nil {
		r.jobs = make(map[string]jobRecord)
	}
	if r.activeRuns == nil {
		r.activeRuns = make(map[string]runRegistration)
	}
	if existing, ok := r.jobs[identity]; ok {
		if sameCreate(existing.job, id, kind, req.SourceRevision, params) {
			return cloneJob(existing.job), false, nil
		}
		return Job{}, false, Error{Code: CodeConflict, Message: "logical identity already exists", JobID: existing.job.ID}
	}
	for identityKey, existing := range r.jobs {
		if existing.job.ID == id || existing.job.ID == identity {
			return Job{}, false, Error{Code: CodeConflict, Message: "job ID already exists", JobID: existing.job.ID}
		}
		if identityKey == id {
			return Job{}, false, Error{Code: CodeConflict, Message: "job ID conflicts with a logical identity", JobID: existing.job.ID}
		}
	}
	job := Job{
		ID:             id,
		Identity:       identity,
		Kind:           kind,
		Type:           kind,
		SourceRevision: req.SourceRevision,
		Status:         StatusPending,
		Parameters:     params,
	}
	r.jobs[identity] = jobRecord{job: job}
	return cloneJob(job), true, nil
}

func sameCreate(job Job, id, kind string, revision uint64, params map[string]string) bool {
	return job.ID == id && job.Kind == kind && job.SourceRevision == revision && equalStrings(job.Parameters, params)
}

// Start moves a pending job into execution.
func (r *Registry) Start(id string) (Job, error) {
	return r.update(id, func(job *Job) error {
		if job.Status != StatusPending {
			return transitionError(job, "start")
		}
		job.Status = StatusRunning
		return nil
	})
}

// Progress records bounded, monotonic percentage progress for a running job.
func (r *Registry) Progress(id string, progress int) (Job, error) {
	return r.update(id, func(job *Job) error {
		if progress < 0 || progress > 100 {
			return Error{Code: CodeInvalidProgress, Message: "progress must be between 0 and 100", JobID: job.ID}
		}
		if job.Status != StatusRunning {
			return transitionError(job, "progress")
		}
		if progress < job.Progress {
			return Error{Code: CodeInvalidProgress, Message: "progress must be monotonic", JobID: job.ID}
		}
		job.Progress = progress
		return nil
	})
}

// Cancel requests cancellation. Calling Cancel on an already cancelled job is
// idempotent and returns the same snapshot.
func (r *Registry) Cancel(id string) (Job, error) {
	return r.update(id, func(job *Job) error {
		if job.Status == StatusCancelled {
			return nil
		}
		if job.Status != StatusPending && job.Status != StatusRunning {
			return transitionError(job, "cancel")
		}
		job.Status = StatusCancelled
		return nil
	})
}

// Complete stores an artifact and marks a running job complete. Artifacts must
// carry the exact source revision captured when the job was created.
func (r *Registry) Complete(id string, artifact Artifact) (Job, error) {
	return r.update(id, func(job *Job) error {
		if job.Status != StatusRunning {
			return transitionError(job, "complete")
		}
		if artifact.Ref == "" && artifact.Digest == "" {
			return Error{Code: CodeInvalidInput, Message: "artifact ref or digest is required", JobID: job.ID}
		}
		if artifact.SourceRevision != job.SourceRevision {
			return Error{Code: CodeConflict, Message: "artifact source revision does not match job revision", JobID: job.ID}
		}
		job.Artifact = artifact.clone()
		job.Progress = 100
		job.Status = StatusCompleted
		return nil
	})
}

// Fail marks a running job failed with a typed failure.
func (r *Registry) Fail(id string, failure Error) (Job, error) {
	return r.update(id, func(job *Job) error {
		if job.Status != StatusRunning {
			return transitionError(job, "fail")
		}
		if failure.Code == "" {
			failure.Code = CodeExecution
		}
		failure.JobID = job.ID
		job.Failure = failure.clone()
		job.Status = StatusFailed
		return nil
	})
}

// Retry resets a failed or cancelled job to pending and increments RetryCount.
func (r *Registry) Retry(id string) (Job, error) {
	return r.update(id, func(job *Job) error {
		if job.Status != StatusFailed && job.Status != StatusCancelled {
			return transitionError(job, "retry")
		}
		if job.Status == StatusFailed && job.Failure != nil && !job.Failure.Retryable {
			return Error{Code: CodeInvalidTransition, Message: "job failure is not retryable", JobID: job.ID}
		}
		job.Status = StatusPending
		job.Progress = 0
		job.Artifact = nil
		job.Failure = nil
		job.RetryCount++
		return nil
	})
}

// Get returns a snapshot of one job.
func (r *Registry) Get(id string) (Job, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	for _, record := range r.jobs {
		if record.job.ID == id || record.job.Identity == id {
			return cloneJob(record.job), nil
		}
	}
	return Job{}, Error{Code: CodeNotFound, Message: "job not found", JobID: id}
}

// List returns all jobs in deterministic ID order.
func (r *Registry) List() []Job {
	r.mu.RLock()
	jobs := make([]Job, 0, len(r.jobs))
	for _, record := range r.jobs {
		jobs = append(jobs, cloneJob(record.job))
	}
	r.mu.RUnlock()
	sort.Slice(jobs, func(i, j int) bool { return jobs[i].ID < jobs[j].ID })
	return jobs
}

func (r *Registry) update(id string, fn func(*Job) error) (Job, error) {
	r.mu.Lock()
	identity, ok := r.identityFor(id)
	if !ok {
		r.mu.Unlock()
		return Job{}, Error{Code: CodeNotFound, Message: "job not found", JobID: id}
	}
	before := r.jobs[identity].job
	job := before
	if err := fn(&job); err != nil {
		r.mu.Unlock()
		return cloneJob(before), err
	}
	r.jobs[identity] = jobRecord{job: job}
	var cancel context.CancelFunc
	if before.Status == StatusRunning && job.Status != StatusRunning {
		if active, exists := r.activeRuns[job.ID]; exists {
			cancel = active.cancel
			delete(r.activeRuns, job.ID)
		}
	}
	r.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	return cloneJob(job), nil
}

func (r *Registry) identityFor(id string) (string, bool) {
	if record, ok := r.jobs[id]; ok && record.job.Identity == id {
		return id, true
	}
	for identity, record := range r.jobs {
		if record.job.ID == id {
			return identity, true
		}
	}
	return "", false
}

func transitionError(job *Job, action string) error {
	return Error{Code: CodeInvalidTransition, Message: fmt.Sprintf("cannot %s job in %s state", action, job.Status), JobID: job.ID}
}

// Run executes work under an owned attempt and stores a default artifact when it succeeds.
// Cancellation and retry can race with a worker that returns late; the attempt token
// prevents that worker from completing or failing a newer attempt for the same job.
func (r *Registry) Run(ctx context.Context, id string, work func(context.Context) error) (Job, error) {
	return r.run(ctx, id, work, nil)
}

// RunWithArtifact executes work under an owned attempt and stores artifact on success.
// Cancellation and retry can race with a worker that returns late; the attempt token
// prevents that worker from completing or failing a newer attempt for the same job.
func (r *Registry) RunWithArtifact(ctx context.Context, id string, work func(context.Context) error, artifact *Artifact) (Job, error) {
	return r.run(ctx, id, work, artifact)
}

func (r *Registry) run(ctx context.Context, id string, work func(context.Context) error, artifact *Artifact) (Job, error) {
	if work == nil || ctx == nil {
		return Job{}, Error{Code: CodeInvalidInput, Message: "context and work are required", JobID: id}
	}
	runCtx, cancel := context.WithCancel(ctx)
	r.mu.Lock()
	identity, ok := r.identityFor(id)
	if !ok {
		r.mu.Unlock()
		cancel()
		return Job{}, Error{Code: CodeNotFound, Message: "job not found", JobID: id}
	}
	job := r.jobs[identity].job
	if job.Status != StatusPending {
		r.mu.Unlock()
		cancel()
		return cloneJob(job), transitionError(&job, "start")
	}
	job.Status = StatusRunning
	r.jobs[identity] = jobRecord{job: job}
	r.nextToken++
	token := r.nextToken
	if r.activeRuns == nil {
		r.activeRuns = make(map[string]runRegistration)
	}
	r.activeRuns[job.ID] = runRegistration{token: token, cancel: cancel}
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		if active, exists := r.activeRuns[job.ID]; exists && active.token == token {
			delete(r.activeRuns, job.ID)
		}
		r.mu.Unlock()
		cancel()
	}()

	if err := runCtx.Err(); err != nil {
		return r.cancelRun(job.ID, token, err.Error())
	}
	if err := work(runCtx); err != nil {
		if runCtx.Err() != nil {
			return r.cancelRun(job.ID, token, runCtx.Err().Error())
		}
		return r.finishRun(job.ID, token, func(current *Job) error {
			current.Failure = (&Error{Code: CodeExecution, Message: err.Error(), JobID: current.ID, Retryable: true}).clone()
			current.Status = StatusFailed
			return nil
		}, Error{Code: CodeExecution, Message: err.Error(), JobID: job.ID, Retryable: true})
	}
	if err := runCtx.Err(); err != nil {
		return r.cancelRun(job.ID, token, err.Error())
	}
	return r.finishRun(job.ID, token, func(current *Job) error {
		result := Artifact{Ref: current.ID, SourceRevision: current.SourceRevision}
		if artifact != nil {
			result = *artifact
		}
		if result.Ref == "" && result.Digest == "" {
			result.Ref = current.ID
		}
		if result.SourceRevision != current.SourceRevision {
			return Error{Code: CodeConflict, Message: "artifact source revision does not match job revision", JobID: current.ID}
		}
		current.Artifact = result.clone()
		current.Progress = 100
		current.Status = StatusCompleted
		return nil
	}, nil)
}

func (r *Registry) finishRun(id string, token uint64, finish func(*Job) error, resultErr error) (Job, error) {
	r.mu.Lock()
	identity, ok := r.identityFor(id)
	if !ok {
		r.mu.Unlock()
		return Job{}, Error{Code: CodeNotFound, Message: "job not found", JobID: id}
	}
	before := r.jobs[identity].job
	active, owns := r.activeRuns[before.ID]
	if !owns || active.token != token || before.Status != StatusRunning {
		r.mu.Unlock()
		return cloneJob(before), Error{Code: CodeCancelled, Message: "job attempt is no longer active", JobID: before.ID}
	}
	job := before
	if err := finish(&job); err != nil {
		r.mu.Unlock()
		return cloneJob(before), err
	}
	r.jobs[identity] = jobRecord{job: job}
	delete(r.activeRuns, before.ID)
	r.mu.Unlock()
	return cloneJob(job), resultErr
}

func (r *Registry) cancelRun(id string, token uint64, message string) (Job, error) {
	r.mu.Lock()
	identity, ok := r.identityFor(id)
	if !ok {
		r.mu.Unlock()
		return Job{}, Error{Code: CodeNotFound, Message: "job not found", JobID: id}
	}
	before := r.jobs[identity].job
	active, owns := r.activeRuns[before.ID]
	if !owns || active.token != token || before.Status != StatusRunning {
		r.mu.Unlock()
		return cloneJob(before), Error{Code: CodeCancelled, Message: message, JobID: before.ID}
	}
	job := before
	job.Status = StatusCancelled
	r.jobs[identity] = jobRecord{job: job}
	delete(r.activeRuns, before.ID)
	r.mu.Unlock()
	active.cancel()
	return cloneJob(job), Error{Code: CodeCancelled, Message: message, JobID: job.ID}
}

func cloneJob(job Job) Job {
	copy := job
	copy.Artifact = job.Artifact.clone()
	if job.Failure != nil {
		failure := *job.Failure
		copy.Failure = &failure
	}
	copy.Parameters = cloneStrings(job.Parameters)
	return copy
}

func cloneStrings(values map[string]string) map[string]string {
	if values == nil {
		return nil
	}
	copy := make(map[string]string, len(values))
	for k, v := range values {
		copy[k] = v
	}
	return copy
}

func equalStrings(a, b map[string]string) bool {
	if len(a) != len(b) {
		return false
	}
	for k, av := range a {
		if bv, ok := b[k]; !ok || av != bv {
			return false
		}
	}
	return true
}
