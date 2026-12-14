package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestPlayerOnlyServesVerifiedOutputsAndRanges(t *testing.T) {
	dir := t.TempDir()
	full := filepath.Join(dir, "synthetic.mp4")
	if err := os.WriteFile(full, []byte("0123456789"), 0600); err != nil {
		t.Fatal(err)
	}
	h := playerHandler(full, full)
	for _, tc := range []struct {
		path, method, byteRange string
		want                    int
		body                    string
	}{
		{"/full.mp4", "GET", "bytes=2-5", http.StatusPartialContent, "2345"},
		{"/preview.mp4", "HEAD", "", http.StatusOK, ""},
		{"/full.mp4", "POST", "", http.StatusMethodNotAllowed, ""},
		{"/project.db", "GET", "", http.StatusNotFound, ""},
		{"/../synthetic.mp4", "GET", "", http.StatusNotFound, ""},
		{"/full.mp4", "GET", "bytes=50-60", http.StatusRequestedRangeNotSatisfiable, ""},
	} {
		req := httptest.NewRequest(tc.method, tc.path, nil)
		if tc.byteRange != "" {
			req.Header.Set("Range", tc.byteRange)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("%s %s: %d", tc.method, tc.path, w.Code)
		}
		if tc.body != "" && w.Body.String() != tc.body {
			t.Errorf("range body=%q", w.Body.String())
		}
		if tc.want == http.StatusPartialContent && w.Header().Get("Content-Range") != "bytes 2-5/10" {
			t.Error(w.Header())
		}
	}
}

func TestPlayerPageIsExplicitlySynthetic(t *testing.T) {
	w := httptest.NewRecorder()
	playerHandler("", "").ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if w.Code != 200 {
		t.Fatal(w.Code)
	}
	if w.Header().Get("Content-Security-Policy") == "" {
		t.Fatal("missing CSP")
	}
}
