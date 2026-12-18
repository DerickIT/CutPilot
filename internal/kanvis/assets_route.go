package kanvis

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
)

func (s *Server) assetsRoute(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	data, err := os.ReadFile(filepath.Join(s.projectDir, "visualhyper.project.json"))
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_READ_FAILED", "error": "无法读取工程文件。"})
		return
	}
	var project map[string]json.RawMessage
	if err := json.Unmarshal(data, &project); err != nil || project == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "工程文件格式无效。"})
		return
	}
	assets, ok := project["assets"]
	if !ok || !json.Valid(assets) || string(assets) == "null" || len(assets) == 0 || assets[0] != '[' {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "ASSETS_INVALID", "error": "工程素材清单格式无效。"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]json.RawMessage{"assets": assets})
}
