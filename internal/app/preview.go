package app

import (
	"context"
	"net/http"
	"strings"
	"sync"

	"cutpilot/internal/preview"
	"cutpilot/internal/project"
)

// PreviewService is window-scoped. Only Open and Close are UI bindings.
type PreviewService struct {
	get     func(context.Context, string) (project.Summary, error)
	mu      sync.Mutex
	current *preview.Handler
	url     string
}

func NewPreviewService(library *project.Library) *PreviewService {
	return &PreviewService{get: library.Get}
}

func (s *PreviewService) Open(ctx context.Context, projectID string) (string, error) {
	// Separate handlers keep a late library lookup from revoking the new source.
	h := preview.New()
	s.mu.Lock()
	if s.current != nil {
		s.current.Revoke()
	}
	s.current, s.url = h, ""
	s.mu.Unlock()

	p, err := s.get(ctx, projectID)
	if err != nil || p.MissingSource || p.ID != projectID {
		return "", preview.ErrSource
	}
	s.mu.Lock()
	stale := s.current != h
	s.mu.Unlock()
	if stale {
		return "", context.Canceled
	}
	url, err := h.Register(ctx, p.Project)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current != h || ctx.Err() != nil {
		h.Revoke()
		return "", context.Canceled
	}
	if err != nil {
		return "", err
	}
	s.url = url
	return url, nil
}

func (s *PreviewService) Close(url string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if url != "" && url == s.url {
		s.current.Revoke()
		s.current, s.url = nil, ""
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
		h := s.current
		valid := s.url != "" && s.url == r.URL.Path
		s.mu.Unlock()
		if !valid {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		h.ServeHTTP(w, r)
	})
}
