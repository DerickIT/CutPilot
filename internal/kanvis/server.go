package kanvis

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"example.com/cutpilot/internal/media"
	"time"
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

func newProjectID() string {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(id[:])
}

func InitializeProject(projectDir, title string) error {
	if err := os.MkdirAll(projectDir, 0o700); err != nil {
		return fmt.Errorf("无法创建工程目录：%w", err)
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	project := map[string]any{
		"schemaVersion": "0.1", "projectId": "project-" + newProjectID(), "revision": float64(0),
		"status": "planned", "createdAt": now, "updatedAt": now,
		"metadata":  map[string]any{"title": title, "description": ""},
		"source":    map[string]any{"kind": "placeholder", "title": title},
		"settings":  map[string]any{"width": 1920, "height": 1080, "fps": 30, "durationMs": 30000, "style": "short-video"},
		"approvals": map[string]any{"coverApprovedAt": nil, "scriptApprovedAt": nil},
		"assets":    []any{}, "scenes": []any{}, "tracks": []any{}, "captions": []any{}, "audio": []any{},
		"jobs": []any{}, "history": []any{}, "redoStack": []any{},
	}
	projectBytes, err := json.MarshalIndent(project, "", "  ")
	if err != nil {
		return err
	}
	artifact := map[string]any{
		"schemaVersion": "1", "artifactId": "artifact-" + newProjectID(), "workflowId": "manual-editing", "mode": "footage",
		"engine": "hyperframes", "projectDir": projectDir, "sourceRevision": float64(0), "editRevision": float64(0),
		"status": "building", "capabilities": map[string]any{"preview": false, "render": false, "editableParameters": []any{}},
		"canvas":         map[string]any{"width": 1920, "height": 1080, "fps": 30, "durationFrames": 900},
		"editableLayers": []any{}, "outputs": []any{}, "history": []any{}, "redoStack": []any{}, "updatedAt": now,
	}
	artifactBytes, err := json.MarshalIndent(artifact, "", "  ")
	if err != nil {
		return err
	}
	if err := atomicWriteFile(projectDir, "visualhyper.project.json", append(projectBytes, '\n')); err != nil {
		return fmt.Errorf("无法初始化工程：%w", err)
	}
	if err := atomicWriteFile(projectDir, "visualhyper.artifact.json", append(artifactBytes, '\n')); err != nil {
		_ = os.Remove(filepath.Join(projectDir, "visualhyper.project.json"))
		return fmt.Errorf("无法初始化时间线：%w", err)
	}
	return nil
}

func NewServer(assets fs.FS, projectDir string) (*Server, error) {
	root, err := filepath.Abs(projectDir)
	if err != nil {
		return nil, err
	}
	projectPath := filepath.Join(root, "visualhyper.project.json")
	info, err := os.Stat(projectPath)
	if err != nil || !info.Mode().IsRegular() {
		artifactPath := filepath.Join(root, "visualhyper.artifact.json")
		artifactInfo, artifactErr := os.Stat(artifactPath)
		if artifactErr != nil || !artifactInfo.Mode().IsRegular() {
			return nil, fmt.Errorf("需要包含 visualhyper.project.json 或 visualhyper.artifact.json")
		}
		return nil, fmt.Errorf("当前工件目录缺少配套 visualhyper.project.json，不能安全编辑")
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
	mux.HandleFunc("/api/assets", s.assetsRoute)
	mux.HandleFunc("/api/assets/file/", s.assetFiles)
	mux.HandleFunc("/api/assets/file", s.assetFileByID)
	mux.HandleFunc("/api/assets/upload", s.uploadAsset)
	mux.HandleFunc("/api/artifact", s.artifactRoute)
	mux.HandleFunc("/api/artifact/layer", s.updateArtifactLayer)
	mux.HandleFunc("/api/artifact/layers", s.addArtifactLayer)
	mux.HandleFunc("/api/artifact/layer/split", s.splitArtifactLayer)
	mux.HandleFunc("/api/artifact/layer/delete", s.deleteArtifactLayer)
	mux.HandleFunc("/api/artifact/undo", s.artifactHistory)
	mux.HandleFunc("/api/artifact/redo", s.artifactHistory)
	mux.HandleFunc("/api/workflows", s.emptyWorkflows)
	mux.HandleFunc("/api/style-skills", s.emptyStyleSkills)
	mux.HandleFunc("/api/preview", s.emptyPreview)
	mux.HandleFunc("/api/ai/config", s.emptyAIConfig)
	mux.HandleFunc("/api/events", s.events)
	mux.HandleFunc("/api/operations", s.applyOperations)
	mux.HandleFunc("/api/undo", s.projectHistory)
	mux.HandleFunc("/api/redo", s.projectHistory)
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
func (s *Server) artifactRoute(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	artifactPath := filepath.Join(s.projectDir, "visualhyper.artifact.json")
	data, err := os.ReadFile(artifactPath)
	if err != nil {
		if os.IsNotExist(err) {
			writeJSON(w, http.StatusOK, map[string]any{"artifact": nil})
			return
		}
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "ARTIFACT_READ_FAILED", "error": "无法读取时间线工件。"})
		return
	}
	var artifact map[string]any
	if err := json.Unmarshal(data, &artifact); err != nil || artifact == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "ARTIFACT_INVALID", "error": "时间线工件格式无效。"})
		return
	}
	artifact["projectDir"] = s.projectDir
	writeJSON(w, http.StatusOK, map[string]any{"artifact": map[string]any{
		"artifact":         artifact,
		"artifactFile":     artifactPath,
		"engineProjectDir": s.projectDir,
		"outputs":          []any{},
	}})
}

func (s *Server) projectHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	undo := strings.HasSuffix(r.URL.Path, "/undo")
	sourceKey, targetKey := "history", "redoStack"
	if !undo {
		sourceKey, targetKey = targetKey, sourceKey
	}
	entries, _ := s.project[sourceKey].([]any)
	if len(entries) == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"code": "NO_HISTORY", "error": "没有可撤销或重做的工程修改。"})
		return
	}
	entry, ok := entries[len(entries)-1].(map[string]any)
	if !ok {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "工程历史记录格式无效。"})
		return
	}
	operationsField := "inverseOperations"
	if !undo {
		operationsField = "operations"
	}
	rawOps, ok := entry[operationsField].([]any)
	if !ok || len(rawOps) == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"code": "NO_HISTORY", "error": "此工程历史记录不含可执行修改。"})
		return
	}
	operations := make([]map[string]json.RawMessage, 0, len(rawOps))
	for _, value := range rawOps {
		encoded, err := json.Marshal(value)
		if err != nil {
			writeJSON(w, 500, map[string]any{"code": "PROJECT_INVALID", "error": "工程历史记录无效。"})
			return
		}
		raw := map[string]json.RawMessage{}
		if json.Unmarshal(encoded, &raw) != nil {
			writeJSON(w, 500, map[string]any{"code": "PROJECT_INVALID", "error": "工程历史记录无效。"})
			return
		}
		operations = append(operations, raw)
	}
	revision, valid := numericRevision(s.project["revision"])
	if !valid {
		writeJSON(w, 503, map[string]any{"code": "PROJECT_INVALID", "error": "工程版本号无效。"})
		return
	}
	updated, err := applyProjectEdit(s.project, projectEdit{BaseRevision: revision, Operations: operations})
	if err != nil {
		writeJSON(w, 409, map[string]any{"code": "HISTORY_CONFLICT", "error": "无法应用该工程历史修改。"})
		return
	}
	entries, _ = updated[sourceKey].([]any)
	if len(entries) > 0 {
		updated[sourceKey] = entries[:len(entries)-1]
	}
	target, _ := updated[targetKey].([]any)
	updated[targetKey] = append(target, entry)
	data, err := json.Marshal(updated)
	if err != nil || atomicWriteFile(s.projectDir, "visualhyper.project.json", data) != nil {
		writeJSON(w, 500, map[string]any{"code": "SAVE_FAILED", "error": "保存撤销或重做结果失败。"})
		return
	}
	s.project = updated
	writeJSON(w, 200, updated)
}

func (s *Server) projectRoute(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(filepath.Join(s.projectDir, "visualhyper.project.json"))
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_READ_FAILED", "error": "无法读取工程文件。"})
		return
	}
	var project map[string]any
	if err := json.Unmarshal(data, &project); err != nil || project == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "工程文件格式无效。"})
		return
	}
	if _, valid := numericRevision(project["revision"]); !valid {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "工程版本号无效。"})
		return
	}
	if _, ok := project["scenes"].([]any); !ok {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"code": "PROJECT_INVALID", "error": "工程场景数据无效。"})
		return
	}
	for _, key := range []string{"captions", "tracks", "assets", "audio", "jobs", "history", "redoStack"} {
		if _, ok := project[key].([]any); !ok {
			project[key] = []any{}
		}
	}
	s.project = project
	writeJSON(w, http.StatusOK, project)
}
func validateImageAsset(filename, ext string) error {
	file, err := os.Open(filename)
	if err != nil {
		return fmt.Errorf("open image: %w", err)
	}
	defer file.Close()
	if ext == ".webp" {
		var header [12]byte
		if _, err := io.ReadFull(file, header[:]); err != nil || string(header[:4]) != "RIFF" || string(header[8:12]) != "WEBP" {
			return fmt.Errorf("invalid WebP signature")
		}
		return nil
	}
	config, format, err := image.DecodeConfig(file)
	if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width > 32_768 || config.Height > 32_768 ||
		(ext == ".png" && format != "png") || ((ext == ".jpg" || ext == ".jpeg") && format != "jpeg") || (ext == ".gif" && format != "gif") {
		return fmt.Errorf("image format does not match extension or dimensions")
	}
	return nil
}

func resolveProbeExecutable() string {
	if configured := strings.TrimSpace(os.Getenv("CUTPILOT_MEDIA_FFPROBE_PATH")); configured != "" {
		return configured
	}
	if executable, err := os.Executable(); err == nil {
		directory := filepath.Dir(executable)
		name := "ffprobe"
		if runtime.GOOS == "windows" {
			name += ".exe"
		}
		for _, candidate := range []string{filepath.Join(directory, name), filepath.Join(directory, "tools", name)} {
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	if executable, err := exec.LookPath("ffprobe"); err == nil {
		return executable
	}
	return "ffprobe"
}

func (s *Server) uploadAsset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	const maxUpload = 500 << 20
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
	name := r.URL.Query().Get("name")
	kind := r.URL.Query().Get("kind")
	mimeType := r.URL.Query().Get("mime")
	if name == "" || len(name) > 200 || filepath.Base(name) != name || strings.Contains(name, "..") {
		writeJSON(w, 400, map[string]any{"code": "INVALID_ASSET_NAME", "error": "素材文件名无效。"})
		return
	}
	allowed := map[string]map[string]bool{"image": {".png": true, ".jpg": true, ".jpeg": true, ".webp": true, ".gif": true}, "video": {".mp4": true, ".mov": true, ".webm": true, ".m4v": true}, "audio": {".mp3": true, ".wav": true, ".m4a": true, ".aac": true, ".ogg": true, ".flac": true}}
	ext := strings.ToLower(filepath.Ext(name))
	if !allowed[kind][ext] {
		writeJSON(w, 400, map[string]any{"code": "INVALID_ASSET_TYPE", "error": "素材格式与类型不受支持。"})
		return
	}
	if mimeType != "" && mimeType != "application/octet-stream" && !strings.HasPrefix(strings.ToLower(mimeType), kind+"/") && !(kind == "video" && mimeType == "application/quicktime") {
		writeJSON(w, 400, map[string]any{"code": "INVALID_ASSET_MIME", "error": "素材 MIME 类型不匹配。"})
		return
	}
	id := fmt.Sprintf("asset-%s", newProjectID())
	safeName := id + ext
	assetsDir := filepath.Join(s.projectDir, "assets")
	if err := os.MkdirAll(assetsDir, 0o700); err != nil {
		writeJSON(w, 500, map[string]any{"code": "ASSET_WRITE_FAILED", "error": "无法创建素材目录。"})
		return
	}
	tmp, err := os.CreateTemp(assetsDir, ".upload-*.part")
	if err != nil {
		writeJSON(w, 500, map[string]any{"code": "ASSET_WRITE_FAILED", "error": "无法创建素材文件。"})
		return
	}
	temp := tmp.Name()
	defer os.Remove(temp)
	size, err := io.Copy(tmp, r.Body)
	if err != nil || size <= 0 {
		tmp.Close()
		writeJSON(w, 400, map[string]any{"code": "UPLOAD_FAILED", "error": "素材上传失败或文件为空。"})
		return
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		writeJSON(w, 500, map[string]any{"code": "ASSET_WRITE_FAILED", "error": "无法保存素材。"})
		return
	}
	if err := tmp.Close(); err != nil {
		writeJSON(w, 500, map[string]any{"code": "ASSET_WRITE_FAILED", "error": "无法关闭素材文件。"})
		return
	}
	if kind == "image" {
		if err := validateImageAsset(temp, ext); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"code": "INVALID_IMAGE", "error": "图片文件内容无效或与扩展名不匹配。"})
			return
		}
	}
	var durationMS int64
	if kind == "video" || kind == "audio" {
		probe, probeErr := media.NewProbeService(media.ProbeConfig{ExecutablePath: resolveProbeExecutable()})
		if probeErr != nil {
			writeJSON(w, 503, map[string]any{"code": "MEDIA_PROBE_UNAVAILABLE", "error": "本机 ffprobe 不可用，无法验证音视频素材。"})
			return
		}
		result, probeErr := probe.ProbeForAsset(r.Context(), media.ProbeRequest{MediaPath: temp}, kind)
		if probeErr != nil || result.DurationUS <= 0 {
			writeJSON(w, 400, map[string]any{"code": "MEDIA_PROBE_FAILED", "error": "音视频文件无法读取或没有有效时长。"})
			return
		}
		durationMS = (result.DurationUS + 500) / 1000
	}
	target := filepath.Join(assetsDir, safeName)
	if err := os.Rename(temp, target); err != nil {
		writeJSON(w, 500, map[string]any{"code": "ASSET_WRITE_FAILED", "error": "无法登记素材文件。"})
		return
	}
	s.mu.Lock()
	asset := map[string]any{"id": id, "kind": kind, "name": name, "relativePath": filepath.ToSlash(filepath.Join("assets", safeName)), "mimeType": mimeType}
	if durationMS > 0 {
		asset["durationMs"] = durationMS
	}
	assets, _ := s.project["assets"].([]any)
	s.project["assets"] = append(assets, asset)
	data, marshalErr := json.Marshal(s.project)
	writeErr := marshalErr
	if writeErr == nil {
		writeErr = atomicWriteFile(s.projectDir, "visualhyper.project.json", data)
	}
	if writeErr == nil { /* project is committed in memory */
	} else {
		s.project["assets"] = assets
	}
	s.mu.Unlock()
	if writeErr != nil {
		_ = os.Remove(target)
		writeJSON(w, 500, map[string]any{"code": "PROJECT_SAVE_FAILED", "error": "保存素材索引失败。"})
		return
	}
	writeJSON(w, 201, map[string]any{"asset": asset, "sizeBytes": size})
}

func (s *Server) assetFileByID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	id := r.URL.Query().Get("id")
	if id == "" || strings.ContainsAny(id, "/\\\\.\x00") {
		http.NotFound(w, r)
		return
	}
	s.mu.Lock()
	assets, _ := s.project["assets"].([]any)
	var relative string
	for _, value := range assets {
		asset, ok := value.(map[string]any)
		if ok && asset["id"] == id {
			relative, _ = asset["relativePath"].(string)
			break
		}
	}
	s.mu.Unlock()
	if relative == "" {
		http.NotFound(w, r)
		return
	}
	root := filepath.Clean(s.projectDir)
	candidate := filepath.Clean(filepath.Join(root, filepath.FromSlash(relative)))
	rel, err := filepath.Rel(root, candidate)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		http.NotFound(w, r)
		return
	}
	info, err := os.Stat(candidate)
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	if contentType := mime.TypeByExtension(filepath.Ext(candidate)); contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	http.ServeFile(w, r, candidate)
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
	assetPath := pathName
	file, err := fs.ReadFile(s.assets, assetPath)
	if err != nil {
		if strings.HasPrefix(pathName, "api/") || strings.Contains(pathName, ".") {
			http.NotFound(w, r)
			return
		}
		pathName = "index.html"
		file, err = fs.ReadFile(s.assets, "index.html")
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
