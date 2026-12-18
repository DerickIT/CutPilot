package kanvis

import (
	"net/http"
	"strings"
)

func OwnsDesktopGETRoute(method, requestPath string) bool {
	return method == http.MethodGet && (requestPath == "/api/project" || requestPath == "/api/assets")
}

func IsDesktopProxyRoute(requestPath string) bool {
	return strings.HasPrefix(requestPath, "/assets/") || strings.HasPrefix(requestPath, "/api/") || requestPath == "/api" || requestPath == "/healthz" || strings.HasPrefix(requestPath, "/external/") || strings.HasPrefix(requestPath, "/media/") || strings.HasPrefix(requestPath, "/preview/")
}
