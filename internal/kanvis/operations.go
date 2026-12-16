package kanvis

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func numericRevision(value any) (uint64, bool) {
	switch revision := value.(type) {
	case float64:
		if revision < 0 || revision != math.Trunc(revision) || revision > math.MaxInt64 {
			return 0, false
		}
		return uint64(revision), true
	case uint64:
		return revision, true
	case int:
		if revision < 0 {
			return 0, false
		}
		return uint64(revision), true
	default:
		return 0, false
	}
}

type projectEdit struct {
	BaseRevision uint64                       `json:"baseRevision"`
	Label        string                       `json:"label"`
	Operations   []map[string]json.RawMessage `json:"operations"`
}

func (s *Server) applyOperations(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	var input projectEdit
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil || len(input.Operations) == 0 || len(input.Operations) > 100 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"code": "INVALID_REQUEST", "error": "invalid project edit request"})
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	revision, ok := numericRevision(s.project["revision"])
	if !ok || revision != input.BaseRevision {
		writeJSON(w, http.StatusConflict, map[string]any{"code": "REVISION_CONFLICT", "error": "project revision changed"})
		return
	}
	project, err := applyProjectEdit(s.project, input)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"code": "INVALID_OPERATION", "error": err.Error()})
		return
	}
	data, err := json.Marshal(project)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "ENCODE_FAILED", "error": "project could not be encoded"})
		return
	}
	if err := atomicWriteFile(s.projectDir, "visualhyper.project.json", data); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"code": "SAVE_FAILED", "error": "project save failed"})
		return
	}
	s.project = project
	writeJSON(w, http.StatusOK, s.project)
}

func validateEditableShape(project map[string]any) error {
	scenes, ok := project["scenes"].([]any)
	if !ok {
		return fmt.Errorf("invalid scenes")
	}
	for _, value := range scenes {
		scene, ok := value.(map[string]any)
		if !ok {
			return fmt.Errorf("invalid scene")
		}
		if _, ok := scene["id"].(string); !ok {
			return fmt.Errorf("invalid scene id")
		}
		elements, ok := scene["elements"].([]any)
		if !ok {
			return fmt.Errorf("invalid scene elements")
		}
		for _, value := range elements {
			if _, ok := value.(map[string]any); !ok {
				return fmt.Errorf("invalid element")
			}
		}
	}
	captions, ok := project["captions"].([]any)
	if !ok {
		return fmt.Errorf("invalid captions")
	}
	for _, value := range captions {
		caption, ok := value.(map[string]any)
		if !ok {
			return fmt.Errorf("invalid caption")
		}
		if _, ok := caption["id"].(string); !ok {
			return fmt.Errorf("invalid caption id")
		}
	}
	if _, ok := project["settings"].(map[string]any); !ok {
		return fmt.Errorf("invalid settings")
	}
	if _, ok := project["tracks"].([]any); !ok {
		return fmt.Errorf("invalid tracks")
	}
	return nil
}

func applyProjectEdit(source map[string]any, input projectEdit) (map[string]any, error) {
	data, _ := json.Marshal(source)
	var project map[string]any
	if err := json.Unmarshal(data, &project); err != nil {
		return nil, err
	}
	if err := validateEditableShape(project); err != nil {
		return nil, err
	}
	scenes := project["scenes"].([]any)
	captions := project["captions"].([]any)
	for _, raw := range input.Operations {
		var kind string
		if err := json.Unmarshal(raw["type"], &kind); err != nil {
			return nil, fmt.Errorf("operation type is required")
		}
		switch kind {
		case "scene.move":
			var op struct {
				SceneID string `json:"sceneId"`
				ToIndex int    `json:"toIndex"`
			}
			if err := decodeOperation(raw, &op); err != nil {
				return nil, err
			}
			index := -1
			for i, item := range scenes {
				if item.(map[string]any)["id"] == op.SceneID {
					index = i
					break
				}
			}
			if index < 0 || op.ToIndex < 0 || op.ToIndex >= len(scenes) {
				return nil, fmt.Errorf("scene move target invalid")
			}
			item := scenes[index]
			scenes = append(scenes[:index], scenes[index+1:]...)
			scenes = append(scenes, nil)
			copy(scenes[op.ToIndex+1:], scenes[op.ToIndex:])
			scenes[op.ToIndex] = item
		case "scene.setDuration":
			var op struct {
				SceneID    string  `json:"sceneId"`
				DurationMs float64 `json:"durationMs"`
			}
			if err := decodeOperation(raw, &op); err != nil {
				return nil, err
			}
			if op.DurationMs < 250 || op.DurationMs > 3_600_000 || op.DurationMs != math.Trunc(op.DurationMs) {
				return nil, fmt.Errorf("duration must be an integer between 250 and 3600000 ms")
			}
			found := false
			total := float64(0)
			for _, item := range scenes {
				scene, ok := item.(map[string]any)
				if !ok {
					return nil, fmt.Errorf("invalid scene data")
				}
				duration, ok := scene["durationMs"].(float64)
				if !ok || math.IsNaN(duration) || math.IsInf(duration, 0) {
					return nil, fmt.Errorf("invalid scene duration")
				}
				if scene["id"] == op.SceneID {
					scene["durationMs"] = op.DurationMs
					duration = op.DurationMs
					found = true
				}
				total += duration
			}
			if !found {
				return nil, fmt.Errorf("scene not found")
			}
			settings, ok := project["settings"].(map[string]any)
			if !ok {
				return nil, fmt.Errorf("invalid project settings")
			}
			settings["durationMs"] = total
		case "text.update", "element.updateTransform":
			var op struct {
				ElementID string         `json:"elementId"`
				Text      string         `json:"text"`
				Patch     map[string]any `json:"patch"`
			}
			if err := decodeOperation(raw, &op); err != nil {
				return nil, err
			}
			found := false
			for _, item := range scenes {
				for _, el := range item.(map[string]any)["elements"].([]any) {
					element := el.(map[string]any)
					if element["id"] == op.ElementID {
						if kind == "text.update" {
							if element["type"] != "text" || len(op.Text) > 20_000 {
								return nil, fmt.Errorf("invalid text element update")
							}
							element["text"] = op.Text
						} else {
							if len(op.Patch) == 0 {
								return nil, fmt.Errorf("transform patch is empty")
							}
							for key, value := range op.Patch {
								number, ok := value.(float64)
								if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
									return nil, fmt.Errorf("transform value must be finite number")
								}
								switch key {
								case "x", "y":
								case "width", "height":
									if number <= 0 {
										return nil, fmt.Errorf("transform dimensions must be positive")
									}
								case "scale":
									if number <= 0 || number > 20 {
										return nil, fmt.Errorf("scale out of range")
									}
								case "rotation":
									if number < -3600 || number > 3600 {
										return nil, fmt.Errorf("rotation out of range")
									}
								case "opacity":
									if number < 0 || number > 1 {
										return nil, fmt.Errorf("opacity out of range")
									}
								default:
									return nil, fmt.Errorf("invalid transform field")
								}
								element[key] = value
							}
						}
						found = true
					}
				}
			}
			if !found {
				return nil, fmt.Errorf("element not found")
			}
		case "caption.split", "caption.merge":
			var op struct {
				CaptionID      string  `json:"captionId"`
				RightCaptionID string  `json:"rightCaptionId"`
				SplitMs        float64 `json:"splitMs"`
			}
			if err := decodeOperation(raw, &op); err != nil {
				return nil, err
			}
			leftIndex := -1
			for i, item := range captions {
				caption, ok := item.(map[string]any)
				if !ok {
					return nil, fmt.Errorf("invalid caption data")
				}
				if caption["id"] == op.CaptionID {
					leftIndex = i
				}
			}
			if leftIndex < 0 {
				return nil, fmt.Errorf("caption not found")
			}
			left := captions[leftIndex].(map[string]any)
			leftStart, startOK := left["startMs"].(float64)
			leftEnd, endOK := left["endMs"].(float64)
			if !startOK || !endOK {
				return nil, fmt.Errorf("invalid caption timing")
			}
			if kind == "caption.split" {
				if op.RightCaptionID == "" || op.RightCaptionID == op.CaptionID || op.SplitMs <= leftStart || op.SplitMs >= leftEnd || op.SplitMs != math.Trunc(op.SplitMs) {
					return nil, fmt.Errorf("caption split timing or id invalid")
				}
				for _, item := range captions {
					if item.(map[string]any)["id"] == op.RightCaptionID {
						return nil, fmt.Errorf("caption id already exists")
					}
				}
				rightData, _ := json.Marshal(left)
				var right map[string]any
				if err := json.Unmarshal(rightData, &right); err != nil {
					return nil, err
				}
				right["id"] = op.RightCaptionID
				right["startMs"] = op.SplitMs
				left["endMs"] = op.SplitMs
				captions = append(captions, nil)
				copy(captions[leftIndex+2:], captions[leftIndex+1:])
				captions[leftIndex+1] = right
			} else {
				rightIndex := -1
				for i, item := range captions {
					if item.(map[string]any)["id"] == op.RightCaptionID {
						rightIndex = i
						break
					}
				}
				if rightIndex < 0 {
					return nil, fmt.Errorf("right caption not found")
				}
				right := captions[rightIndex].(map[string]any)
				rightStart, rightStartOK := right["startMs"].(float64)
				rightEnd, rightEndOK := right["endMs"].(float64)
				if !rightStartOK || !rightEndOK || rightStart != leftEnd || rightEnd <= leftEnd {
					return nil, fmt.Errorf("captions are not adjacent")
				}
				left["endMs"] = rightEnd
				captions = append(captions[:rightIndex], captions[rightIndex+1:]...)
			}
		case "caption.restore":
			var restore struct {
				CaptionID string         `json:"captionId"`
				Caption   map[string]any `json:"caption"`
				Index     int            `json:"index"`
			}
			if err := decodeOperation(raw, &restore); err != nil {
				return nil, err
			}
			if restore.Caption == nil || restore.CaptionID == "" || restore.Caption["id"] != restore.CaptionID {
				return nil, fmt.Errorf("caption restore invalid")
			}
			for _, item := range captions {
				if caption, ok := item.(map[string]any); ok && caption["id"] == restore.CaptionID {
					return nil, fmt.Errorf("caption already exists")
				}
			}
			if restore.Index < 0 {
				restore.Index = 0
			}
			if restore.Index > len(captions) {
				restore.Index = len(captions)
			}
			captions = append(captions, nil)
			copy(captions[restore.Index+1:], captions[restore.Index:])
			captions[restore.Index] = restore.Caption
		case "caption.update", "caption.updateTiming", "caption.delete", "caption.updateStyle":
			var op struct {
				CaptionID string         `json:"captionId"`
				Text      string         `json:"text"`
				StartMs   float64        `json:"startMs"`
				EndMs     float64        `json:"endMs"`
				Style     map[string]any `json:"style"`
			}
			if err := decodeOperation(raw, &op); err != nil {
				return nil, err
			}
			index := -1
			for i, item := range captions {
				if item.(map[string]any)["id"] == op.CaptionID {
					index = i
					break
				}
			}
			if index < 0 {
				return nil, fmt.Errorf("caption not found")
			}
			if kind == "caption.delete" {
				captions = append(captions[:index], captions[index+1:]...)
			} else {
				caption := captions[index].(map[string]any)
				if kind == "caption.update" {
					caption["text"] = op.Text
				} else if kind == "caption.updateStyle" {
					caption["style"] = op.Style
				} else {
					settings, settingsOK := project["settings"].(map[string]any)
					duration, durationOK := 0.0, false
					if settingsOK {
						duration, durationOK = settings["durationMs"].(float64)
					}
					if !durationOK || op.StartMs < 0 || op.EndMs <= op.StartMs || op.EndMs > duration || op.StartMs != math.Trunc(op.StartMs) || op.EndMs != math.Trunc(op.EndMs) {
						return nil, fmt.Errorf("caption timing invalid")
					}
					caption["startMs"] = op.StartMs
					caption["endMs"] = op.EndMs
				}
			}
		default:
			return nil, fmt.Errorf("operation %q is not yet supported by Go backend", kind)
		}
	}
	project["scenes"] = scenes
	project["captions"] = captions
	tracks, _ := project["tracks"].([]any)
	for _, raw := range input.Operations {
		var op struct {
			Type           string  `json:"type"`
			CaptionID      string  `json:"captionId"`
			RightCaptionID string  `json:"rightCaptionId"`
			SplitMs        float64 `json:"splitMs"`
		}
		_ = json.Unmarshal(mustJSON(raw), &op)
		if op.Type == "scene.move" {
			var sceneIds []any
			for _, scene := range scenes {
				sceneIds = append(sceneIds, scene.(map[string]any)["id"])
			}
			for _, trackValue := range tracks {
				track := trackValue.(map[string]any)
				if track["kind"] == "scene" {
					track["itemIds"] = sceneIds
				}
			}
		}
		if op.Type == "caption.delete" || op.Type == "caption.restore" || op.Type == "caption.split" || op.Type == "caption.merge" {
			for _, trackValue := range tracks {
				track := trackValue.(map[string]any)
				if track["kind"] != "caption" {
					continue
				}
				ids, _ := track["itemIds"].([]any)
				if op.Type == "caption.restore" {
					var restore struct {
						CaptionID string `json:"captionId"`
						Index     int    `json:"index"`
					}
					_ = json.Unmarshal(mustJSON(raw), &restore)
					index := restore.Index
					if index < 0 {
						index = 0
					}
					if index > len(ids) {
						index = len(ids)
					}
					next := append(ids, nil)
					copy(next[index+1:], next[index:])
					next[index] = restore.CaptionID
					track["itemIds"] = next
				}
				if op.Type == "caption.delete" {
					filtered := ids[:0]
					for _, id := range ids {
						if id != op.CaptionID {
							filtered = append(filtered, id)
						}
					}
					track["itemIds"] = filtered
				}
				if op.Type == "caption.split" {
					for i, id := range ids {
						if id == op.CaptionID {
							next := append(ids, nil)
							copy(next[i+2:], next[i+1:])
							next[i+1] = op.RightCaptionID
							track["itemIds"] = next
							break
						}
					}
				}
				if op.Type == "caption.merge" {
					filtered := ids[:0]
					for _, id := range ids {
						if id != op.RightCaptionID {
							filtered = append(filtered, id)
						}
					}
					track["itemIds"] = filtered
				}
			}
		}
	}
	project["tracks"] = tracks
	project["revision"] = input.BaseRevision + 1
	project["updatedAt"] = time.Now().UTC().Format(time.RFC3339Nano)
	return project, nil
}

func atomicWriteFile(root, name string, data []byte) error {
	file, err := os.CreateTemp(root, ".cutpilot-project-*.tmp")
	if err != nil {
		return err
	}
	temp := file.Name()
	defer os.Remove(temp)
	if _, err := file.Write(data); err != nil {
		_ = file.Close()
		return err
	}
	if err := file.Sync(); err != nil {
		_ = file.Close()
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	if err := os.Rename(temp, filepath.Join(root, name)); err != nil {
		return err
	}
	return nil
}

func mustJSON(value any) []byte { data, _ := json.Marshal(value); return data }

func decodeOperation(raw map[string]json.RawMessage, target any) error {
	data, err := json.Marshal(raw)
	if err != nil {
		return err
	}
	decoder := json.NewDecoder(io.LimitReader(bytes.NewReader(data), 1<<20))
	return decoder.Decode(target)
}
