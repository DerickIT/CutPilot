// Package preview serves a single approved local source inside Wails' asset
// handler. It never listens on a port or maps request paths to the filesystem.
package preview

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"net/http"
	"net/url"
	"sync"
	"time"

	"cutpilot/internal/domain"
)

var ErrSource = errors.New("无法预览原视频，请检查源文件是否已移动或修改")

type Handler struct {
	mu      sync.Mutex
	current *source
}

func New() *Handler { return &Handler{} }

// Register accepts only projects loaded by the Go project library. Never expose
// it as a Wails binding. A new registration invalidates the old URL immediately,
// even if validation fails. ctx bounds validation, not subsequent playback.
func (h *Handler) Register(ctx context.Context, p domain.Project) (string, error) {
	s := &source{path: p.SourcePath, revoked: make(chan struct{})}
	return h.register(ctx, s, func() error { return s.verify(ctx, p) })
}

// RegisterArtifact registers a Go-resolved, already published MP4 artifact. The
// caller must obtain the path and digest from trusted project/run storage.
func (h *Handler) RegisterArtifact(ctx context.Context, a Artifact) (string, error) {
	s := &source{path: a.Path, revoked: make(chan struct{}), hash: a.SHA256, size: a.Size}
	return h.register(ctx, s, func() error { return s.verifyArtifact(ctx) })
}

func (h *Handler) register(ctx context.Context, s *source, verify func() error) (string, error) {
	h.mu.Lock()
	h.revokeLocked()
	h.current = s
	h.mu.Unlock()

	err := verify()
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.current != s {
		return "", context.Canceled
	}
	if err == nil {
		err = ctx.Err()
	}
	if err != nil {
		h.revokeLocked()
		return "", err
	}
	s.url = "/media/" + rand.Text() + ".mp4"
	return s.url, nil
}

func (h *Handler) Revoke() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.revokeLocked()
}

func (h *Handler) revokeLocked() {
	if h.current != nil {
		close(h.current.revoked)
		h.current = nil
	}
}

func sameOrigin(r *http.Request) bool {
	const host = "wails.localhost"
	if r.Host != host || (r.URL.Host != "" && r.URL.Host != host) || r.URL.User != nil {
		return false
	}
	scheme := r.URL.Scheme
	if scheme == "" {
		scheme = "http"
		if r.TLS != nil {
			scheme = "https"
		}
	}
	if scheme != "http" && scheme != "https" {
		return false
	}
	if sites := r.Header.Values("Sec-Fetch-Site"); len(sites) > 0 && (len(sites) != 1 || sites[0] != "same-origin") {
		return false
	}
	// Local <video> reads may supply neither Origin nor Referer.
	if origins := r.Header.Values("Origin"); len(origins) > 0 && (len(origins) != 1 || origins[0] != scheme+"://"+host) {
		return false
	}
	if refs := r.Header.Values("Referer"); len(refs) > 0 {
		ref, err := url.Parse(refs[0])
		if len(refs) != 1 || err != nil || ref.Scheme != scheme || ref.Host != host || ref.User != nil {
			return false
		}
	}
	return true
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	if !sameOrigin(r) {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	h.mu.Lock()
	s := h.current
	valid := s != nil && s.url != "" && r.URL.Path == s.url
	h.mu.Unlock()
	if !valid || r.URL.RawPath != "" || r.URL.RawQuery != "" || r.URL.ForceQuery || r.URL.Fragment != "" || s.check(r.Context()) != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	f, err := openSource(s.path)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	defer f.Close()
	if !s.unchanged(f) || s.check(r.Context()) != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	rd := &verifiedReader{ctx: r.Context(), source: s, file: f}
	w.Header().Set("Content-Type", "video/mp4")
	http.ServeContent(w, r, "", time.Time{}, io.NewSectionReader(rd, 0, s.info.Size()))
}
