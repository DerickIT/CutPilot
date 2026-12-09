package domain

import (
	"math"
	"testing"
)

func TestNewMappingValidation(t *testing.T) {
	valid := Segment{AssetID: "asset", Source: Range{Start: 0, End: 10}, Timeline: Range{Start: 0, End: 10}}
	tests := []struct {
		name     string
		segments []Segment
	}{
		{name: "empty asset id", segments: []Segment{{Source: valid.Source, Timeline: valid.Timeline}}},
		{name: "invalid source range", segments: []Segment{{AssetID: "asset", Source: Range{Start: -1, End: 10}, Timeline: valid.Timeline}}},
		{name: "invalid timeline range", segments: []Segment{{AssetID: "asset", Source: valid.Source, Timeline: Range{Start: 10, End: 10}}}},
		{name: "duration mismatch", segments: []Segment{{AssetID: "asset", Source: valid.Source, Timeline: Range{Start: 0, End: 9}}}},
		{name: "source overlap", segments: []Segment{
			valid,
			{AssetID: "asset", Source: Range{Start: 9, End: 20}, Timeline: Range{Start: 10, End: 21}},
		}},
		{name: "timeline overlap", segments: []Segment{
			valid,
			{AssetID: "other", Source: Range{Start: 0, End: 10}, Timeline: Range{Start: 9, End: 19}},
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if _, err := NewMapping(test.segments); err == nil {
				t.Fatal("NewMapping accepted invalid segments")
			}
		})
	}

	if _, err := NewMapping([]Segment{
		valid,
		{AssetID: "other", Source: Range{Start: 0, End: 10}, Timeline: Range{Start: 10, End: 20}},
	}); err != nil {
		t.Fatalf("different assets may reuse source intervals: %v", err)
	}
}

func TestMappingBoundariesAndGaps(t *testing.T) {
	mapping := mustMapping(t, []Segment{
		{AssetID: "asset", Source: Range{Start: 100, End: 200}, Timeline: Range{Start: 0, End: 100}},
		{AssetID: "asset", Source: Range{Start: 300, End: 400}, Timeline: Range{Start: 200, End: 300}},
		{AssetID: "other", Source: Range{Start: 0, End: 50}, Timeline: Range{Start: 400, End: 450}},
	})

	for _, test := range []struct {
		name  string
		asset string
		src   US
		want  US
		ok    bool
	}{
		{name: "source start", asset: "asset", src: 100, want: 0, ok: true},
		{name: "source interior", asset: "asset", src: 157, want: 57, ok: true},
		{name: "source end excluded", asset: "asset", src: 200},
		{name: "source gap", asset: "asset", src: 250},
		{name: "unknown asset", asset: "missing", src: 100},
		{name: "negative source", asset: "asset", src: -1},
	} {
		t.Run(test.name, func(t *testing.T) {
			got, ok := mapping.SrcToTL(test.asset, test.src)
			if got != test.want || ok != test.ok {
				t.Fatalf("SrcToTL(%q, %d) = (%d, %t), want (%d, %t)", test.asset, test.src, got, ok, test.want, test.ok)
			}
		})
	}

	for _, test := range []struct {
		name  string
		tl    US
		asset string
		src   US
		ok    bool
	}{
		{name: "timeline start", tl: 0, asset: "asset", src: 100, ok: true},
		{name: "timeline interior", tl: 257, asset: "asset", src: 357, ok: true},
		{name: "timeline end excluded", tl: 100},
		{name: "timeline gap", tl: 150},
		{name: "negative timeline", tl: -1},
	} {
		t.Run(test.name, func(t *testing.T) {
			asset, src, ok := mapping.TLToSrc(test.tl)
			if asset != test.asset || src != test.src || ok != test.ok {
				t.Fatalf("TLToSrc(%d) = (%q, %d, %t), want (%q, %d, %t)", test.tl, asset, src, ok, test.asset, test.src, test.ok)
			}
		})
	}
}

func TestMappingAdjacentTimelineSegmentsAreDeterministic(t *testing.T) {
	mapping := mustMapping(t, []Segment{
		{AssetID: "first", Source: Range{Start: 100, End: 110}, Timeline: Range{Start: 0, End: 10}},
		{AssetID: "second", Source: Range{Start: 200, End: 210}, Timeline: Range{Start: 10, End: 20}},
	})
	if asset, src, ok := mapping.TLToSrc(10); !ok || asset != "second" || src != 200 {
		t.Fatalf("TLToSrc at adjacent boundary = (%q, %d, %t)", asset, src, ok)
	}
}

func TestMappingMaxIntAndTotal(t *testing.T) {
	max := US(math.MaxInt64)
	mapping := mustMapping(t, []Segment{
		{AssetID: "asset", Source: Range{Start: max - 2, End: max}, Timeline: Range{Start: max - 2, End: max}},
	})
	if got, ok := mapping.SrcToTL("asset", max-1); !ok || got != max-1 {
		t.Fatalf("SrcToTL near max = (%d, %t)", got, ok)
	}
	if asset, src, ok := mapping.TLToSrc(max - 1); !ok || asset != "asset" || src != max-1 {
		t.Fatalf("TLToSrc near max = (%q, %d, %t)", asset, src, ok)
	}
	if _, ok := mapping.SrcToTL("asset", max); ok {
		t.Fatal("source end boundary mapped at max int")
	}
	if mapping.Total() != max {
		t.Fatalf("Total() = %d, want %d", mapping.Total(), max)
	}
}

func TestMappingCopiesInput(t *testing.T) {
	segments := []Segment{{AssetID: "asset", Source: Range{Start: 10, End: 20}, Timeline: Range{Start: 30, End: 40}}}
	mapping := mustMapping(t, segments)
	segments[0].AssetID = "changed"
	segments[0].Source.Start = 0
	segments[0].Timeline.Start = 0
	if got, ok := mapping.SrcToTL("asset", 10); !ok || got != 30 {
		t.Fatalf("mapping changed after input mutation: (%d, %t)", got, ok)
	}
}

func mustMapping(t *testing.T, segments []Segment) *Mapping {
	t.Helper()
	mapping, err := NewMapping(segments)
	if err != nil {
		t.Fatalf("NewMapping() error = %v", err)
	}
	return mapping
}
