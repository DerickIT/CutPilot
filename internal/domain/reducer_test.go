package domain

import (
	"errors"
	"reflect"
	"testing"
)

func validState() State {
	s := NewState()
	s.Assets["a"] = Asset{ID: "a", Role: "source", DurationUS: 1_000}
	s.Words = []Word{
		{ID: "w1", Source: Range{Start: 100, End: 200}, Text: "one"},
		{ID: "w2", Source: Range{Start: 300, End: 400}, Text: "two"},
		{ID: "w3", Source: Range{Start: 500, End: 600}, Text: "three"},
	}
	return s
}

func apply(t *testing.T, state State, op Op) State {
	t.Helper()
	next, _, err := Apply(state, op)
	if err != nil {
		t.Fatal(err)
	}
	return next
}

func TestApplyInverseRoundTrip(t *testing.T) {
	initial := validState()
	state, inverse, err := Apply(initial, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 100, DurationUS: 50,
		Anchor: &Anchor{WordID: "w1", OffsetUS: 0},
	}})
	if err != nil {
		t.Fatal(err)
	}
	restored, _, err := Apply(state, inverse)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(restored, initial) {
		t.Fatalf("round trip mismatch: got %#v want %#v", restored, initial)
	}
}

func TestApplyInvalidLeavesStateAndNestedValuesUnchanged(t *testing.T) {
	initial := validState()
	initial.Overlays = []Overlay{{ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 100, DurationUS: 50, Anchor: &Anchor{WordID: "w1"}}}
	before := initial.Clone()
	_, _, err := Apply(initial, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "o2", TemplateID: "title@1", Lane: "title", StartUS: 125, DurationUS: 25,
	}})
	if err == nil || !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected invalid error, got %v", err)
	}
	if !reflect.DeepEqual(initial, before) {
		t.Fatalf("input mutated: got %#v want %#v", initial, before)
	}
}

func TestWordDeleteReanchorsToNextThenPrevious(t *testing.T) {
	state := validState()
	state = apply(t, state, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "next", TemplateID: "title@1", Lane: "title", StartUS: 110, DurationUS: 20,
		Anchor: &Anchor{WordID: "w1", OffsetUS: 10},
	}})
	state = apply(t, state, Op{Kind: OpDeleteSourceRange, Source: Range{Start: 90, End: 210}})
	if state.Overlays[0].Anchor.WordID != "w2" || state.Overlays[0].StartUS != 310 {
		t.Fatalf("expected next anchor: %#v", state.Overlays[0])
	}

	previous := validState()
	previous = apply(t, previous, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "previous", TemplateID: "title@1", Lane: "title", StartUS: 510, DurationUS: 20,
		Anchor: &Anchor{WordID: "w3", OffsetUS: 10},
	}})
	previous = apply(t, previous, Op{Kind: OpDeleteSourceRange, Source: Range{Start: 490, End: 610}})
	if previous.Overlays[0].Anchor.WordID != "w2" || previous.Overlays[0].StartUS != 310 {
		t.Fatalf("expected previous anchor: %#v", previous.Overlays[0])
	}
}

func TestDeleteAllAnchoredWordsRemovesAnchor(t *testing.T) {
	state := validState()
	state = apply(t, state, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 500, DurationUS: 20,
		Anchor: &Anchor{WordID: "w3"},
	}})
	state = apply(t, state, Op{Kind: OpSetTranscript, Words: nil})
	if state.Overlays[0].Anchor != nil {
		t.Fatalf("expected anchor removal: %#v", state.Overlays[0])
	}
}

func TestDeleteLastAnchoredWordReanchorsToPrevious(t *testing.T) {
	state := validState()
	state = apply(t, state, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 500, DurationUS: 20,
		Anchor: &Anchor{WordID: "w3"},
	}})
	state = apply(t, state, Op{Kind: OpRemoveWord, WordID: "w3"})
	if state.Overlays[0].Anchor == nil || state.Overlays[0].Anchor.WordID != "w2" {
		t.Fatalf("expected previous anchor: %#v", state.Overlays[0])
	}
}

func TestTurnIsAtomicAndInverseIsReverseOrder(t *testing.T) {
	initial := validState()
	turn := Turn{ID: "turn-1", Ops: []Op{
		{Kind: OpAddClip, Clip: &Clip{ID: "c1", AssetID: "a", Source: Range{Start: 0, End: 100}}},
		{Kind: OpAddOverlay, Overlay: &Overlay{ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 0, DurationUS: 20}},
	}}
	state, inverse, err := ApplyTurn(initial, turn)
	if err != nil {
		t.Fatal(err)
	}
	if len(inverse.Ops) != 2 || inverse.Ops[0].Kind != OpRemoveOverlay || inverse.Ops[1].Kind != OpRemoveClip {
		t.Fatalf("unexpected inverse order: %#v", inverse.Ops)
	}
	restored, err := inverse.ApplyInverse(state)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(restored, initial) {
		t.Fatalf("turn inverse mismatch: got %#v want %#v", restored, initial)
	}

	bad := Turn{ID: "turn-2", Ops: []Op{
		{Kind: OpAddClip, Clip: &Clip{ID: "c2", AssetID: "a", Source: Range{Start: 100, End: 200}}},
		{Kind: OpAddClip, Clip: &Clip{ID: "c2", AssetID: "a", Source: Range{Start: 200, End: 300}}},
	}}
	unchanged, _, err := ApplyTurn(initial, bad)
	if err == nil || !reflect.DeepEqual(unchanged, initial) {
		t.Fatalf("failed turn was not atomic: state=%#v err=%v", unchanged, err)
	}
}

func TestEditWordRejectsEmptyTextWithoutMutatingState(t *testing.T) {
	initial := validState()
	for _, text := range []string{"", "   ", "\t\n"} {
		before := initial.Clone()
		state, _, err := Apply(initial, Op{Kind: OpEditWord, WordID: "w1", Text: text})
		if err == nil || !errors.Is(err, ErrInvalid) {
			t.Errorf("text %q: expected invalid error, got %v", text, err)
		}
		if !reflect.DeepEqual(state, initial) || !reflect.DeepEqual(initial, before) {
			t.Errorf("text %q: invalid edit mutated state", text)
		}
	}
}

func TestValidationBoundaries(t *testing.T) {
	cases := []Op{
		{Kind: OpAddAsset, Asset: &Asset{ID: "", DurationUS: 1}},
		{Kind: OpAddAsset, Asset: &Asset{ID: "x", DurationUS: 0}},
		{Kind: OpAddClip, Clip: &Clip{ID: "c", AssetID: "missing", Source: Range{Start: 0, End: 1}}},
		{Kind: OpDeleteSourceRange, Source: Range{Start: 2, End: 2}},
		{Kind: OpEditWord, WordID: "missing", Text: "x"},
	}
	for _, op := range cases {
		if _, _, err := Apply(validState(), op); err == nil {
			t.Errorf("accepted invalid op %#v", op)
		}
	}
	max := US(^uint64(0) >> 1)
	if _, _, err := Apply(validState(), Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "overflow", TemplateID: "t", Lane: "l", StartUS: max, DurationUS: 1,
	}}); err == nil {
		t.Fatal("accepted overflowing overlay")
	}
}

func TestAnchoredOverlayStartMustMatchWord(t *testing.T) {
	if _, _, err := Apply(validState(), Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "bad", TemplateID: "title@1", Lane: "title", StartUS: 900, DurationUS: 20,
		Anchor: &Anchor{WordID: "w1"},
	}}); err == nil {
		t.Fatal("accepted an anchored overlay with a mismatched start")
	}
}

func TestTranscriptReplacementReanchorsInsideOldWord(t *testing.T) {
	state := validState()
	state = apply(t, state, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 100, DurationUS: 20,
		Anchor: &Anchor{WordID: "w1"},
	}})
	state = apply(t, state, Op{Kind: OpSetTranscript, Words: []Word{
		{ID: "replacement", Source: Range{Start: 150, End: 160}, Text: "new"},
	}})
	if state.Overlays[0].Anchor == nil || state.Overlays[0].Anchor.WordID != "replacement" || state.Overlays[0].StartUS != 150 {
		t.Fatalf("expected replacement anchor: %#v", state.Overlays[0])
	}
}

func TestRemoveInversePreservesCollectionOrder(t *testing.T) {
	state := validState()
	state = apply(t, state, Op{Kind: OpAddClip, Clip: &Clip{ID: "c1", AssetID: "a", Source: Range{Start: 0, End: 100}}})
	state = apply(t, state, Op{Kind: OpAddClip, Clip: &Clip{ID: "c2", AssetID: "a", Source: Range{Start: 100, End: 200}}})
	removed, inverse, err := Apply(state, Op{Kind: OpRemoveClip, ID: "c1"})
	if err != nil {
		t.Fatal(err)
	}
	restored, _, err := Apply(removed, inverse)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(restored, state) {
		t.Fatalf("clip order was not restored: got %#v want %#v", restored.Clips, state.Clips)
	}
}

func TestRemoveOverlayInversePreservesCollectionOrder(t *testing.T) {
	state := validState()
	state = apply(t, state, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "o1", TemplateID: "title@1", Lane: "title", StartUS: 0, DurationUS: 20,
	}})
	state = apply(t, state, Op{Kind: OpAddOverlay, Overlay: &Overlay{
		ID: "o2", TemplateID: "title@1", Lane: "title", StartUS: 20, DurationUS: 20,
	}})
	removed, inverse, err := Apply(state, Op{Kind: OpRemoveOverlay, ID: "o1"})
	if err != nil {
		t.Fatal(err)
	}
	restored, _, err := Apply(removed, inverse)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(restored, state) {
		t.Fatalf("overlay order was not restored: got %#v want %#v", restored.Overlays, state.Overlays)
	}
}

func TestEmptyTurnValidatesInput(t *testing.T) {
	invalidState := State{SchemaVersion: SchemaVersion}
	if _, _, err := ApplyTurn(invalidState, Turn{ID: "empty"}); err == nil {
		t.Fatal("empty turn accepted invalid input state")
	}
}
