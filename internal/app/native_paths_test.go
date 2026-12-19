package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestNativePathsProductionNeverUsesPATH(t *testing.T) {
	root := t.TempDir()
	install := filepath.Join(root, "install")
	p, err := ResolveNativePaths(filepath.Join(install, "CutPilot.exe"), filepath.Join(root, "roaming"), filepath.Join(root, "local"), func(key string) string {
		if key == "PATH" {
			t.Fatal("runtime resolution read PATH")
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	if p.FFprobe != filepath.Join(install, "runtime", "ffprobe.exe") || p.FFmpeg != filepath.Join(install, "runtime", "ffmpeg.exe") || p.Worker != filepath.Join(install, "worker", "dist", "main.mjs") {
		t.Fatalf("unexpected runtime paths: %+v", p)
	}
	if err := p.Prepare(); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{p.Config, p.Data, p.Cache, p.Projects} {
		info, err := os.Stat(dir)
		if err != nil || !info.IsDir() {
			t.Fatalf("missing private directory %s: %v", dir, err)
		}
	}
	if _, err := os.Stat(install); !os.IsNotExist(err) {
		t.Fatal("wrote into installation directory")
	}
}

func TestNativePathsDevelopmentRequiresExplicitOptIn(t *testing.T) {
	root := t.TempDir()
	for _, tc := range []struct {
		mode, override string
		valid          bool
	}{
		{"", root, false}, {"true", root, false}, {"1", "relative", false},
		{"1", filepath.Join(root, "missing"), false}, {"1", root, true},
	} {
		p, err := ResolveNativePaths(filepath.Join(root, "CutPilot.exe"), root, root, func(key string) string {
			if key == "CUTPILOT_DEV_MODE" {
				return tc.mode
			}
			if key == "CUTPILOT_DEV_RUNTIME_DIR" {
				return tc.override
			}
			return ""
		})
		if (err == nil) != tc.valid {
			t.Fatalf("mode=%q override=%q err=%v", tc.mode, tc.override, err)
		}
		if tc.valid && p.FFprobe != filepath.Join(root, "ffprobe.exe") {
			t.Fatal("developer override ignored")
		}
	}
	if _, err := ResolveNativePaths("CutPilot.exe", root, root, nil); err == nil {
		t.Fatal("accepted relative executable")
	}
}
