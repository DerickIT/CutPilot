//go:build windows && production && integration && desktopflow

package app

import (
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"cutpilot/frontend"
	"cutpilot/internal/media"
	"github.com/wailsapp/wails/v3/pkg/application"
	"golang.org/x/sys/windows"
)

// Opt-in interactive test executable, never compiled into CutPilot.exe. The
// picker can return only a fresh synthetic video. Both providers are offline.
func TestOfflineDesktopFlow(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	// testing.tRunner does not run on Wails' COM-initialized startup thread.
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil {
		t.Fatal(err)
	}
	defer windows.CoUninitialize()
	// The browser may finish flushing its profile after host.Run returns.
	// Keep it under the script's isolated root, outside Go's project cleanup.
	exe, err := os.Executable()
	root := filepath.Dir(exe)
	if err != nil || filepath.Dir(root) != filepath.Clean(os.TempDir()) || !strings.HasPrefix(filepath.Base(root), "cutpilot-ui-") {
		t.Fatal("run with scripts/test-desktop-windows.ps1 -OfflineFlow")
	}
	ctx, dir := t.Context(), t.TempDir()
	runs, source, calls := offlineDesktopServices(t, ctx, dir)
	verifyOfflineModel(t, runs.ai.s)
	projects := NewProjectService(runs.library, runs.paths.FFprobe, func() (string, error) { return source, nil })
	preview := NewPreviewService(runs.library)
	settings := NewSettingsService(runs.paths.FFprobe, runs.paths.FFmpeg)
	AttachRuntime(settings, runs)
	assets, err := frontend.Assets()
	if err != nil {
		t.Fatal(err)
	}
	host := application.New(application.Options{
		Name: "CutPilot Offline Test",
		Services: []application.Service{
			application.NewService(projects), application.NewService(preview),
			application.NewService(settings), application.NewService(runs.ai.s), application.NewService(runs),
		},
		Windows: application.WindowsOptions{WebviewUserDataPath: filepath.Join(root, "local", "CutPilot", "webview2")},
		Assets: application.AssetOptions{Handler: application.BundledAssetFileServer(assets), DisableLogging: true,
			Middleware: func(next http.Handler) http.Handler { return PreviewAssets(preview, next) }},
	})
	AttachRunNotifier(runs, func(id string) { host.Event.Emit("cutpilot:run-changed", map[string]string{"run_id": id}) })
	host.Window.NewWithOptions(application.WebviewWindowOptions{Name: "main", Title: "CutPilot Offline Test", URL: "/", Width: 1512, Height: 982})
	if err := host.Run(); err != nil {
		t.Fatal(err)
	}
	list, err := projects.List(ctx)
	if err != nil || len(list) != 1 || list[0].SourcePath != source || calls.Load() != 1 {
		t.Fatal("expected exactly one synthetic import and one offline ASR call", err)
	}
	id, err := runs.Latest(ctx, list[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	v, err := runs.GetSnapshot(ctx, id)
	if err != nil || v.Status != "completed" || v.Review == nil || v.Review.ApprovedRevision == nil || *v.Review.ApprovedRevision != 2 ||
		v.Review.CaptionsEnabled || len(v.Review.EffectivePlan.Scenes) != 1 || !v.Review.EffectivePlan.Audio.PreserveOriginal {
		t.Fatal("missing verified v2 export", err)
	}
	out, err := media.Probe(ctx, runs.paths.FFprobe, v.OutputPath)
	if err != nil || out.Width != 1920 || out.Height != 1080 || out.DurationMS != 30000 || out.FPS != 30 {
		t.Fatal("unexpected media", err)
	}
	t.Logf("desktop: confirmed v2, seq=%d, 1080p30, 30s, sha256=%s, synthetic ASR once", v.LastSeq, out.SHA256)
}
