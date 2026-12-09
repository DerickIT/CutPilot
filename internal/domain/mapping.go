package domain

import (
	"errors"
	"fmt"
)

// MappingSegment describes one equal-duration source-to-timeline segment.
type MappingSegment struct {
	AssetID  string
	Source   Range
	Timeline Range
}

// Segment is the short name for MappingSegment.
type Segment = MappingSegment

// ErrInvalidMapping identifies invalid source-to-timeline segment definitions.
var ErrInvalidMapping = errors.New("invalid mapping")

// Mapping maps retained source intervals to timeline intervals.
// Its segment storage is private and copied by NewMapping, so later changes to
// the constructor input cannot change a Mapping.
type Mapping struct {
	segments []MappingSegment
	total    US
}

// NewMapping validates and copies segments into an immutable mapping.
func NewMapping(segments []MappingSegment) (*Mapping, error) {
	copied := append([]MappingSegment(nil), segments...)
	var total US
	for i, segment := range copied {
		if segment.AssetID == "" {
			return nil, fmt.Errorf("%w: segment %d has empty asset id", ErrInvalidMapping, i)
		}
		if !segment.Source.Valid() || !segment.Timeline.Valid() {
			return nil, fmt.Errorf("%w: segment %d has invalid range", ErrInvalidMapping, i)
		}
		sourceDuration := segment.Source.End - segment.Source.Start
		timelineDuration := segment.Timeline.End - segment.Timeline.Start
		if sourceDuration <= 0 || sourceDuration != timelineDuration {
			return nil, fmt.Errorf("%w: segment %d duration mismatch", ErrInvalidMapping, i)
		}
		if segment.Timeline.End > total {
			total = segment.Timeline.End
		}
	}
	for i, segment := range copied {
		for j := range i {
			previous := copied[j]
			if segment.AssetID == previous.AssetID && segment.Source.Overlaps(previous.Source) {
				return nil, fmt.Errorf("%w: source overlap between segments %d and %d", ErrInvalidMapping, j, i)
			}
			if segment.Timeline.Overlaps(previous.Timeline) {
				return nil, fmt.Errorf("%w: timeline overlap between segments %d and %d", ErrInvalidMapping, j, i)
			}
		}
	}
	return &Mapping{segments: copied, total: total}, nil
}

// SrcToTL maps a retained source timestamp to its timeline timestamp.
// Source interval end boundaries and deleted source gaps return ok=false.
func (m *Mapping) SrcToTL(assetID string, src US) (US, bool) {
	if m == nil || assetID == "" {
		return 0, false
	}
	for _, segment := range m.segments {
		if segment.AssetID != assetID || !contains(segment.Source, src) {
			continue
		}
		offset := src - segment.Source.Start
		tl, ok := mappingAddUS(segment.Timeline.Start, offset)
		if !ok || tl >= segment.Timeline.End {
			return 0, false
		}
		return tl, true
	}
	return 0, false
}

// TLToSrc maps a retained timeline timestamp to its source asset and timestamp.
// Timeline interval end boundaries and timeline gaps return ok=false.
func (m *Mapping) TLToSrc(tl US) (assetID string, src US, ok bool) {
	if m == nil {
		return "", 0, false
	}
	for _, segment := range m.segments {
		if !contains(segment.Timeline, tl) {
			continue
		}
		offset := tl - segment.Timeline.Start
		source, valid := mappingAddUS(segment.Source.Start, offset)
		if !valid || source >= segment.Source.End {
			return "", 0, false
		}
		return segment.AssetID, source, true
	}
	return "", 0, false
}

// Total returns the timeline end boundary, including any timeline gaps.
func (m *Mapping) Total() US {
	if m == nil {
		return 0
	}
	return m.total
}

func contains(r Range, value US) bool {
	return r.Start <= value && value < r.End
}

func mappingAddUS(a, b US) (US, bool) {
	const maxUS = US(^uint64(0) >> 1)
	if a < 0 || b < 0 || a > maxUS-b {
		return 0, false
	}
	return a + b, true
}
