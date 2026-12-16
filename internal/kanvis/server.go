package kanvis

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
)

// Server is the small Go HTTP boundary used by the desktop UI. It owns project I/O;
// the React client only talks to typed JSON routes and never reads project files.
type Server struct {
	mu         sync.Mutex
	projectDir string
	project    map[string]any
	assets     fs.FS
	http       *http.Server
	url        string
}

func NewServer(assets fs.FS, projectDir string) (*Server, error) {
	root, err := filepath.Abs(projectDir)
	if err != nil {
		return nil, err
	}
	projectPath := filepath.Join(root, "visualhyper.project.json")
	info, err := os.Stat(projectPath)
	if err != nil || !info.Mode().IsRegular() {
		return nil, fmt.Errorf("project is not supported yet: visualhyper.project.json is required")
	}
	data, err := os.ReadFile(projectPath)
	if err != nil {
		return nil, fmt.Errorf("read project: %w", err)
	}
	project := map[string]any{}
	if err := json.Unmarshal(data, &project); err != nil {
		return nil, fmt.Errorf("invalid project JSON: %w", err)
	}
	if project == nil {
		return nil, fmt.Errorf("project JSON must be an object")
	}
	if project["projectId"] == nil || project["revision"] == nil || project["scenes"] == nil {
		return nil, fmt.Errorf("project JSON is missing required VisualHyper fields")
	}
	if _, ok := numericRevision(project["revision"]); !ok {
		return nil, fmt.Errorf("project revision must be a non-negative integer")
	}
	if _, ok := project["scenes"].([]any); !ok {
		return nil, fmt.Errorf("project scenes must be an array")
	}
	if _, ok := project["captions"].([]any); !ok {
		project["captions"] = []any{}
	}
	if _, ok := project["tracks"].([]any); !ok {
		project["tracks"] = []any{}
	}
	if _, ok := project["assets"].([]any); !ok {
		project["assets"] = []any{}
	}
	if _, ok := project["audio"].([]any); !ok {
		project["audio"] = []any{}
	}
	if _, ok := project["jobs"].([]any); !ok {
		project["jobs"] = []any{}
	}
	if _, ok := project["history"].([]any); !ok {
		project["history"] = []any{}
	}
	if _, ok := project["redoStack"].([]any); !ok {
		project["redoStack"] = []any{}
	}
	return &Server{projectDir: root, project: project, assets: assets}, nil
}

func (s *Server) Start() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.http != nil {
		return s.url, nil
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", s.health)
	mux.HandleFunc("/api/project", s.projectRoute)
	mux.HandleFunc("/api/assets/file/", s.assetFiles)
	mux.HandleFunc("/api/artifact", s.emptyArtifact)
	mux.HandleFunc("/api/workflows", s.emptyWorkflows)
	mux.HandleFunc("/api/style-skills", s.emptyStyleSkills)
	mux.HandleFunc("/api/preview", s.emptyPreview)
	mux.HandleFunc("/api/ai/config", s.emptyAIConfig)
	mux.HandleFunc("/api/events", s.events)
	mux.HandleFunc("/api/operations", s.applyOperations)
	mux.HandleFunc("/api/undo", s.readOnlyOperations)
	mux.HandleFunc("/api/redo", s.readOnlyOperations)
	mux.Handle("/", http.HandlerFunc(s.static))
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	s.http = &http.Server{Handler: mux}
	s.url = "http://" + listener.Addr().String() + "/"
	go func() { _ = s.http.Serve(listener) }()
	return s.url, nil
}

func (s *Server) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.http == nil {
		return nil
	}
	err := s.http.Close()
	s.http = nil
	return err
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
func (s *Server) projectRoute(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(filepath.Join(s.projectDir, "visualhyper.project.json"))
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_READ_FAILED", "error": "project document could not be read"})
		return
	}
	var project map[string]any
	if err := json.Unmarshal(data, &project); err != nil || project == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "project document is invalid"})
		return
	}
	revision, valid := numericRevision(project["revision"])
	currentRevision, currentValid := numericRevision(s.project["revision"])
	if !valid || !currentValid {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "project revision is invalid"})
		return
	}
	if revision != currentRevision {
		if _, ok := project["scenes"].([]any); !ok {
			writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "project scenes are invalid"})
			return
		}
		for _, key := range []string{"captions", "tracks", "assets", "audio", "jobs", "history", "redoStack"} {
			if _, ok := project[key].([]any); !ok {
				project[key] = []any{}
			}
		}
		for _, key := range []string{"captions", "tracks", "assets", "audio", "jobs", "history", "redoStack"} {
			if _, ok := project[key].([]any); !ok {
				project[key] = []any{}
			}
		}
		s.project = project
	}
	writeJSON(w, http.StatusOK, s.project)
}
func (s *Server) assetFiles(w http.ResponseWriter, r *http.Request) {
	name := filepath.Base(r.URL.Path)
	candidate := filepath.Join(s.projectDir, "assets", name)
	info, err := os.Stat(candidate)
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	if contentType := mime.TypeByExtension(filepath.Ext(name)); contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	http.ServeFile(w, r, candidate)
}
func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write([]byte("event: connected\ndata: {}\n\n"))
	if f, ok := w.(http.Flusher); ok {
		f.Flush()
	}
	<-r.Context().Done()
}
func (s *Server) readOnlyOperations(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusNotImplemented, map[string]any{"code": "GO_BACKEND_SLICE_PENDING", "error": "该编辑操作将在 Go 项目状态适配完成后开放；未写入项目。"})
}

func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	if s.assets == nil {
		http.NotFound(w, r)
		return
	}
	pathName := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if pathName == "" || pathName == "." {
		pathName = "index.html"
	}
	if !fs.ValidPath(pathName) {
		http.NotFound(w, r)
		return
	}
	assetPath := path.Join("packages/ui/dist", pathName)
	file, err := fs.ReadFile(s.assets, assetPath)
	if err != nil {
		if strings.HasPrefix(pathName, "api/") || strings.Contains(pathName, ".") {
			http.NotFound(w, r)
			return
		}
		pathName = "index.html"
		file, err = fs.ReadFile(s.assets, "packages/ui/dist/index.html")
	}
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if contentType := mime.TypeByExtension(path.Ext(pathName)); contentType != "" {
		w.Header().Set("Content-Type", contentType)
	} else if path.Ext(pathName) == ".js" {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(file)
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
