package domain

import (
	"bytes"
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
}

func TestParseSnapshotRejectsUnknownAndInvalidFields(t *testing.T) {
	if _, err := ParseSnapshot([]byte(`{"schema_version":1,"assets":{},"clips":[],"words":[],"overlays":[],"unknown":true}`)); err == nil {
		t.Fatal("accepted unknown snapshot field")
	}
	if _, err := ParseSnapshot([]byte(`{"schema_version":1,"assets":{},"clips":[],"words":[],"overlays":null}`)); err == nil {
		t.Fatal("accepted null overlays collection")
	}
}

func TestParseSnapshotRejectsNullRequiredFields(t *testing.T) {
	data, err := MarshalSnapshot(snapshotFixture(false))
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		old  string
		new  string
	}{
		{name: "schema version", old: `"schema_version":1`, new: `"schema_version":null`},
		{name: "assets collection", old: `"assets":{`, new: `"assets":null`},
		{name: "clips collection", old: `"clips":[`, new: `"clips":null`},
		{name: "words collection", old: `"words":[`, new: `"words":null`},
		{name: "overlays collection", old: `"overlays":[`, new: `"overlays":null`},
		{name: "asset id", old: `"id":"a"`, new: `"id":null`},
		{name: "clip source", old: `"source":{"start_us":100`, new: `"source":null`},
		{name: "word text", old: `"text":"one"`, new: `"text":null`},
		{name: "overlay anchor", old: `"anchor":{"word_id"`, new: `"anchor":null`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			input := bytes.Replace(data, []byte(tc.old), []byte(tc.new), 1)
			if bytes.Equal(input, data) {
				t.Fatalf("test input did not replace %q", tc.old)
			}
			if _, err := ParseSnapshot(input); err == nil {
				t.Fatalf("accepted null required field %s", tc.name)
			}
		})
	}
}

func TestParseSnapshotRejectsCaseVariantProperty(t *testing.T) {
	data, err := MarshalSnapshot(snapshotFixture(false))
	if err != nil {
		t.Fatal(err)
	}
	data = append(append([]byte(nil), bytes.TrimSuffix(data, []byte("}"))...), []byte(`,"Assets":{}}`)...)
	if _, err := ParseSnapshot(data); err == nil {
		t.Fatal("accepted case-variant property name")
	}
}

func TestParseSnapshotRejectsMismatchedAssetMapKey(t *testing.T) {
	data := []byte(`{"schema_version":1,"assets":{"map-key":{"id":"asset-id","role":"video","duration_us":1000}},"clips":[],"words":[],"overlays":[]}`)
	err, ok := func() (error, bool) {
		err := error(nil)
		_, err = ParseSnapshot(data)
		validationErr, ok := err.(*ValidationError)
		return err, ok && validationErr.Code == "asset_id"
	}()
	if err == nil || !ok {
		t.Fatalf("mismatched asset key was not rejected with asset_id validation: %v", err)
	}
}
