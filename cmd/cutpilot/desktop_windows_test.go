//go:build windows && production

package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cutpilot/frontend"
	"cutpilot/internal/app"
	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestDesktopAssetsWithoutGUI(t *testing.T) {
	assets, err := frontend.Assets()
	if err != nil {
		t.Fatal(err)
	}
	h := app.PreviewAssets(app.NewPreviewService(nil), application.BundledAssetFileServer(assets))
	for _, tc := range []struct {
		path    string
		status  int
		content string
	}{
		{"/", 200, "<html"}, {"/wails/runtime.js", 200, ""}, {"/media/invalid", 404, ""},
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, tc.path, nil))
		if w.Code != tc.status || tc.status == 200 && (w.Body.Len() == 0 || !strings.Contains(w.Body.String(), tc.content)) {
			t.Fatalf("%s: status=%d bytes=%d", tc.path, w.Code, w.Body.Len())
		}
	}
}

func TestDesktopShutdownIsIdempotent(t *testing.T) {
	var sequence string
	h := &desktopHost{cleanup: []func(){func() { sequence += "a" }, func() { sequence += "b" }}}
	h.close()
	h.close()
	if sequence != "ba" {
		t.Fatalf("cleanup order: %q", sequence)
	}
}
