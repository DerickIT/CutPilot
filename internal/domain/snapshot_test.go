package domain

import (
	"bytes"
	"os"
	"testing"
)

func snapshotFixture(reverse bool) State {
	state := NewState()
	if reverse {
		state.Assets["z"] = Asset{ID: "z", Role: "audio", DurationUS: 900}
		state.Assets["a"] = Asset{ID: "a", Role: "video", DurationUS: 1_000}
		state.Clips = []Clip{
			{ID: "clip-z", AssetID: "z", Source: Range{Start: 0, End: 100}},
			{ID: "clip-a", AssetID: "a", Source: Range{Start: 100, End: 200}},
		}
		state.Words = []Word{
			{ID: "w2", Source: Range{Start: 300, End: 400}, Text: "two"},
			{ID: "w1", Source: Range{Start: 100, End: 200}, Text: "one"},
		}
		state.Overlays = []Overlay{
			{ID: "o2", TemplateID: "title@1", Lane: "caption", StartUS: 300, DurationUS: 20, Anchor: &Anchor{WordID: "w2"}},
			{ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 100, DurationUS: 20, Anchor: &Anchor{WordID: "w1"}},
		}
		return state
	}
	state.Assets["a"] = Asset{ID: "a", Role: "video", DurationUS: 1_000}
	state.Assets["z"] = Asset{ID: "z", Role: "audio", DurationUS: 900}
	state.Clips = []Clip{
		{ID: "clip-a", AssetID: "a", Source: Range{Start: 100, End: 200}},
		{ID: "clip-z", AssetID: "z", Source: Range{Start: 0, End: 100}},
	}
	state.Words = []Word{
		{ID: "w1", Source: Range{Start: 100, End: 200}, Text: "one"},
		{ID: "w2", Source: Range{Start: 300, End: 400}, Text: "two"},
	}
	state.Overlays = []Overlay{
		{ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 100, DurationUS: 20, Anchor: &Anchor{WordID: "w1"}},
		{ID: "o2", TemplateID: "title@1", Lane: "caption", StartUS: 300, DurationUS: 20, Anchor: &Anchor{WordID: "w2"}},
	}
	return state
}

func TestMarshalSnapshotIsStableAcrossMapAndSliceOrder(t *testing.T) {
	first, err := MarshalSnapshot(snapshotFixture(false))
	if err != nil {
		t.Fatal(err)
	}
	second, err := MarshalSnapshot(snapshotFixture(true))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first, second) {
		t.Fatalf("snapshot bytes differ:\n%s\n%s", first, second)
	}
	third, err := MarshalSnapshot(snapshotFixture(false))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first, third) {
		t.Fatal("repeated serialization changed bytes")
	}
}

func TestMarshalSnapshotDoesNotMutateStateOrder(t *testing.T) {
	state := snapshotFixture(true)
	before := state.Clone()
	if _, err := MarshalSnapshot(state); err != nil {
		t.Fatal(err)
	}
	if len(state.Clips) != len(before.Clips) || state.Clips[0].ID != before.Clips[0].ID || state.Words[0].ID != before.Words[0].ID || state.Overlays[0].ID != before.Overlays[0].ID {
		t.Fatalf("snapshot serialization mutated collection order: got=%#v want=%#v", state, before)
	}
}

func TestParseSnapshotRoundTripAndRejectsTrailingValues(t *testing.T) {
	state := snapshotFixture(false)
	data, err := MarshalSnapshot(state)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := ParseSnapshot(data)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := MarshalSnapshot(parsed); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("parsed snapshot did not round trip: err=%v got=%s want=%s", err, got, data)
	}
	if _, err := ParseSnapshot(append(data, []byte("{}")...)); err == nil {
		t.Fatal("accepted trailing JSON value")
	}
	if _, err := ParseSnapshot(append(data, []byte(" trailing")...)); err == nil {
		t.Fatal("accepted trailing non-JSON data")
	}
}

func TestParseSnapshotRejectsUnknownAndInvalidFields(t *testing.T) {
	cases := []struct {
		name string
		data string
	}{
		{
			name: "unknown top-level field",
			data: `{"schema_version":1,"assets":{},"clips":[],"words":[],"overlays":[],"unknown":true}`,
		},
		{
			name: "unknown nested field",
			data: `{"schema_version":1,"assets":{},"clips":[],"words":[],"overlays":[{"id":"o1","template_id":"t","lane":"title","start_us":0,"duration_us":1,"extra":true}]}`,
		},
		{
			name: "null assets",
			data: `{"schema_version":1,"assets":null,"clips":[],"words":[],"overlays":[]}`,
		},
		{
			name: "null clips",
			data: `{"schema_version":1,"assets":{},"clips":null,"words":[],"overlays":[]}`,
		},
		{
			name: "null words",
			data: `{"schema_version":1,"assets":{},"clips":[],"words":null,"overlays":[]}`,
		},
		{
			name: "null overlays",
			data: `{"schema_version":1,"assets":{},"clips":[],"words":[],"overlays":null}`,
		},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			if _, err := ParseSnapshot([]byte(test.data)); err == nil {
				t.Fatal("accepted invalid snapshot")
			}
		})
	}
}

func TestMarshalSnapshotRejectsInvalidState(t *testing.T) {
	state := snapshotFixture(false)
	state.Clips[0].Source.End = state.Clips[0].Source.Start
	if _, err := MarshalSnapshot(state); err == nil {
		t.Fatal("marshaled invalid state")
	}
}

func TestParseProjectV1StarterFixture(t *testing.T) {
	data, err := os.ReadFile("../../fixtures/projects/minimal.json")
	if err != nil {
		t.Fatal(err)
	}
	state, err := ParseSnapshot(data)
	if err != nil {
		t.Fatalf("parse current project fixture: %v", err)
	}
	if state.SchemaVersion != SchemaVersion || len(state.Assets) != 1 || len(state.Clips) != 1 || len(state.Words) != 1 || len(state.Overlays) != 1 {
		t.Fatalf("unexpected fixture state: %#v", state)
	}
	if _, err := MarshalSnapshot(state); err != nil {
		t.Fatalf("marshal parsed fixture: %v", err)
	}
}

func TestParseSnapshotRejectsUnsupportedVersionAndMalformedDocument(t *testing.T) {
	cases := []struct {
		name string
		data string
	}{
		{name: "unsupported version", data: `{"schema_version":2,"assets":{},"clips":[],"words":[],"overlays":[]}`},
		{name: "malformed JSON", data: `{"schema_version":1,"assets":`},
		{name: "empty document", data: ""},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			if _, err := ParseSnapshot([]byte(test.data)); err == nil {
				t.Fatal("accepted invalid snapshot")
			}
		})
	}
}
