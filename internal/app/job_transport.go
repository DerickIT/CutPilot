//go:build windows

package app

import (
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"

	"example.com/cutpilot/internal/jobs"
)

const (
	maxJobParameters  = 32
	maxParameterKey   = 64
	maxParameterValue = 1024
)

var allowedJobKinds = map[string]struct{}{
	"import": {}, "export": {}, "preview": {}, "transcription": {}, "analysis": {},
}

// CreateJobRequest starts an operation bound to the current project revision.
type CreateJobRequest struct {
	ProjectID      string            `json:"project_id"`
	BaseRevision   string            `json:"base_revision,omitempty"`
	SourceRevision string            `json:"source_revision"`
	Identity       string            `json:"identity"`
	ID             string            `json:"id,omitempty"`
	Kind           string            `json:"kind"`
	Parameters     map[string]string `json:"parameters,omitempty"`
}

type GetJobRequest struct {
	ProjectID string `json:"project_id"`
	ID        string `json:"id"`
}

type JobRequest struct {
	ProjectID    string `json:"project_id"`
	ID           string `json:"id"`
	BaseRevision string `json:"base_revision,omitempty"`
}

type ArtifactCurrentRequest struct {
	ProjectID      string `json:"project_id"`
	ID             string `json:"id"`
	SourceRevision string `json:"source_revision"`
}

type JobSnapshot struct {
	ProjectID      string      `json:"project_id"`
	ID             string      `json:"id"`
	Identity       string      `json:"identity"`
	Kind           string      `json:"kind"`
	SourceRevision string      `json:"source_revision"`
	Status         string      `json:"status"`
	Progress       int         `json:"progress"`
	RetryCount     uint        `json:"retry_count"`
	Artifact       *Artifact   `json:"artifact,omitempty"`
	Failure        *JobFailure `json:"failure,omitempty"`
}

type Artifact struct {
	Ref            string            `json:"ref,omitempty"`
	Digest         string            `json:"digest,omitempty"`
	SourceRevision string            `json:"source_revision"`
	Metadata       map[string]string `json:"metadata,omitempty"`
}

type JobFailure struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

type ArtifactCurrent struct {
	Current bool `json:"current"`
}

type ListJobsRequest struct {
	ProjectID string `json:"project_id"`
}

func (s *Service) CreateJob(request CreateJobRequest) Response[JobSnapshot] {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkProject(request.ProjectID); err != nil {
		return Failure[JobSnapshot](transportError(err, "project_id"))
	}
	if err := validateKind(request.Kind); err != nil {
		return Failure[JobSnapshot](transportError(err, "kind"))
	}
	if err := validateParameters(request.Parameters); err != nil {
		return Failure[JobSnapshot](transportError(err, "parameters"))
	}
	source, err := requestRevision(request.SourceRevision, request.BaseRevision)
	if err != nil {
		return Failure[JobSnapshot](transportError(err, "source_revision"))
	}
	if request.BaseRevision != "" {
		base, parseErr := parseRevision(request.BaseRevision, "base_revision")
		if parseErr != nil {
			return Failure[JobSnapshot](transportError(parseErr, "base_revision"))
		}
		if base != s.project.Revision {
			return Failure[JobSnapshot](Error{Code: "stale_revision", Path: "base_revision", Message: "base revision does not match current revision"})
		}
	}
	if source != s.project.Revision {
		return Failure[JobSnapshot](Error{Code: "stale_revision", Path: "source_revision", Message: "source revision does not match current revision"})
	}
	job, err := s.jobs.Create(jobs.CreateRequest{Identity: request.Identity, ID: request.ID, Kind: request.Kind, SourceRevision: source, Parameters: request.Parameters})
	if err != nil {
		return Failure[JobSnapshot](jobError(err))
	}
	return Success(toJobSnapshot(s.project.ProjectID, job))
}

func (s *Service) GetJob(request GetJobRequest) Response[JobSnapshot] {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkProject(request.ProjectID); err != nil {
		return Failure[JobSnapshot](transportError(err, "project_id"))
	}
	if request.ID == "" {
		return Failure[JobSnapshot](Error{Code: "invalid_input", Path: "id", Message: "id is required"})
	}
	job, err := s.jobs.Get(request.ID)
	if err != nil {
		return Failure[JobSnapshot](jobError(err))
	}
	return Success(toJobSnapshot(s.project.ProjectID, job))
}

func (s *Service) CancelJob(request JobRequest) Response[JobSnapshot] {
	return s.transitionJob(request, false)
}

func (s *Service) RetryJob(request JobRequest) Response[JobSnapshot] {
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		return Failure[JobSnapshot](Error{Code: "service_closing", Message: "application is shutting down"})
	}
	if err := s.checkProject(request.ProjectID); err != nil {
		s.mu.Unlock()
		return Failure[JobSnapshot](transportError(err, "project_id"))
	}
	if request.ID == "" {
		s.mu.Unlock()
		return Failure[JobSnapshot](Error{Code: "invalid_input", Path: "id", Message: "id is required"})
	}
	if request.BaseRevision != "" {
		revision, err := parseRevision(request.BaseRevision, "base_revision")
		if err != nil {
			s.mu.Unlock()
			return Failure[JobSnapshot](transportError(err, "base_revision"))
		}
		if revision != s.project.Revision {
			s.mu.Unlock()
			return Failure[JobSnapshot](Error{Code: "stale_revision", Path: "base_revision", Message: "base revision does not match current revision"})
		}
	}
	existing, err := s.jobs.Get(request.ID)
	if err != nil {
		s.mu.Unlock()
		return Failure[JobSnapshot](jobError(err))
	}
	if existing.Kind != "export" {
		s.mu.Unlock()
		return s.transitionJob(request, true)
	}
	if existing.SourceRevision != s.project.Revision {
		s.mu.Unlock()
		return Failure[JobSnapshot](Error{Code: "stale_revision", Path: "source_revision", Message: "export source revision is no longer current"})
	}
	outputPath, err := exportOutputPath(existing.ID)
	if err != nil {
		s.mu.Unlock()
		return Failure[JobSnapshot](Error{Code: "output_unavailable", Path: "output_path", Message: "export output directory is unavailable"})
	}
	job, err := s.jobs.Retry(request.ID)
	if err != nil {
		s.mu.Unlock()
		return Failure[JobSnapshot](jobError(err))
	}
	state := s.project.State.Clone()
	revision := job.SourceRevision
	response := Success(toJobSnapshot(s.project.ProjectID, job))
	s.exportWG.Add(1)
	s.mu.Unlock()
	go s.runExport(job.ID, state, revision, job.RetryCount, outputPath)
	return response
}

func (s *Service) transitionJob(request JobRequest, retry bool) Response[JobSnapshot] {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkProject(request.ProjectID); err != nil {
		return Failure[JobSnapshot](transportError(err, "project_id"))
	}
	if request.ID == "" {
		return Failure[JobSnapshot](Error{Code: "invalid_input", Path: "id", Message: "id is required"})
	}
	if retry && request.BaseRevision != "" {
		revision, err := parseRevision(request.BaseRevision, "base_revision")
		if err != nil {
			return Failure[JobSnapshot](transportError(err, "base_revision"))
		}
		if revision != s.project.Revision {
			return Failure[JobSnapshot](Error{Code: "stale_revision", Path: "base_revision", Message: "base revision does not match current revision"})
		}
	}
	var (
		job jobs.Job
		err error
	)
	if retry {
		job, err = s.jobs.Retry(request.ID)
	} else {
		job, err = s.jobs.Cancel(request.ID)
	}
	if err != nil {
		return Failure[JobSnapshot](jobError(err))
	}
	return Success(toJobSnapshot(s.project.ProjectID, job))
}

func (s *Service) ArtifactCurrent(request ArtifactCurrentRequest) Response[ArtifactCurrent] {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkProject(request.ProjectID); err != nil {
		return Failure[ArtifactCurrent](transportError(err, "project_id"))
	}
	if request.ID == "" {
		return Failure[ArtifactCurrent](Error{Code: "invalid_input", Path: "id", Message: "id is required"})
	}
	revision, err := parseRevision(request.SourceRevision, "source_revision")
	if err != nil {
		return Failure[ArtifactCurrent](transportError(err, "source_revision"))
	}
	if revision != s.project.Revision {
		return Success(ArtifactCurrent{Current: false})
	}
	current, err := s.jobs.IsArtifactCurrent(request.ID, revision)
	if err != nil {
		return Failure[ArtifactCurrent](jobError(err))
	}
	return Success(ArtifactCurrent{Current: current})
}

func (s *Service) ListJobs(request ListJobsRequest) Response[[]JobSnapshot] {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.checkProject(request.ProjectID); err != nil {
		return Failure[[]JobSnapshot](transportError(err, "project_id"))
	}
	jobsList := s.jobs.List()
	result := make([]JobSnapshot, 0, len(jobsList))
	for _, job := range jobsList {
		result = append(result, toJobSnapshot(s.project.ProjectID, job))
	}
	return Success(result)
}

func (s *Service) checkProject(projectID string) error {
	if projectID == "" {
		return errors.New("project id is required")
	}
	if projectID != s.project.ProjectID {
		return projectMismatchError{}
	}
	return nil
}

type projectMismatchError struct{}

func (projectMismatchError) Error() string { return "project does not match service project" }

func requestRevision(source, base string) (uint64, error) {
	value := source
	if value == "" {
		value = base
	}
	if value == "" {
		return 0, errors.New("source revision is required")
	}
	return parseRevision(value, "source_revision")
}

func parseRevision(value, field string) (uint64, error) {
	if value == "" {
		return 0, fmt.Errorf("%s is required", field)
	}
	if strings.HasPrefix(value, "+") || strings.HasPrefix(value, "-") {
		return 0, fmt.Errorf("%s must be a decimal uint64", field)
	}
	parsed, err := strconv.ParseUint(value, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("%s must be a decimal uint64", field)
	}
	return parsed, nil
}

func validateKind(kind string) error {
	if kind == "" {
		return invalidKindError("kind is required")
	}
	if _, ok := allowedJobKinds[kind]; !ok {
		return invalidKindError(fmt.Sprintf("unsupported job kind %q", kind))
	}
	return nil
}

type invalidKindError string

func (e invalidKindError) Error() string { return string(e) }

func validateParameters(parameters map[string]string) error {
	if len(parameters) > maxJobParameters {
		return errors.New("too many parameters")
	}
	for key, value := range parameters {
		if key == "" || utf8.RuneCountInString(key) > maxParameterKey {
			return errors.New("parameter key is empty or too long")
		}
		if utf8.RuneCountInString(value) > maxParameterValue {
			return errors.New("parameter value is too long")
		}
		lower := strings.ToLower(key)
		if sensitiveParameterKey(lower) {
			return fmt.Errorf("parameter %q is not permitted", key)
		}
		if filepath.IsAbs(value) || strings.HasPrefix(value, `\\`) || strings.Contains(value, `:\`) || strings.Contains(value, `:/`) {
			return fmt.Errorf("absolute path-like parameter %q is not permitted", key)
		}
	}
	return nil
}

func sensitiveParameterKey(key string) bool {
	for _, word := range []string{"metadata", "secret", "token", "password", "credential", "authorization"} {
		if strings.Contains(key, word) {
			return true
		}
	}
	return false
}

func toJobSnapshot(projectID string, job jobs.Job) JobSnapshot {
	snapshot := JobSnapshot{ProjectID: projectID, ID: job.ID, Identity: job.Identity, Kind: job.Kind, SourceRevision: strconv.FormatUint(job.SourceRevision, 10), Status: string(job.Status), Progress: job.Progress, RetryCount: job.RetryCount}
	if job.Artifact != nil {
		snapshot.Artifact = &Artifact{Ref: job.Artifact.Ref, Digest: job.Artifact.Digest, SourceRevision: strconv.FormatUint(job.Artifact.SourceRevision, 10), Metadata: cloneMetadata(job.Artifact.Metadata)}
	}
	if job.Failure != nil {
		snapshot.Failure = &JobFailure{Code: string(job.Failure.Code), Message: job.Failure.Message, Retryable: job.Failure.Retryable}
	}
	return snapshot
}

func cloneMetadata(metadata map[string]string) map[string]string {
	if metadata == nil {
		return nil
	}
	result := make(map[string]string, len(metadata))
	for key, value := range metadata {
		result[key] = value
	}
	return result
}

func transportError(err error, path string) Error {
	if _, ok := err.(projectMismatchError); ok {
		return Error{Code: "project_mismatch", Path: path, Message: err.Error()}
	}
	if _, ok := err.(invalidKindError); ok {
		return Error{Code: "invalid_job_kind", Path: path, Message: err.Error()}
	}
	return Error{Code: "invalid_input", Path: path, Message: err.Error()}
}

func jobError(err error) Error {
	var typed jobs.Error
	if errors.As(err, &typed) {
		code := string(typed.Code)
		if code == "" {
			code = "execution_failed"
		}
		return Error{Code: code, Message: typed.Message}
	}
	return Error{Code: "execution_failed", Message: err.Error()}
}
