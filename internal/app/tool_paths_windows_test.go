//go:build windows

package app

import "testing"

func TestResolveToolPathHonorsEnvironmentOverride(t *testing.T) {
	t.Setenv("CUTPILOT_TEST_TOOL_PATH", `C:\managed\ffmpeg.exe`)
	if got := resolveToolPath("CUTPILOT_TEST_TOOL_PATH", "ffmpeg"); got != `C:\managed\ffmpeg.exe` {
		t.Fatalf("resolved tool path = %q", got)
	}
}

func TestResolveToolPathFallsBackToToolNameWhenUnavailable(t *testing.T) {
	t.Setenv("CUTPILOT_TEST_TOOL_PATH", "")
	if got := resolveToolPath("CUTPILOT_TEST_TOOL_PATH", "cutpilot-tool-that-does-not-exist"); got != "cutpilot-tool-that-does-not-exist" {
		t.Fatalf("unavailable tool path = %q", got)
	}
}
