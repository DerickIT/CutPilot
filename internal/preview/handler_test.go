package preview

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"cutpilot/internal/domain"
)

const origin = "https://wails.localhost"

// Synthetic bytes exercise the HTTP transport, not media decoding. No user
// media, ffmpeg executable or network listener is needed.
func fixture(t *testing.T) (domain.Project, []byte) {
	t.Helper()
	data := make([]byte, 2*blockSize+47)
	for i := range data {
		data[i] = byte(i % 251)
	}
	path := filepath.Join(t.TempDir(), "私人 路径.MP4")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	return domain.Project{ID: "prj_test", SourcePath: path, SourceHash: fmt.Sprintf("%x", sha256.Sum256(data))}, data
}

func register(t *testing.T, h *Handler, p domain.Project) string {
	t.Helper()
	path, err := h.Register(t.Context(), p)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(path, "/media/") || !strings.HasSuffix(path, ".mp4") || strings.Contains(path, p.ID) || strings.Contains(path, p.SourceHash) || strings.Contains(path, filepath.Base(p.SourcePath)) {
		t.Fatalf("not an opaque media URL: %q", path)
	}
	return path
}

func request(h *Handler, method, target string, headers ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, nil)
	for i := 0; i < len(headers); i += 2 {
		r.Header.Add(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestPreviewAndSeek(t *testing.T) {
	h := New()
	p, data := fixture(t)
	path := register(t, h, p)
	w := request(h, "GET", origin+path)
	if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), data) {
		t.Fatalf("preview status=%d len=%d", w.Code, w.Body.Len())
	}
	if w.Header().Get("Content-Type") != "video/mp4" || w.Header().Get("Accept-Ranges") != "bytes" || w.Header().Get("Cross-Origin-Resource-Policy") != "same-origin" || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("preview headers=%v", w.Header())
	}
	w = request(h, "HEAD", "http://wails.localhost"+path, "Origin", "http://wails.localhost")
	if w.Code != 200 || w.Body.Len() != 0 || w.Header().Get("Content-Length") != strconv.Itoa(len(data)) {
		t.Fatalf("HEAD status=%d headers=%v", w.Code, w.Header())
	}
	for _, tc := range []struct {
		span     string
		from, to int
	}{
		{"bytes=262140-262150", blockSize - 4, blockSize + 6},
		{"bytes=-23", len(data) - 23, len(data) - 1},
		{"bytes=524288-", 2 * blockSize, len(data) - 1},
		{"bytes=0-0", 0, 0},
	} {
		w = request(h, "GET", origin+path, "Origin", origin, "Sec-Fetch-Site", "same-origin", "Referer", origin+"/workspace", "Range", tc.span)
		if w.Code != 206 || !bytes.Equal(w.Body.Bytes(), data[tc.from:tc.to+1]) || w.Header().Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", tc.from, tc.to, len(data)) {
			t.Fatalf("%s: status=%d headers=%v", tc.span, w.Code, w.Header())
		}
	}
	w = request(h, "GET", origin+path, "Range", "bytes=999999-")
	if w.Code != 416 || strings.Contains(w.Body.String(), p.SourcePath) {
		t.Fatalf("invalid range: %v", w.Code)
	}
}

func TestDenyInvalidRequests(t *testing.T) {
	h := New()
	p, _ := fixture(t)
	path := register(t, h, p)
	for _, tc := range []struct {
		method, url string
		headers     []string
		code        int
	}{
		{"GET", origin + "/media/", nil, 404},
		{"GET", origin + "/media/../something.mp4", nil, 404},
		{"GET", origin + "/media/%2e%2e/private.mp4", nil, 404},
		{"GET", origin + strings.Replace(path, "/media/", "/%6dedia/", 1), nil, 404},
		{"GET", origin + path + "?file=other", nil, 404},
		{"GET", origin + path + "/", nil, 404},
		{"GET", origin + "/media/guess.mp4", nil, 404},
		{"GET", "https://other.invalid" + path, nil, 403},
		{"GET", origin + path, []string{"Origin", "https://evil.invalid"}, 403},
		{"GET", origin + path, []string{"Origin", "http://wails.localhost"}, 403},
		{"GET", origin + path, []string{"Origin", origin, "Origin", origin}, 403},
		{"GET", origin + path, []string{"Origin", "null"}, 403},
		{"GET", origin + path, []string{"Sec-Fetch-Site", "cross-site"}, 403},
		{"GET", origin + path, []string{"Referer", "https://wails.localhost.invalid/"}, 403},
		{"POST", origin + path, nil, 405},
	} {
		w := request(h, tc.method, tc.url, tc.headers...)
		if w.Code != tc.code || w.Body.Len() != 0 || strings.Contains(fmt.Sprint(w.Header()), p.SourcePath) {
			t.Fatalf("%s %v: got %d len %d, want %d", tc.url, tc.headers, w.Code, w.Body.Len(), tc.code)
		}
	}
}

func TestReplacementRevocationAndInvalidSource(t *testing.T) {
	h := New()
	first, _ := fixture(t)
	second, _ := fixture(t)
	a := register(t, h, first)
	b := register(t, h, second)
	if a == b || request(h, "GET", origin+a).Code != 404 || request(h, "HEAD", origin+b).Code != 200 {
		t.Fatal("project switch did not rotate URL")
	}
	h.Revoke()
	h.Revoke()
	if request(h, "GET", origin+b).Code != 404 {
		t.Fatal("revoked URL served")
	}
	for _, bad := range []string{"relative.mp4", `\\server\share\s.mp4`, first.SourcePath + ":secret.mp4", filepath.Dir(first.SourcePath), first.SourcePath + ".missing.mp4"} {
		p := first
		p.SourcePath = bad
		if path, err := h.Register(t.Context(), p); path != "" || err != ErrSource {
			t.Fatalf("accepted invalid source: %v", err)
		}
	}
	old := register(t, h, first)
	first.SourceHash = strings.Repeat("0", 64)
	if path, err := h.Register(t.Context(), first); path != "" || err != ErrSource || request(h, "GET", origin+old).Code != 404 {
		t.Fatal("hash mismatch did not fail closed")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := h.Register(ctx, second); !errors.Is(err, context.Canceled) {
		t.Fatal("cancelled registration succeeded")
	}
}

func TestArtifactVerification(t *testing.T) {
	p, data := fixture(t)
	h := New()
	hash := fmt.Sprintf("%x", sha256.Sum256(data))
	path := registerArtifact(t, h, Artifact{Path: p.SourcePath, SHA256: hash, Size: int64(len(data))})
	if w := request(h, "GET", origin+path, "Range", "bytes=0-4"); w.Code != 206 || !bytes.Equal(w.Body.Bytes(), data[:5]) {
		t.Fatalf("artifact preview status=%d body=%q", w.Code, w.Body.Bytes())
	}
	if _, err := h.RegisterArtifact(t.Context(), Artifact{Path: p.SourcePath, SHA256: hash, Size: int64(len(data) + 1)}); !errors.Is(err, ErrSource) {
		t.Fatalf("wrong artifact size accepted: %v", err)
	}
	newData := append([]byte(nil), data...)
	newData[13] ^= 0xff
	if err := os.WriteFile(p.SourcePath, newData, 0600); err != nil {
		t.Fatal(err)
	}
	if w := request(h, "GET", origin+path, "Range", "bytes=0-4"); w.Code != 404 {
		t.Fatalf("changed artifact remained playable: %d", w.Code)
	}
}

func registerArtifact(t *testing.T, h *Handler, a Artifact) string {
	t.Helper()
	path, err := h.RegisterArtifact(t.Context(), a)
	if err != nil {
		t.Fatal(err)
	}
	return path
}

func TestSourceChanged(t *testing.T) {
	for _, mode := range []string{"size", "mtime", "replaced", "restored-time", "removed"} {
		t.Run(mode, func(t *testing.T) {
			p, data := fixture(t)
			h := New()
			path := register(t, h, p)
			old, err := os.Stat(p.SourcePath)
			if err != nil {
				t.Fatal(err)
			}
			switch mode {
			case "size":
				err = os.Truncate(p.SourcePath, 13)
			case "mtime":
				err = os.Chtimes(p.SourcePath, old.ModTime(), old.ModTime().Add(-time.Minute))
			case "removed":
				err = os.Remove(p.SourcePath)
			default:
				if mode == "replaced" {
					if err := os.Rename(p.SourcePath, p.SourcePath+".old"); err != nil {
						t.Fatal(err)
					}
				}
				data[13] ^= 0xff
				if err := os.WriteFile(p.SourcePath, data, 0600); err != nil {
					t.Fatal(err)
				}
				err = os.Chtimes(p.SourcePath, old.ModTime(), old.ModTime())
			}
			if err != nil {
				t.Fatal(err)
			}
			w := request(h, "GET", origin+path, "Range", "bytes=13-25")
			if w.Body.Len() != 0 || mode != "restored-time" && w.Code != 404 {
				t.Fatalf("modified source: status=%d bytes=%d", w.Code, w.Body.Len())
			}
		})
	}
}

type interruptWriter struct {
	*httptest.ResponseRecorder
	interrupt func()
}

func (w *interruptWriter) Write(buf []byte) (int, error) {
	n, err := w.ResponseRecorder.Write(buf)
	if w.interrupt != nil {
		w.interrupt()
		w.interrupt = nil
	}
	return n, err
}

func TestInterruptRunningStream(t *testing.T) {
	for _, mode := range []string{"cancel", "revoke"} {
		t.Run(mode, func(t *testing.T) {
			h := New()
			p, data := fixture(t)
			path := register(t, h, p)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			w := &interruptWriter{ResponseRecorder: httptest.NewRecorder(), interrupt: cancel}
			if mode == "revoke" {
				w.interrupt = h.Revoke
			}
			r := httptest.NewRequestWithContext(ctx, "GET", origin+path, nil)
			h.ServeHTTP(w, r)
			if w.Body.Len() == 0 || w.Body.Len() >= len(data) || !bytes.Equal(w.Body.Bytes(), data[:w.Body.Len()]) {
				t.Fatalf("interrupted stream returned %d of %d bytes", w.Body.Len(), len(data))
			}
			want := 200
			if mode == "revoke" {
				want = 404
			}
			if got := request(h, "HEAD", origin+path).Code; got != want {
				t.Fatalf("after %s: got %d, want %d", mode, got, want)
			}
		})
	}
}

func TestConcurrentReadersAndRevocation(t *testing.T) {
	h := New()
	p, data := fixture(t)
	path := register(t, h, p)
	var wg sync.WaitGroup
	for i := range 16 {
		wg.Go(func() {
			start := i * 8192
			w := request(h, "GET", origin+path, "Range", fmt.Sprintf("bytes=%d-%d", start, start+255))
			if w.Code == 206 && w.Body.Len() != 0 && !bytes.Equal(w.Body.Bytes(), data[start:start+256]) {
				t.Error("unexpected range bytes")
			}
			if w.Code != 206 && w.Code != 404 {
				t.Errorf("unexpected response: %d", w.Code)
			}
		})
	}
	wg.Go(h.Revoke)
	wg.Wait()
	if request(h, "GET", origin+path).Code != 404 {
		t.Fatal("revoked token still active")
	}
}
