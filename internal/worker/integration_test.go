//go:build integration

package worker

import (
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
)

func TestNodeHelloShutdown(t *testing.T) {
	node, err := exec.LookPath("node") // development only; host uses packaged absolute paths
	if err != nil {
		t.Fatal(err)
	}
	entry, err := filepath.Abs("../../worker/dist/main.mjs")
	if err != nil {
		t.Fatal(err)
	}
	s, err := Start(t.Context(), Config{NodePath: node, EntryPath: entry, WorkDir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	h := s.Hello()
	if h.Version != 1 || !slices.Contains(h.Capabilities, "guided_review_v1") || !slices.Contains(h.Capabilities, "remotion_chapter_v1") || h.RuntimePaths.Node != node {
		t.Fatalf("unexpected hello: %+v", h)
	}
	t.Logf("worker.hello: version=%d capabilities=%v node=%s", h.Version, h.Capabilities, h.RuntimePaths.Node)
	if err := s.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Log("worker.shutdown: accepted=true, clean process exit")
}
