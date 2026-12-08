package domain

import (
	"bytes"
	"encoding/json"
	"io"
	"sort"
)

// MarshalSnapshot returns the stable JSON representation of the current domain
// State. This is intentionally limited to the fields in the current
// project.schema.json starter subset (schema_version 1); it is not the future
// complete canonical project schema. Collection ordering is normalized by ID
// and source time; the input state is never mutated.
func MarshalSnapshot(state State) ([]byte, error) {
	if err := ValidateState(state); err != nil {
		return nil, err
	}
	canonical := canonicalState(state)
	return json.Marshal(canonical)
}

// ParseSnapshot decodes and validates the current schema v1 starter-subset
// snapshot without accepting trailing JSON values or unknown fields. Schema
// migration and the complete project snapshot contract belong to a later RFC.
func ParseSnapshot(data []byte) (State, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var state State
	if err := decoder.Decode(&state); err != nil {
		return State{}, invalid("snapshot", err.Error())
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		if err == nil {
			return State{}, invalid("snapshot", "multiple JSON values")
		}
		return State{}, invalid("snapshot", err.Error())
	}
	if err := ValidateState(state); err != nil {
		return State{}, err
	}
	return state, nil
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
