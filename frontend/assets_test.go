//go:build production

package frontend

import (
	"io/fs"
	"regexp"
	"strings"
	"testing"
)

func TestViteDistribution(t *testing.T) {
	assets, err := Assets()
	if err != nil {
		t.Fatal(err)
	}
	html, err := fs.ReadFile(assets, "index.html")
	if err != nil || !strings.Contains(string(html), `lang="zh-CN"`) {
		t.Fatal("missing Chinese entrypoint", err)
	}
	paths := regexp.MustCompile(`(?:src|href)="/(assets/[^"?]+)"`).FindAllStringSubmatch(string(html), -1)
	if len(paths) < 2 {
		t.Fatal("expected bundled JS and CSS")
	}
	for _, path := range paths {
		info, err := fs.Stat(assets, path[1])
		if err != nil || info.Size() == 0 {
			t.Fatalf("asset %s: %v", path[1], err)
		}
	}
	for _, name := range []string{"src/App.svelte", "bridge.ts", "node_modules", "package.json", "../go.mod"} {
		if _, err := fs.Stat(assets, name); err == nil {
			t.Fatalf("unexpected production file %q", name)
		}
	}
}
