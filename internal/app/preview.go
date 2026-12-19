package app

import (
	"context"
	"net/http"
	"strings"
	"sync"

	"cutpilot/internal/preview"
	"cutpilot/internal/project"
	"cutpilot/internal/store"
	"cutpilot/internal/workflow"
)

// PreviewService is window-scoped. Open/Output and Close are the UI bindings.
type PreviewService struct {
	get             func(context.Context, string) (project.Summary, error)
	artifact        func(context.Context, string, string) (string, workflow.ExportArtifact, error)
	mu              sync.Mutex
	original        *preview.Handler
	output          *preview.Handler
	originalURL     string
	outputURL       string
	originalProject string
	outputProject   string
}

func NewPreviewService(library *project.Library) *PreviewService {
	return &PreviewService{get: library.Get, artifact: func(ctx context.Context, projectID, runID string) (string, workflow.ExportArtifact, error) {
		db, err := library.DatabasePath(ctx, projectID)
		if err != nil {
			return "", workflow.ExportArtifact{}, err
		}
		return store.ReviewArtifact(ctx, db, runID)
	}}
}

func (s *PreviewService) Open(ctx context.Context, projectID string) (string, error) {
	return s.open(ctx, projectID)
}

// OpenOutput exposes only the verified export recorded by the trusted run DB.
// The UI supplies IDs; it never supplies a filesystem path.
func (s *PreviewService) OpenOutput(ctx context.Context, projectID, runID string) (string, error) {
	h := preview.New()
	s.mu.Lock()
	if s.output != nil {
		s.output.Revoke()
	}
	if s.original != nil && s.originalProject != projectID {
		s.original.Revoke()
		s.original, s.originalURL, s.originalProject = nil, "", ""
	}
	s.output, s.outputURL, s.outputProject = h, "", projectID
	s.mu.Unlock()
	if s.artifact == nil {
		s.clearOutput(h)
		return "", preview.ErrSource
	}
	pid, artifact, err := s.artifact(ctx, projectID, runID)
	if err != nil || pid != projectID {
		s.clearOutput(h)
		return "", preview.ErrSource
	}
	return s.openArtifact(ctx, projectID, runID, h, artifact)
}

func (s *PreviewService) clearOutput(h *preview.Handler) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.output == h {
		h.Revoke()
		s.output, s.outputURL, s.outputProject = nil, "", ""
	}
}

func (s *PreviewService) open(ctx context.Context, projectID string) (string, error) {
	// Separate handlers keep a late library lookup from revoking the new source.
	h := preview.New()
	s.mu.Lock()
	if s.original != nil {
		s.original.Revoke()
	}
	if s.output != nil && s.outputProject != projectID {
		s.output.Revoke()
		s.output, s.outputURL, s.outputProject = nil, "", ""
	}
	s.original, s.originalURL, s.originalProject = h, "", projectID
	s.mu.Unlock()

	p, err := s.get(ctx, projectID)
	if err != nil || p.MissingSource || p.ID != projectID {
		return "", preview.ErrSource
	}
	url, err := h.Register(ctx, p.Project)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.original != h || ctx.Err() != nil {
		h.Revoke()
		return "", context.Canceled
	}
	if err != nil {
		return "", err
	}
	s.originalURL = url
	return url, nil
}

func (s *PreviewService) openArtifact(ctx context.Context, projectID, runID string, h *preview.Handler, artifact workflow.ExportArtifact) (string, error) {
	if projectID == "" || runID == "" {
		return "", preview.ErrSource
	}
	url, err := h.RegisterArtifact(ctx, preview.Artifact{Path: artifact.Path, SHA256: artifact.SHA256, Size: artifact.Size})
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.output != h || s.outputProject != projectID || ctx.Err() != nil {
		h.Revoke()
		return "", context.Canceled
	}
	if err != nil {
		s.output, s.outputURL, s.outputProject = nil, "", ""
		return "", err
	}
	s.outputURL = url
	return url, nil
}

func (s *PreviewService) Close(url string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if url != "" && url == s.originalURL {
		s.original.Revoke()
		s.original, s.originalURL, s.originalProject = nil, "", ""
	}
	if url != "" && url == s.outputURL {
		s.output.Revoke()
		s.output, s.outputURL, s.outputProject = nil, "", ""
	}
}

// PreviewAssets wraps the Wails asset handler without opening a listener.
func PreviewAssets(s *PreviewService, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/media/") {
			next.ServeHTTP(w, r)
			return
		}
		s.mu.Lock()
		var h *preview.Handler
		valid := false
		if s.originalURL != "" && s.originalURL == r.URL.Path {
			h, valid = s.original, true
		} else if s.outputURL != "" && s.outputURL == r.URL.Path {
			h, valid = s.output, true
		}
		s.mu.Unlock()
		if !valid || h == nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		h.ServeHTTP(w, r)
	})
}
