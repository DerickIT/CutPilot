//go:build windows

package app

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"example.com/cutpilot/internal/jobs"
)

// PlaybackData describes the revision-bound export job and same-origin URL
// used by an HTML video element. The URL never contains a filesystem path.
type PlaybackData struct {
	Job JobSnapshot `json:"job"`
	URL string      `json:"url"`
}

// PreparePlayback ensures the current revision has an idempotent export job and
// returns a stable media URL for that job. Failed or cancelled export jobs are
// retried against the requested current revision. Callers must provide the
// project ID and decimal source revision; filesystem paths are never accepted.
func (s *Service) PreparePlayback(request ExportProjectRequest) Response[PlaybackData] {
	export := s.ExportProject(request)
	if !export.OK || export.Data == nil {
		return Response[PlaybackData]{OK: false, Warnings: export.Warnings, Error: export.Error}
	}

	job := export.Data.Job
	if job.Status == string(jobs.StatusFailed) || job.Status == string(jobs.StatusCancelled) {
		retried := s.RetryJob(JobRequest{ProjectID: request.ProjectID, ID: job.ID, BaseRevision: request.SourceRevision})
		if !retried.OK || retried.Data == nil {
			return Response[PlaybackData]{OK: false, Warnings: retried.Warnings, Error: retried.Error}
		}
		job = *retried.Data
	}
	if job.Status == string(jobs.StatusCompleted) {
		if job.Artifact == nil || job.Artifact.Ref == "" {
			return Failure[PlaybackData](Error{Code: "artifact_unavailable", Path: "job.artifact.ref", Message: "completed export artifact is missing"})
		}
		info, err := os.Stat(job.Artifact.Ref)
		if err != nil || !info.Mode().IsRegular() {
			return Failure[PlaybackData](Error{Code: "artifact_unavailable", Path: "job.artifact.ref", Message: "completed export artifact file is unavailable"})
		}
	}

	return Success(PlaybackData{
		Job: job,
		URL: "/media/playback?id=" + job.ID + "&revision=" + job.SourceRevision,
	}, export.Warnings...)
}

// ServeHTTP serves only completed, current export artifacts registered by this
// service. It accepts GET and HEAD requests for /playback (the /media prefix is
// also accepted for direct handler tests); all artifact paths come from the
// validated job registry entry, never from query parameters.
func (s *Service) ServeHTTP(w http.ResponseWriter, request *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		w.Header().Set("Allow", http.MethodGet+", "+http.MethodHead)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if request.URL == nil || (request.URL.Path != "/playback" && request.URL.Path != "/media/playback") {
		http.NotFound(w, request)
		return
	}

	jobID := request.URL.Query().Get("id")
	if jobID == "" || strings.ContainsAny(jobID, "/\\") || strings.IndexFunc(jobID, unicode.IsControl) >= 0 {
		http.Error(w, "invalid playback job", http.StatusBadRequest)
		return
	}
	revisionText := request.URL.Query().Get("revision")
	revision, err := parseRevision(revisionText, "revision")
	if err != nil {
		http.Error(w, "invalid playback revision", http.StatusBadRequest)
		return
	}

	s.mu.Lock()
	currentRevision := s.project.Revision
	job, jobErr := s.jobs.Get(jobID)
	s.mu.Unlock()
	if jobErr != nil || job.ID != jobID {
		http.NotFound(w, request)
		return
	}
	if revision != currentRevision || job.SourceRevision != currentRevision {
		http.Error(w, "playback artifact is stale", http.StatusConflict)
		return
	}
	if job.Kind != "export" || job.Status != jobs.StatusCompleted || job.Artifact == nil || job.Artifact.SourceRevision != currentRevision {
		http.Error(w, "playback artifact is not completed", http.StatusConflict)
		return
	}

	artifactPath := job.Artifact.Ref
	if artifactPath == "" {
		http.Error(w, "playback artifact file is unavailable", http.StatusNotFound)
		return
	}
	file, statErr := os.Open(artifactPath)
	if statErr != nil {
		http.Error(w, "playback artifact file is unavailable", http.StatusNotFound)
		return
	}
	defer file.Close()
	info, statErr := file.Stat()
	if statErr != nil || !info.Mode().IsRegular() {
		http.Error(w, "playback artifact file is unavailable", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "video/mp4")
	http.ServeContent(w, request, filepath.Base(artifactPath), info.ModTime(), file)
}
