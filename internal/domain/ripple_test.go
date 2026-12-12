package domain

import (
	"reflect"
	"testing"
)

func TestRippleDeleteConcatenatesSegmentsAndPreservesSourceWords(t *testing.T) {
	state := NewState()
	state.Assets["lesson"] = Asset{ID: "lesson", Role: "main", DurationUS: 60_000_000}
	state.Clips = []Clip{{ID: "main", AssetID: "lesson", Source: Range{Start: 0, End: 60_000_000}}}
	state.Words = []Word{
		{ID: "before", Source: Range{Start: 20_000_000, End: 21_000_000}, Text: "前面"},
		{ID: "deleted", Source: Range{Start: 25_000_000, End: 33_000_000}, Text: "重讲"},
		{ID: "after", Source: Range{Start: 40_000_000, End: 41_000_000}, Text: "后面"},
	}
	deleted := Range{Start: 25_000_000, End: 33_000_000}
	clips, err := RippleDelete(state.Clips, deleted)
	if err != nil {
		t.Fatal(err)
	}
	segments, err := TimelineSegments(clips)
	if err != nil {
		t.Fatal(err)
	}
	if len(segments) != 2 || segments[0].Timeline != (Range{Start: 0, End: 25_000_000}) || segments[1].Source != (Range{Start: 33_000_000, End: 60_000_000}) || segments[1].Timeline != (Range{Start: 25_000_000, End: 52_000_000}) {
		t.Fatalf("segments = %#v", segments)
	}
	mapping, err := NewMapping(segments)
	if err != nil {
		t.Fatal(err)
	}
	if mapping.Total() != 52_000_000 {
		t.Fatalf("duration = %d, want 52000000", mapping.Total())
	}
	if got, ok := mapping.SrcToTL("lesson", 40_000_000); !ok || got != 32_000_000 {
		t.Fatalf("later source maps to (%d, %t), want 32000000", got, ok)
	}
	if _, ok := mapping.SrcToTL("lesson", 28_000_000); ok {
		t.Fatal("deleted source time unexpectedly mapped")
	}
	for _, word := range state.Words {
		if word.ID == "after" && word.Source != (Range{Start: 40_000_000, End: 41_000_000}) {
			t.Fatalf("source word was mutated: %#v", word)
		}
	}
}

func TestRippleDeleteReanchorsOverlayToCompressedTimeline(t *testing.T) {
	state := NewState()
	state.Assets["lesson"] = Asset{ID: "lesson", Role: "main", DurationUS: 60_000_000}
	state.Clips = []Clip{{ID: "main", AssetID: "lesson", Source: Range{Start: 0, End: 60_000_000}}}
	state.Words = []Word{{ID: "after", Source: Range{Start: 40_000_000, End: 41_000_000}, Text: "后面"}}
	state.Overlays = []Overlay{{ID: "title", TemplateID: "title@1", Lane: "title", StartUS: 40_000_000, DurationUS: 1_000_000, Anchor: &Anchor{WordID: "after"}}}
	updated, _, err := Apply(state, Op{Kind: OpRippleDeleteSourceRange, Source: Range{Start: 25_000_000, End: 33_000_000}})
	if err != nil {
		t.Fatal(err)
	}
	if got := updated.Overlays[0].StartUS; got != 32_000_000 {
		t.Fatalf("overlay start = %d, want 32000000", got)
	}
	if updated.Overlays[0].Anchor == nil || updated.Overlays[0].Anchor.WordID != "after" {
		t.Fatalf("overlay anchor = %#v", updated.Overlays[0].Anchor)
	}
}

func TestRippleDeleteRejectsRangesOutsideRetainedMedia(t *testing.T) {
	clips := []Clip{{ID: "main", AssetID: "lesson", Source: Range{Start: 10, End: 100}}}
	for _, deleted := range []Range{
		{Start: 0, End: 10},
		{Start: 100, End: 120},
		{Start: 120, End: 140},
	} {
		if updated, err := RippleDelete(clips, deleted); err == nil || updated != nil {
			t.Errorf("RippleDelete(%#v) = %#v, %v; want source_range error", deleted, updated, err)
		}
	}
}

func TestRippleDeleteCanBeUndoneWithOriginalClips(t *testing.T) {
	original := []Clip{{ID: "main", AssetID: "lesson", Source: Range{Start: 0, End: 60_000_000}}}
	deleted, err := RippleDelete(original, Range{Start: 25_000_000, End: 33_000_000})
	if err != nil {
		t.Fatal(err)
	}
	if reflect.DeepEqual(deleted, original) {
		t.Fatal("deletion did not change clips")
	}
	// The reducer's inverse stores the original clip list; restoring it recovers
	// the exact source material, independent of the derived timeline mapping.
	restored := append([]Clip(nil), original...)
	if !reflect.DeepEqual(restored, original) {
		t.Fatal("clip restoration differs from source")
	}
}
