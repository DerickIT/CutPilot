package kanvis

import "net/http"

// These routes fail closed until their Go desktop services are implemented.
func (s *Server) emptyArtifact(w http.ResponseWriter, _ *http.Request) {
	unavailable(w)
}
func (s *Server) emptyWorkflows(w http.ResponseWriter, _ *http.Request) {
	unavailable(w)
}
func (s *Server) emptyStyleSkills(w http.ResponseWriter, _ *http.Request) {
	unavailable(w)
}
func (s *Server) emptyPreview(w http.ResponseWriter, _ *http.Request) {
	unavailable(w)
}
func (s *Server) emptyAIConfig(w http.ResponseWriter, _ *http.Request) {
	unavailable(w)
}

func unavailable(w http.ResponseWriter) {
	writeJSON(w, http.StatusNotImplemented, map[string]any{
		"code":  "GO_BACKEND_SLICE_PENDING",
		"error": "此功能尚未接入 Go 桌面客户端。",
	})
}
