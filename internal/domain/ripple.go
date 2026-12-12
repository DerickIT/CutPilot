package domain

import "sort"

// TimelineSegments derives a gapless timeline by concatenating retained clips
// in source order. P0 supports one main source asset.
func TimelineSegments(clips []Clip) ([]MappingSegment, error) {
	ordered := append([]Clip(nil), clips...)
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].Source.Start != ordered[j].Source.Start {
			return ordered[i].Source.Start < ordered[j].Source.Start
		}
		return ordered[i].ID < ordered[j].ID
	})
	segments := make([]MappingSegment, 0, len(ordered))
	var cursor US
	assetID := ""
	for _, clip := range ordered {
		if !clip.Source.Valid() || clip.AssetID == "" {
			return nil, invalid("clip", "clips must have valid source ranges and asset ids")
		}
		if assetID != "" && clip.AssetID != assetID {
			return nil, invalid("multi_asset_unsupported", "P0 timeline supports one source asset")
		}
		assetID = clip.AssetID
		length := clip.Source.End - clip.Source.Start
		end, ok := addUS(cursor, length)
		if !ok {
			return nil, invalid("timeline_overflow", "retained duration exceeds int64 microseconds")
		}
		segments = append(segments, MappingSegment{
			AssetID:  clip.AssetID,
			Source:   clip.Source,
			Timeline: Range{Start: cursor, End: end},
		})
		cursor = end
	}
	if _, err := NewMapping(segments); err != nil {
		return nil, err
	}
	return segments, nil
}

// RippleDelete removes a source interval from a single-source clip list and
// deterministically splits retained material around the deletion.
func RippleDelete(clips []Clip, deleted Range) ([]Clip, error) {
	if !deleted.Valid() {
		return nil, invalid("source_range", "range must be non-empty and non-negative")
	}
	if len(clips) == 0 {
		return nil, invalid("clip", "at least one clip is required")
	}
	ordered := append([]Clip(nil), clips...)
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].Source.Start != ordered[j].Source.Start {
			return ordered[i].Source.Start < ordered[j].Source.Start
		}
		return ordered[i].ID < ordered[j].ID
	})
	result := make([]Clip, 0, len(ordered)+1)
	assetID := ordered[0].AssetID
	overlapped := false
	for _, clip := range ordered {
		if clip.AssetID != assetID {
			return nil, invalid("multi_asset_unsupported", "P0 ripple deletion supports one source asset")
		}
		if !clip.Source.Overlaps(deleted) {
			result = append(result, clip)
			continue
		}
		overlapped = true
		if clip.Source.Start < deleted.Start {
			left := clip
			left.ID = clip.ID + ":left"
			left.Source.End = deleted.Start
			result = append(result, left)
		}
		if deleted.End < clip.Source.End {
			right := clip
			right.ID = clip.ID + ":right"
			right.Source.Start = deleted.End
			result = append(result, right)
		}
	}
	if !overlapped {
		return nil, invalid("source_range", "deletion range does not overlap retained source media")
	}
	if len(result) == 0 {
		return nil, invalid("empty_timeline", "deletion cannot remove the entire video")
	}
	if _, err := TimelineSegments(result); err != nil {
		return nil, err
	}
	return result, nil
}
