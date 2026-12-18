package kanvis

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (s *Server) loadArtifactLocked() (map[string]any, error) {
	data, err := os.ReadFile(filepath.Join(s.projectDir, "visualhyper.artifact.json"))
	if err != nil {
		return nil, err
	}
	artifact := map[string]any{}
	if err := json.Unmarshal(data, &artifact); err != nil || artifact == nil {
		return nil, fmt.Errorf("invalid artifact")
	}
	return artifact, nil
}

func (s *Server) saveArtifactLocked(w http.ResponseWriter, artifact map[string]any) {
	data, err := json.MarshalIndent(artifact, "", "  ")
	if err != nil || atomicWriteFile(s.projectDir, "visualhyper.artifact.json", append(data, '\n')) != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "SAVE_FAILED", "error": "保存时间线修改失败。"})
		return
	}
	artifact["projectDir"] = s.projectDir
	writeJSON(w, http.StatusOK, map[string]any{"artifact": map[string]any{"artifact": artifact, "artifactFile": filepath.Join(s.projectDir, "visualhyper.artifact.json"), "engineProjectDir": s.projectDir, "outputs": []any{}}})
}

func (s *Server) artifactMutation(w http.ResponseWriter, r *http.Request, op string) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	var input struct {
		BaseRevision uint64         `json:"baseRevision"`
		LayerID      string         `json:"layerId"`
		SplitFrame   int            `json:"splitFrame"`
		Layer        map[string]any `json:"layer"`
		Patch        map[string]any `json:"patch"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		writeJSON(w, 400, map[string]any{"code": "INVALID_REQUEST", "error": "图层编辑请求无效。"})
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a, err := s.loadArtifactLocked()
	if err != nil {
		writeJSON(w, 404, map[string]any{"code": "ARTIFACT_NOT_FOUND", "error": "未找到视频时间线。"})
		return
	}
	rev, ok := numericRevision(a["editRevision"])
	if !ok || rev != input.BaseRevision {
		writeJSON(w, 409, map[string]any{"code": "REVISION_CONFLICT", "error": "时间线已修改，请刷新后重试。"})
		return
	}
	layers, ok := a["editableLayers"].([]any)
	if !ok {
		writeJSON(w, 503, map[string]any{"code": "ARTIFACT_INVALID", "error": "时间线图层数据无效。"})
		return
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	find := func(id string) (int, map[string]any) {
		for i, v := range layers {
			if m, ok := v.(map[string]any); ok && m["id"] == id {
				return i, m
			}
		}
		return -1, nil
	}
	switch op {
	case "add":
		if input.Layer == nil || input.Layer["id"] == nil {
			writeJSON(w, 400, map[string]any{"code": "INVALID_LAYER", "error": "新增图层数据无效。"})
			return
		}
		if _, m := find(fmt.Sprint(input.Layer["id"])); m != nil {
			writeJSON(w, 409, map[string]any{"code": "LAYER_EXISTS", "error": "图层标识已存在。"})
			return
		}
		if err := validateLayerObject(input.Layer, a); err != nil {
			writeJSON(w, 400, map[string]any{"code": "INVALID_LAYER", "error": "图层字段无效或超出画布范围。"})
			return
		}
		if err := validateLayerAsset(input.Layer, s.project); err != nil {
			writeJSON(w, 400, map[string]any{"code": "INVALID_LAYER_ASSET", "error": "图层引用的素材不存在或类型不匹配。"})
			return
		}
		layer := map[string]any{}
		for k, v := range input.Layer {
			layer[k] = v
		}
		layer["deleted"] = false
		if layer["allowedEdits"] == nil {
			layer["allowedEdits"] = defaultLayerEdits(fmt.Sprint(layer["kind"]))
		}
		layers = append(layers, layer)
		a["history"], a["redoStack"] = appendArtifactEdit(a, map[string]any{"id": fmt.Sprintf("edit-%d", rev+1), "kind": "add-layer", "layer": layer, "createdAt": now}), []any{}
	case "update":
		idx, layer := find(input.LayerID)
		if idx < 0 || layer == nil {
			writeJSON(w, 404, map[string]any{"code": "LAYER_NOT_FOUND", "error": "未找到图层。"})
			return
		}
		if layer["locked"] == true || layer["deleted"] == true || len(input.Patch) == 0 {
			writeJSON(w, 400, map[string]any{"code": "LAYER_NOT_EDITABLE", "error": "图层已锁定、删除或修改内容为空。"})
			return
		}
		allowed, _ := layer["allowedEdits"].([]any)
		before := map[string]any{}
		for k, v := range input.Patch {
			if !containsValue(allowed, k) || !validLayerValue(k, v) {
				writeJSON(w, 400, map[string]any{"code": "INVALID_LAYER_PATCH", "error": "该图层属性不可编辑或值无效。"})
				return
			}
			before[k] = layer[k]
		}
		for k, v := range input.Patch {
			layer[k] = v
		}
		ed := map[string]any{"id": fmt.Sprintf("edit-%d", rev+1), "kind": "layer", "layerId": input.LayerID, "before": before, "after": input.Patch, "createdAt": now}
		a["history"], a["redoStack"] = appendArtifactEdit(a, ed), []any{}
	case "delete":
		_, layer := find(input.LayerID)
		if layer == nil || layer["deleted"] == true || layer["locked"] == true {
			writeJSON(w, 400, map[string]any{"code": "LAYER_NOT_EDITABLE", "error": "图层不存在、已锁定或已删除。"})
			return
		}
		ed := map[string]any{"id": fmt.Sprintf("edit-%d", rev+1), "kind": "delete-layer", "layerId": input.LayerID, "beforeVisible": layer["visible"], "createdAt": now}
		layer["deleted"], layer["visible"] = true, false
		a["history"], a["redoStack"] = appendArtifactEdit(a, ed), []any{}
	case "split":
		idx, layer := find(input.LayerID)
		if idx < 0 || layer == nil || layer["locked"] == true || layer["deleted"] == true {
			writeJSON(w, 400, map[string]any{"code": "LAYER_NOT_EDITABLE", "error": "图层不存在、已锁定或已删除。"})
			return
		}
		start, sok := layer["startFrame"].(float64)
		duration, dok := layer["durationFrames"].(float64)
		canvas, _ := a["canvas"].(map[string]any)
		canvasDur, _ := canvas["durationFrames"].(float64)
		allowed, _ := layer["allowedEdits"].([]any)
		if !sok || !dok || input.SplitFrame <= int(start) || input.SplitFrame >= int(start+duration) || !containsValue(allowed, "startFrame") || !containsValue(allowed, "durationFrames") {
			writeJSON(w, 400, map[string]any{"code": "INVALID_SPLIT", "error": "分割点必须位于可编辑图层内部。"})
			return
		}
		left := float64(input.SplitFrame) - start
		right := map[string]any{}
		for k, v := range layer {
			right[k] = v
		}
		right["id"] = fmt.Sprintf("%s-split-%d", input.LayerID, rev+1)
		right["sourceLayerId"] = input.LayerID
		right["name"] = fmt.Sprint(layer["name"]) + "（后半段）"
		right["startFrame"] = float64(input.SplitFrame)
		right["durationFrames"] = duration - left
		if right["kind"] == "video" || right["kind"] == "audio" {
			media, _ := layer["mediaStartFrame"].(float64)
			right["mediaStartFrame"] = media + left
		}
		layer["durationFrames"] = left
		if canvasDur > 0 && start+duration > canvasDur {
			writeJSON(w, 400, map[string]any{"code": "INVALID_SPLIT", "error": "图层超出画布时长。"})
			return
		}
		layers = append(layers, nil)
		copy(layers[idx+2:], layers[idx+1:])
		layers[idx+1] = right
		ed := map[string]any{"id": fmt.Sprintf("edit-%d", rev+1), "kind": "split-layer", "layerId": input.LayerID, "rightLayer": right, "leftBeforeDurationFrames": duration, "leftAfterDurationFrames": left, "createdAt": now}
		a["history"], a["redoStack"] = appendArtifactEdit(a, ed), []any{}
	}
	a["editableLayers"] = layers
	a["editRevision"] = rev + 1
	a["status"] = "preview-ready"
	a["updatedAt"] = now
	s.saveArtifactLocked(w, a)
}

func (s *Server) addArtifactLayer(w http.ResponseWriter, r *http.Request) {
	s.artifactMutation(w, r, "add")
}
func (s *Server) updateArtifactLayer(w http.ResponseWriter, r *http.Request) {
	s.artifactMutation(w, r, "update")
}
func (s *Server) splitArtifactLayer(w http.ResponseWriter, r *http.Request) {
	s.artifactMutation(w, r, "split")
}
func (s *Server) deleteArtifactLayer(w http.ResponseWriter, r *http.Request) {
	s.artifactMutation(w, r, "delete")
}

func appendArtifactEdit(a map[string]any, edit map[string]any) []any {
	history, _ := a["history"].([]any)
	return append(history, edit)
}
func containsValue(values []any, want string) bool {
	for _, v := range values {
		if v == want {
			return true
		}
	}
	return false
}
func validLayerValue(key string, value any) bool {
	switch key {
	case "startFrame", "durationFrames", "mediaStartFrame":
		n, ok := value.(float64)
		return ok && n >= 0 && n == math.Trunc(n) && (key != "durationFrames" || n > 0)
	case "x", "y", "rotation":
		n, ok := value.(float64)
		return ok && !math.IsNaN(n) && !math.IsInf(n, 0)
	case "width", "height":
		n, ok := value.(float64)
		return ok && !math.IsNaN(n) && !math.IsInf(n, 0) && n >= 0
	case "opacity", "backgroundOpacity":
		n, ok := value.(float64)
		return ok && !math.IsNaN(n) && !math.IsInf(n, 0) && n >= 0 && n <= 1
	case "visible", "locked", "deleted":
		_, ok := value.(bool)
		return ok
	case "text", "borderRadius", "objectPosition", "componentId":
		text, ok := value.(string)
		return ok && len(text) <= 20_000
	case "objectFit":
		text, ok := value.(string)
		return ok && (text == "contain" || text == "cover" || text == "fill" || text == "none" || text == "scale-down")
	case "textStyle", "effects", "motionProps", "transitionIn", "transitionOut":
		_, ok := value.(map[string]any)
		return ok
	default:
		return false
	}
}

func defaultLayerEdits(kind string) []string {
	out := []string{"startFrame", "durationFrames", "x", "y", "width", "height", "rotation", "opacity", "visible", "locked"}
	if kind == "video" || kind == "audio" {
		out = append(out, "mediaStartFrame")
	}
	if kind == "video" || kind == "image" {
		out = append(out, "objectFit", "objectPosition")
	}
	if kind == "text" || kind == "caption" || kind == "motion-component" {
		out = append(out, "text")
	}
	if kind == "motion-component" {
		out = append(out, "componentId", "motionProps", "backgroundOpacity")
	}
	return out
}
func validateLayerAsset(layer, project map[string]any) error {
	assetID, _ := layer["assetId"].(string)
	kind, _ := layer["kind"].(string)
	needsAsset := kind == "video" || kind == "audio" || kind == "image"
	if !needsAsset && assetID == "" {
		return nil
	}
	if assetID == "" {
		return fmt.Errorf("asset required")
	}
	assets, _ := project["assets"].([]any)
	for _, entry := range assets {
		asset, ok := entry.(map[string]any)
		if !ok || asset["id"] != assetID {
			continue
		}
		if asset["kind"] != kind {
			return fmt.Errorf("asset kind mismatch")
		}
		return nil
	}
	return fmt.Errorf("asset not found")
}

func validateLayerObject(layer, a map[string]any) error {
	allowedKeys := map[string]bool{"id": true, "sourceLayerId": true, "name": true, "kind": true, "assetId": true, "text": true, "textStyle": true, "mediaStartFrame": true, "startFrame": true, "durationFrames": true, "x": true, "y": true, "width": true, "height": true, "rotation": true, "opacity": true, "visible": true, "deleted": true, "locked": true, "transitionIn": true, "transitionOut": true, "effects": true, "borderRadius": true, "objectFit": true, "objectPosition": true, "componentId": true, "motionProps": true, "backgroundOpacity": true, "allowedEdits": true}
	for key, value := range layer {
		if !allowedKeys[key] {
			return fmt.Errorf("unexpected field")
		}
		if key != "id" && key != "kind" && key != "name" && key != "assetId" && key != "text" && key != "textStyle" && key != "transitionIn" && key != "transitionOut" && key != "effects" && key != "borderRadius" && key != "objectFit" && key != "objectPosition" && key != "componentId" && key != "motionProps" && key != "allowedEdits" {
			if !validLayerValue(key, value) {
				return fmt.Errorf("invalid field")
			}
		}
	}
	kind, ok := layer["kind"].(string)
	if !ok || !map[string]bool{"video": true, "audio": true, "image": true, "text": true, "caption": true, "shape": true, "motion-graphic": true, "motion-component": true}[kind] {
		return fmt.Errorf("invalid kind")
	}
	for _, k := range []string{"id", "kind", "startFrame", "durationFrames", "x", "y", "width", "height", "rotation", "opacity", "visible", "locked"} {
		if layer[k] == nil {
			return fmt.Errorf("missing %s", k)
		}
	}
	canvas, _ := a["canvas"].(map[string]any)
	max, _ := canvas["durationFrames"].(float64)
	start, _ := layer["startFrame"].(float64)
	duration, _ := layer["durationFrames"].(float64)
	if max <= 0 || start < 0 || duration <= 0 || start+duration > max {
		return fmt.Errorf("out of canvas")
	}
	return nil
}

func (s *Server) artifactHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", 405)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	a, err := s.loadArtifactLocked()
	if err != nil {
		writeJSON(w, 404, map[string]any{"code": "ARTIFACT_NOT_FOUND", "error": "未找到时间线工件。"})
		return
	}
	rev, ok := numericRevision(a["editRevision"])
	if !ok {
		writeJSON(w, 503, map[string]any{"code": "ARTIFACT_INVALID", "error": "工件版本无效。"})
		return
	}
	undo := strings.HasSuffix(r.URL.Path, "/undo")
	sourceKey, targetKey := "history", "redoStack"
	if !undo {
		sourceKey, targetKey = targetKey, sourceKey
	}
	source, _ := a[sourceKey].([]any)
	if len(source) == 0 {
		writeJSON(w, 409, map[string]any{"code": "NO_HISTORY", "error": "没有可撤销或重做的修改。"})
		return
	}
	edit, _ := source[len(source)-1].(map[string]any)
	layers, _ := a["editableLayers"].([]any)
	layers, applied := applyArtifactHistoryEdit(layers, edit, undo)
	if !applied {
		writeJSON(w, 409, map[string]any{"code": "HISTORY_UNSUPPORTED", "error": "这条历史修改暂不支持撤销。"})
		return
	}
	a["editableLayers"] = layers
	a[sourceKey] = source[:len(source)-1]
	target, _ := a[targetKey].([]any)
	a[targetKey] = append(target, edit)
	a["editRevision"] = rev + 1
	a["status"] = "preview-ready"
	a["updatedAt"] = time.Now().UTC().Format(time.RFC3339Nano)
	s.saveArtifactLocked(w, a)
}
func applyArtifactHistoryEdit(layers []any, e map[string]any, undo bool) ([]any, bool) {
	kind, _ := e["kind"].(string)
	id := fmt.Sprint(e["layerId"])
	find := func() (int, map[string]any) {
		for i, v := range layers {
			if m, ok := v.(map[string]any); ok && m["id"] == id {
				return i, m
			}
		}
		return -1, nil
	}
	switch kind {
	case "layer":
		_, layer := find()
		if layer == nil {
			return layers, false
		}
		key := "after"
		if undo {
			key = "before"
		}
		patch, _ := e[key].(map[string]any)
		for k, v := range patch {
			if v == nil {
				delete(layer, k)
			} else {
				layer[k] = v
			}
		}
		return layers, true
	case "delete-layer":
		_, layer := find()
		if layer == nil {
			return layers, false
		}
		layer["deleted"] = !undo
		visible := false
		if undo {
			visible, _ = e["beforeVisible"].(bool)
		}
		layer["visible"] = visible
		return layers, true
	case "add-layer":
		if undo {
			idx, _ := find()
			if idx < 0 {
				return layers, false
			}
			return append(layers[:idx], layers[idx+1:]...), true
		}
		layer, _ := e["layer"].(map[string]any)
		if layer == nil {
			return layers, false
		}
		return append(layers, layer), true
	case "split-layer":
		idx, left := find()
		right, _ := e["rightLayer"].(map[string]any)
		if left == nil || right == nil {
			return layers, false
		}
		if undo {
			before, _ := e["leftBeforeDurationFrames"].(float64)
			left["durationFrames"] = before
			rid := fmt.Sprint(right["id"])
			for i, v := range layers {
				if m, ok := v.(map[string]any); ok && m["id"] == rid {
					return append(layers[:i], layers[i+1:]...), true
				}
			}
			return layers, false
		}
		after, _ := e["leftAfterDurationFrames"].(float64)
		left["durationFrames"] = after
		layers = append(layers, nil)
		copy(layers[idx+2:], layers[idx+1:])
		layers[idx+1] = right
		return layers, true
	}
	return layers, false
}
