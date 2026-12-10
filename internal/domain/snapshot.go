package domain

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"sort"
)

// MarshalSnapshot returns the stable JSON representation of a valid canonical
// state. Collection ordering is normalized by ID and source/timeline time; the
// input state is never mutated.
func MarshalSnapshot(state State) ([]byte, error) {
	if err := ValidateState(state); err != nil {
		return nil, err
	}
	canonical := canonicalState(state)
	return json.Marshal(canonical)
}

// ParseSnapshot decodes and validates a project snapshot without accepting
// trailing JSON values, unknown fields, null required fields, or case-variant
// property names.
func ParseSnapshot(data []byte) (State, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	var raw json.RawMessage
	if err := decoder.Decode(&raw); err != nil {
		return State{}, invalid("snapshot", err.Error())
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		if err == nil {
			return State{}, invalid("snapshot", "multiple JSON values")
		}
		return State{}, invalid("snapshot", err.Error())
	}
	if err := validateSnapshotShape(raw); err != nil {
		return State{}, err
	}

	decoder = json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	var state State
	if err := decoder.Decode(&state); err != nil {
		return State{}, invalid("snapshot", err.Error())
	}
	if err := ValidateState(state); err != nil {
		return State{}, err
	}
	return state, nil
}

func validateSnapshotShape(raw json.RawMessage) error {
	fields, err := snapshotObject(raw, "snapshot")
	if err != nil {
		return err
	}
	if err := validateSnapshotFields(fields, "snapshot", []string{
		"schema_version", "assets", "clips", "words", "overlays",
	}, []string{
		"schema_version", "assets", "clips", "words", "overlays",
	}); err != nil {
		return err
	}

	assets, err := snapshotObject(fields["assets"], "assets")
	if err != nil {
		return err
	}
	for key, asset := range assets {
		assetFields, err := snapshotObject(asset, fmt.Sprintf("assets[%q]", key))
		if err != nil {
			return err
		}
		if err := validateSnapshotFields(assetFields, "asset", []string{
			"id", "role", "duration_us",
		}, []string{
			"id", "role", "duration_us", "source_path", "digest",
		}); err != nil {
			return err
		}
	}

	if err := validateSnapshotArray(fields["clips"], "clips", validateSnapshotClip); err != nil {
		return err
	}
	if err := validateSnapshotArray(fields["words"], "words", validateSnapshotWord); err != nil {
		return err
	}
	return validateSnapshotArray(fields["overlays"], "overlays", validateSnapshotOverlay)
}

func validateSnapshotClip(raw json.RawMessage) error {
	fields, err := snapshotObject(raw, "clip")
	if err != nil {
		return err
	}
	if err := validateSnapshotFields(fields, "clip", []string{"id", "asset_id", "source"}, []string{"id", "asset_id", "source"}); err != nil {
		return err
	}
	return validateSnapshotRange(fields["source"], "clip.source")
}

func validateSnapshotWord(raw json.RawMessage) error {
	fields, err := snapshotObject(raw, "word")
	if err != nil {
		return err
	}
	if err := validateSnapshotFields(fields, "word", []string{"id", "source", "text"}, []string{"id", "source", "text"}); err != nil {
		return err
	}
	return validateSnapshotRange(fields["source"], "word.source")
}

func validateSnapshotOverlay(raw json.RawMessage) error {
	fields, err := snapshotObject(raw, "overlay")
	if err != nil {
		return err
	}
	if err := validateSnapshotFields(fields, "overlay", []string{
		"id", "template_id", "lane", "start_us", "duration_us",
	}, []string{
		"id", "template_id", "lane", "start_us", "duration_us", "anchor",
	}); err != nil {
		return err
	}
	if anchor, ok := fields["anchor"]; ok {
		anchorFields, err := snapshotObject(anchor, "overlay.anchor")
		if err != nil {
			return err
		}
		if err := validateSnapshotFields(anchorFields, "overlay.anchor", []string{"word_id", "offset_us"}, []string{"word_id", "offset_us"}); err != nil {
			return err
		}
	}
	return nil
}

func validateSnapshotRange(raw json.RawMessage, name string) error {
	fields, err := snapshotObject(raw, name)
	if err != nil {
		return err
	}
	return validateSnapshotFields(fields, name, []string{"start_us", "end_us"}, []string{"start_us", "end_us"})
}

func validateSnapshotArray(raw json.RawMessage, name string, validate func(json.RawMessage) error) error {
	if isJSONNull(raw) {
		return invalid("snapshot", name+" must not be null")
	}
	var items []json.RawMessage
	if err := json.Unmarshal(raw, &items); err != nil {
		return invalid("snapshot", fmt.Sprintf("%s must be an array: %v", name, err))
	}
	for _, item := range items {
		if err := validate(item); err != nil {
			return err
		}
	}
	return nil
}

func snapshotObject(raw json.RawMessage, name string) (map[string]json.RawMessage, error) {
	if isJSONNull(raw) {
		return nil, invalid("snapshot", name+" must not be null")
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
		if err == nil {
			err = fmt.Errorf("must be an object")
		}
		return nil, invalid("snapshot", fmt.Sprintf("%s must be an object: %v", name, err))
	}
	return fields, nil
}

func validateSnapshotFields(fields map[string]json.RawMessage, name string, required, allowed []string) error {
	for field, value := range fields {
		if isJSONNull(value) {
			return invalid("snapshot", fmt.Sprintf("%s.%s must not be null", name, field))
		}
	}
	for _, field := range required {
		if _, ok := fields[field]; !ok {
			return invalid("snapshot", fmt.Sprintf("%s.%s is required and must not be null", name, field))
		}
	}
	unknown := make([]string, 0)
	for field := range fields {
		if !containsSnapshotField(allowed, field) {
			unknown = append(unknown, field)
		}
	}
	if len(unknown) != 0 {
		sort.Strings(unknown)
		return invalid("snapshot", fmt.Sprintf("unknown field %q in %s", unknown[0], name))
	}
	return nil
}

func containsSnapshotField(fields []string, target string) bool {
	for _, field := range fields {
		if field == target {
			return true
		}
	}
	return false
}

func isJSONNull(raw json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

func canonicalState(state State) State {
	canonical := state.Clone()
	sort.SliceStable(canonical.Clips, func(i, j int) bool {
		left, right := canonical.Clips[i], canonical.Clips[j]
		if left.Source.Start != right.Source.Start {
			return left.Source.Start < right.Source.Start
		}
		if left.Source.End != right.Source.End {
			return left.Source.End < right.Source.End
		}
		return left.ID < right.ID
	})
	sort.SliceStable(canonical.Words, func(i, j int) bool {
		left, right := canonical.Words[i], canonical.Words[j]
		if left.Source.Start != right.Source.Start {
			return left.Source.Start < right.Source.Start
		}
		if left.Source.End != right.Source.End {
			return left.Source.End < right.Source.End
		}
		return left.ID < right.ID
	})
	sort.SliceStable(canonical.Overlays, func(i, j int) bool {
		left, right := canonical.Overlays[i], canonical.Overlays[j]
		if left.StartUS != right.StartUS {
			return left.StartUS < right.StartUS
		}
		if left.Lane != right.Lane {
			return left.Lane < right.Lane
		}
		return left.ID < right.ID
	})
	return canonical
}
