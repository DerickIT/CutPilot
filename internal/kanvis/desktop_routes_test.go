package kanvis

import "testing"

func TestOwnsDesktopGETRoute(t *testing.T) {
	for _, test := range []struct {
		method string
		path   string
		want   bool
	}{
		{method: "GET", path: "/api/project", want: true},
		{method: "GET", path: "/api/assets", want: true},
		{method: "POST", path: "/api/assets", want: false},
		{method: "GET", path: "/api/assets/upload", want: false},
		{method: "GET", path: "/api/assets/file", want: false},
		{method: "GET", path: "/api/workflows", want: false},
	} {
		if got := OwnsDesktopGETRoute(test.method, test.path); got != test.want {
			t.Errorf("OwnsDesktopGETRoute(%q, %q) = %v, want %v", test.method, test.path, got, test.want)
		}
	}
}

func TestIsDesktopProxyRoute(t *testing.T) {
	for _, test := range []struct {
		path string
		want bool
	}{
		{path: "/api/assets/upload", want: true},
		{path: "/api/assets/file", want: true},
		{path: "/api/workflows", want: true},
		{path: "/media/demo.mp4", want: true},
		{path: "/preview/session", want: true},
		{path: "/external/mcp", want: true},
		{path: "/editor", want: false},
	} {
		if got := IsDesktopProxyRoute(test.path); got != test.want {
			t.Errorf("IsDesktopProxyRoute(%q) = %v, want %v", test.path, got, test.want)
		}
	}
}
