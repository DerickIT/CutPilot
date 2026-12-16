package kanvis

import "net/http"

// These routes intentionally fail closed until equivalent Go services exist.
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
		"error": "该功能尚未接入 Go 后端。",
	})
}
