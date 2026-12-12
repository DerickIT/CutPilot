//go:build windows

package app

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/jobs"
)

func playbackServiceWithArtifact(t *testing.T, status jobs.Status) (*Service, string) {
	t.Helper()
	service := NewService()
	artifactPath := filepath.Join(t.TempDir(), "export.mp4")
	if err := os.WriteFile(artifactPath, []byte("0123456789"), 0o600); err != nil {
		t.Fatal(err)
	}
	job, created, err := service.jobs.CreateOrGet(jobs.CreateRequest{
		Identity:       "fixture-project:export:0",
		ID:             "export-r0",
		Kind:           "export",
		SourceRevision: 0,
		Parameters:     map[string]string{"format": "mp4", "profile": "1080p-h264"},
	})
	if err != nil || !created {
		t.Fatalf("create playback job: job=%#v created=%v err=%v", job, created, err)
	}
	if status == jobs.StatusCompleted {
		if _, err := service.jobs.Start(job.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := service.jobs.Complete(job.ID, jobs.Artifact{Ref: artifactPath, SourceRevision: 0}); err != nil {
			t.Fatal(err)
		}
	}
	return service, artifactPath
}

func playbackServiceWithState(t *testing.T, status jobs.Status) *Service {
	t.Helper()
	service := NewService()
	job, created, err := service.jobs.CreateOrGet(jobs.CreateRequest{
		Identity:       "fixture-project:export:0",
		ID:             "export-r0",
		Kind:           "export",
		SourceRevision: 0,
		Parameters:     map[string]string{"format": "mp4", "profile": "1080p-h264"},
	})
	if err != nil || !created {
		t.Fatalf("create playback job: job=%#v created=%v err=%v", job, created, err)
	}
	if _, err := service.jobs.Start(job.ID); err != nil {
		t.Fatal(err)
	}
	switch status {
	case jobs.StatusFailed:
		if _, err := service.jobs.Fail(job.ID, jobs.Error{Code: jobs.CodeExecution, Message: "test failure", Retryable: true}); err != nil {
			t.Fatal(err)
		}
	case jobs.StatusCancelled:
		if _, err := service.jobs.Cancel(job.ID); err != nil {
			t.Fatal(err)
		}
	default:
		t.Fatalf("unsupported state %q", status)
	}
	return service
}

func servePlaybackMethod(service *Service, method, target string, headers map[string]string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, target, nil)
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	response := httptest.NewRecorder()
	service.ServeHTTP(response, request)
	return response
}

func servePlayback(service *Service, target string, headers map[string]string) *httptest.ResponseRecorder {
	return servePlaybackMethod(service, http.MethodGet, target, headers)
}

func TestPlaybackHandlerHEADAndMethodAndNoStore(t *testing.T) {
	service, _ := playbackServiceWithArtifact(t, jobs.StatusCompleted)
	head := servePlaybackMethod(service, http.MethodHead, "/playback?id=export-r0&revision=0", nil)
	if head.Code != http.StatusOK || head.Body.Len() != 0 {
		t.Fatalf("HEAD status/body = %d/%q", head.Code, head.Body.String())
	}
	if got := head.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("cache control = %q", got)
	}
	post := servePlaybackMethod(service, http.MethodPost, "/playback?id=export-r0&revision=0", nil)
	if post.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST status = %d, body = %q", post.Code, post.Body.String())
	}
}

func TestPreparePlaybackRetriesFailedAndCancelledJobs(t *testing.T) {
	for _, status := range []jobs.Status{jobs.StatusFailed, jobs.StatusCancelled} {
		t.Run(string(status), func(t *testing.T) {
			service := playbackServiceWithState(t, status)
			t.Setenv("CUTPILOT_EXPORT_DIR", t.TempDir())
			t.Cleanup(func() { _ = service.ServiceShutdown() })
			response := service.PreparePlayback(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
			if !response.OK || response.Data == nil {
				t.Fatalf("prepare playback = %#v", response)
			}
			if response.Data.Job.RetryCount != 1 {
				t.Fatalf("retry count = %d", response.Data.Job.RetryCount)
			}
			if response.Data.Job.Status != string(jobs.StatusPending) && response.Data.Job.Status != string(jobs.StatusRunning) {
				t.Fatalf("retry status = %q", response.Data.Job.Status)
			}
		})
	}
}

func TestPlaybackMissingArtifactIsExplicit(t *testing.T) {
	service, artifactPath := playbackServiceWithArtifact(t, jobs.StatusCompleted)
	if err := os.Remove(artifactPath); err != nil {
		t.Fatal(err)
	}
	response := service.PreparePlayback(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: "0"})
	if response.OK || response.Error == nil || response.Error.Code != "artifact_unavailable" {
		t.Fatalf("missing artifact response = %#v", response)
	}
	httpResponse := servePlayback(service, "/playback?id=export-r0&revision=0", nil)
	if httpResponse.Code != http.StatusNotFound || httpResponse.Body.String() == "" {
		t.Fatalf("missing artifact HTTP response = %d/%q", httpResponse.Code, httpResponse.Body.String())
	}
}

func TestPlaybackRealFFmpegArtifactIntegration(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg is unavailable")
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Skip("ffprobe is unavailable")
	}
	t.Setenv("CUTPILOT_FFMPEG_PATH", ffmpeg)
	t.Setenv("CUTPILOT_MEDIA_FFPROBE_PATH", ffprobe)
	t.Setenv("CUTPILOT_EXPORT_DIR", t.TempDir())

	videoPath := filepath.Join(t.TempDir(), "中文 视频.mp4")
	command := exec.Command(ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=320x240:r=25", "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000", "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", videoPath)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("generate source video: %v: %s", err, output)
	}

	service := NewService()
	t.Cleanup(func() { _ = service.ServiceShutdown() })
	imported := service.ImportProject(importProjectRequest{
		ProjectID:      "fixture-project",
		VideoPath:      videoPath,
		TranscriptJSON: []byte(`{"words":[{"id":"w1","text":"测试","start_us":100000,"end_us":400000}]}`),
	})
	if !imported.OK || imported.Data == nil {
		t.Fatalf("import response = %#v", imported)
	}
	revision := imported.Data.Revision
	prepared := service.PreparePlayback(ExportProjectRequest{ProjectID: "fixture-project", SourceRevision: revision})
	if !prepared.OK || prepared.Data == nil {
		t.Fatalf("prepare response = %#v", prepared)
	}
	completed := waitExportStatus(t, service, prepared.Data.Job.ID, jobs.StatusCompleted)
	if completed.Artifact == nil || completed.Artifact.Ref == "" {
		t.Fatalf("completed artifact = %#v", completed.Artifact)
	}
	probe := exec.Command(ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height", "-of", "default=noprint_wrappers=1", completed.Artifact.Ref)
	probeOutput, err := probe.CombinedOutput()
	if err != nil {
		t.Fatalf("probe exported video: %v: %s", err, probeOutput)
	}
	if !strings.Contains(string(probeOutput), "codec_name=h264") || !strings.Contains(string(probeOutput), "width=1920") || !strings.Contains(string(probeOutput), "height=1080") {
		t.Fatalf("unexpected exported video stream: %s", probeOutput)
	}

	rangeResponse := servePlayback(service, prepared.Data.URL, map[string]string{"Range": "bytes=0-15"})
	if rangeResponse.Code != http.StatusPartialContent || rangeResponse.Body.Len() != 16 {
		t.Fatalf("range response = %d/%d", rangeResponse.Code, rangeResponse.Body.Len())
	}
	headResponse := servePlaybackMethod(service, http.MethodHead, prepared.Data.URL, nil)
	if headResponse.Code != http.StatusOK || headResponse.Body.Len() != 0 || headResponse.Header().Get("Content-Type") != "video/mp4" {
		t.Fatalf("HEAD response = %d/%d/%q", headResponse.Code, headResponse.Body.Len(), headResponse.Header().Get("Content-Type"))
	}

	edited := service.DispatchTurn(dispatchTurnRequest{Turn: encodeTurn(domain.Turn{
		ID: "playback-edit", ProjectID: "fixture-project", BaseRevision: 1, Actor: "user",
		Ops: []domain.Op{{Kind: domain.OpEditWord, WordID: "w1", Text: "已修改"}},
	})})
	if !edited.OK {
		t.Fatalf("edit failed: %#v", edited.Error)
	}
	stale := servePlayback(service, prepared.Data.URL, nil)
	if stale.Code != http.StatusConflict {
		t.Fatalf("stale response = %d/%q", stale.Code, stale.Body.String())
	}
}

func TestPlaybackHandlerSuccessAndContentType(t *testing.T) {
	service, _ := playbackServiceWithArtifact(t, jobs.StatusCompleted)
	response := servePlayback(service, "/media/playback?id=export-r0&revision=0", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %q", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Content-Type"); got != "video/mp4" {
		t.Fatalf("content type = %q", got)
	}
	if got := response.Body.String(); got != "0123456789" {
		t.Fatalf("body = %q", got)
	}
}

func TestPlaybackHandlerRangeRequest(t *testing.T) {
	service, _ := playbackServiceWithArtifact(t, jobs.StatusCompleted)
	response := servePlayback(service, "/playback?id=export-r0&revision=0", map[string]string{"Range": "bytes=2-5"})
	if response.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, body = %q", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Content-Range"); got != "bytes 2-5/10" {
		t.Fatalf("content range = %q", got)
	}
	if got := response.Body.String(); got != "2345" {
		t.Fatalf("body = %q", got)
	}
	if got := response.Header().Get("Content-Type"); got != "video/mp4" {
		t.Fatalf("content type = %q", got)
	}
}

func TestPlaybackHandlerRejectsRevisionMismatchAndIncompleteJob(t *testing.T) {
	service, _ := playbackServiceWithArtifact(t, jobs.StatusCompleted)
	stale := servePlayback(service, "/playback?id=export-r0&revision=1", nil)
	if stale.Code != http.StatusConflict {
		t.Fatalf("stale status = %d, body = %q", stale.Code, stale.Body.String())
	}

	pendingService, _ := playbackServiceWithArtifact(t, jobs.StatusPending)
	pending := servePlayback(pendingService, "/playback?id=export-r0&revision=0", nil)
	if pending.Code != http.StatusConflict {
		t.Fatalf("pending status = %d, body = %q", pending.Code, pending.Body.String())
	}
}

func TestPlaybackHandlerRejectsPathTraversalAndIgnoresPathQuery(t *testing.T) {
	service, artifactPath := playbackServiceWithArtifact(t, jobs.StatusCompleted)
	traversal := servePlayback(service, "/playback?id=../export-r0&revision=0", nil)
	if traversal.Code != http.StatusBadRequest {
		t.Fatalf("traversal status = %d, body = %q", traversal.Code, traversal.Body.String())
	}

	response := servePlayback(service, "/playback?id=export-r0&revision=0&path=../../etc/passwd", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("path query status = %d, body = %q", response.Code, response.Body.String())
	}
	body, err := io.ReadAll(response.Result().Body)
	if err != nil {
		t.Fatal(err)
	}
	if string(body) != "0123456789" {
		t.Fatalf("served body = %q, artifact = %q", body, artifactPath)
	}
}
