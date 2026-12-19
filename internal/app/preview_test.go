package app

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"cutpilot/internal/domain"
	"cutpilot/internal/preview"
	"cutpilot/internal/project"
	"cutpilot/internal/workflow"
)

func TestOutputPreviewRejectsUntrustedAndRotatesSlots(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "output.mp4")
	data := []byte("output-data")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	artifact := workflow.ExportArtifact{Path: path, SHA256: fmt.Sprintf("%x", sha256.Sum256(data)), Size: int64(len(data))}
	started := make(chan struct{})
	resume := make(chan struct{})
	done := make(chan struct{})
	s := &PreviewService{
		get: func(context.Context, string) (project.Summary, error) { return project.Summary{}, errors.New("unused") },
		artifact: func(_ context.Context, pid, _ string) (string, workflow.ExportArtifact, error) {
			if pid == "slow" {
				close(started)
				<-resume
			}
			return pid, artifact, nil
		},
	}
	assets := PreviewAssets(s, http.NotFoundHandler())
	var first string
	go func() {
		first, _ = s.OpenOutput(ctx, "slow", "run_slow")
		close(done)
	}()
	<-started
	second, err := s.OpenOutput(ctx, "new", "run_new")
	if err != nil || second == "" {
		t.Fatal(err)
	}
	close(resume)
	// The late result must not replace the new project's output capability.
	get := func(url string) int {
		r := httptest.NewRequest("GET", "http://wails.localhost"+url, nil)
		w := httptest.NewRecorder()
		assets.ServeHTTP(w, r)
		return w.Code
	}
	if get(second) != 200 {
		t.Fatalf("new output was revoked: %d", get(second))
	}
	<-done
	if first != "" && get(first) != 404 {
		t.Fatalf("late output remained active: %d", get(first))
	}
}

func TestPreviewSwitch(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "原始视频.mp4")
	data := []byte("0123456789")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	started, resume := make(chan struct{}), make(chan struct{})
	s := &PreviewService{get: func(ctx context.Context, id string) (project.Summary, error) {
		p := project.Summary{Project: domain.Project{ID: id, SourcePath: path, SourceHash: fmt.Sprintf("%x", sha256.Sum256(data))}}
		switch id {
		case "slow":
			close(started)
			<-resume
		case "missing":
			p.MissingSource = true
		case "wrong":
			p.ID = "other"
		case "changed":
			p.SourceHash = fmt.Sprintf("%064d", 0)
		case "valid":
		default:
			return project.Summary{}, errors.New(path)
		}
		return p, nil
	}}
	assets := PreviewAssets(s, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	get := func(path string, want int) {
		t.Helper()
		r := httptest.NewRequest("GET", "http://wails.localhost"+path, nil)
		r.Header.Set("Range", "bytes=3-5")
		w := httptest.NewRecorder()
		assets.ServeHTTP(w, r)
		if w.Code != want || (want == 206 && w.Body.String() != "345") {
			t.Fatalf("status=%d want=%d", w.Code, want)
		}
	}
	open := func() string {
		t.Helper()
		u, err := s.Open(ctx, "valid")
		if err != nil {
			t.Fatal(err)
		}
		get(u, 206)
		return u
	}
	get("/index.html", 204)
	get("/media/unknown.mp4", 404)
	old := open()
	late := make(chan error, 1)
	go func() { _, err := s.Open(ctx, "slow"); late <- err }()
	<-started
	get(old, 404)
	current := open()
	close(resume)
	if err := <-late; !errors.Is(err, context.Canceled) {
		t.Fatal("stale result accepted", err)
	}
	s.Close(old)
	get(current, 206)
	s.Close(current)
	get(current, 404)
	for _, id := range []string{path, "wrong", "changed", "missing"} {
		old = open()
		if u, err := s.Open(ctx, id); u != "" || err != preview.ErrSource {
			t.Fatal("invalid source or unsafe error")
		}
		get(old, 404)
	}
}
