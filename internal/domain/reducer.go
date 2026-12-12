package domain

import (
	"fmt"
	"strings"
)

type OpKind string

const (
	OpAddAsset                OpKind = "asset.add"
	OpRemoveAsset             OpKind = "asset.remove"
	OpAddClip                 OpKind = "clip.add"
	OpRemoveClip              OpKind = "clip.remove"
	OpRestoreClip             OpKind = "clip.restore"
	OpSetTranscript           OpKind = "transcript.set"
	OpRestoreTranscript       OpKind = "transcript.restore"
	OpEditWord                OpKind = "transcript.edit_word"
	OpAddWord                 OpKind = "transcript.add_word"
	OpRemoveWord              OpKind = "transcript.remove_word"
	OpDeleteSourceRange       OpKind = "clip.delete_range"
	OpRippleDeleteSourceRange OpKind = "clip.ripple_delete_range"
	OpRestoreRipple           OpKind = "clip.restore_ripple"
	OpDeleteRange             OpKind = OpDeleteSourceRange
	OpAddOverlay              OpKind = "overlay.add"
	OpRemoveOverlay           OpKind = "overlay.remove"
	OpRestoreOverlay          OpKind = "overlay.restore"
	OpUpdateOverlay           OpKind = "overlay.update"
)

type Op struct {
	Kind            OpKind    `json:"kind"`
	Asset           *Asset    `json:"asset,omitempty"`
	Clip            *Clip     `json:"clip,omitempty"`
	Word            *Word     `json:"word,omitempty"`
	Overlay         *Overlay  `json:"overlay,omitempty"`
	ID              string    `json:"id,omitempty"`
	WordID          string    `json:"word_id,omitempty"`
	Text            string    `json:"text,omitempty"`
	Words           []Word    `json:"words,omitempty"`
	Source          Range     `json:"source,omitempty"`
	Range           Range     `json:"range,omitempty"`
	Index           int       `json:"index,omitempty"`
	OverlaySnapshot []Overlay `json:"overlay_snapshot,omitempty"`
	ClipSnapshot    []Clip    `json:"clip_snapshot,omitempty"`
}

type Turn struct {
	ID           string `json:"id"`
	ProjectID    string `json:"project_id,omitempty"`
	BaseRevision uint64 `json:"base_revision,omitempty"`
	Actor        string `json:"actor,omitempty"`
	Ops          []Op   `json:"ops"`
}

// Apply is a pure state transition. On failure it returns the original state and no inverse.
func Apply(in State, op Op) (State, Op, error) {
	if err := ValidateState(in); err != nil {
		return in, Op{}, err
	}
	s := in.Clone()
	var inverse Op

	switch op.Kind {
	case OpAddAsset:
		if op.Asset == nil {
			return in, Op{}, invalid("asset", "asset is required")
		}
		a := *op.Asset
		if err := validateAsset(a); err != nil {
			return in, Op{}, err
		}
		if _, exists := s.Assets[a.ID]; exists {
			return in, Op{}, invalid("duplicate_asset", a.ID)
		}
		s.Assets[a.ID] = a
		inverse = Op{Kind: OpRemoveAsset, ID: a.ID}

	case OpRemoveAsset:
		a, exists := s.Assets[op.ID]
		if !exists {
			return in, Op{}, invalid("missing_asset", op.ID)
		}
		for _, c := range s.Clips {
			if c.AssetID == op.ID {
				return in, Op{}, invalid("asset_in_use", op.ID)
			}
		}
		delete(s.Assets, op.ID)
		inverse = Op{Kind: OpAddAsset, Asset: &a}

	case OpAddClip:
		if op.Clip == nil {
			return in, Op{}, invalid("clip", "clip is required")
		}
		c := *op.Clip
		if err := validateClip(s, c); err != nil {
			return in, Op{}, err
		}
		if hasClip(s.Clips, c.ID) {
			return in, Op{}, invalid("duplicate_clip", c.ID)
		}
		s.Clips = append(s.Clips, c)
		inverse = Op{Kind: OpRemoveClip, ID: c.ID}

	case OpRemoveClip:
		i := clipIndex(s.Clips, op.ID)
		if i < 0 {
			return in, Op{}, invalid("missing_clip", op.ID)
		}
		c := s.Clips[i]
		s.Clips = append(s.Clips[:i], s.Clips[i+1:]...)
		inverse = Op{Kind: OpRestoreClip, Clip: &c, Index: i}

	case OpRestoreClip:
		if op.Clip == nil || op.Index < 0 || op.Index > len(s.Clips) {
			return in, Op{}, invalid("clip_restore", "clip and insertion index are required")
		}
		if hasClip(s.Clips, op.Clip.ID) {
			return in, Op{}, invalid("duplicate_clip", op.Clip.ID)
		}
		if err := validateClip(s, *op.Clip); err != nil {
			return in, Op{}, err
		}
		s.Clips = insertClip(s.Clips, op.Index, *op.Clip)
		inverse = Op{Kind: OpRemoveClip, ID: op.Clip.ID}

	case OpSetTranscript, OpRestoreTranscript:
		words, err := cloneAndValidateWords(op.Words)
		if err != nil {
			return in, Op{}, err
		}
		oldWords := append([]Word(nil), s.Words...)
		oldOverlays := cloneOverlays(s.Overlays)
		s.Words = words
		if op.Kind == OpRestoreTranscript && op.OverlaySnapshot != nil {
			overlays, err := cloneAndValidateOverlays(s, op.OverlaySnapshot)
			if err != nil {
				return in, Op{}, err
			}
			s.Overlays = overlays
		} else if err := reanchorOverlays(&s, oldWords, true); err != nil {
			return in, Op{}, err
		}
		inverse = Op{Kind: OpRestoreTranscript, Words: oldWords, OverlaySnapshot: oldOverlays}

	case OpAddWord:
		if op.Word == nil {
			return in, Op{}, invalid("word", "word is required")
		}
		word := *op.Word
		words := append(append([]Word(nil), s.Words...), word)
		if _, err := cloneAndValidateWords(words); err != nil {
			return in, Op{}, err
		}
		s.Words = words
		inverse = Op{Kind: OpRemoveWord, WordID: word.ID}

	case OpRemoveWord:
		i := wordIndex(s.Words, op.WordID)
		if i < 0 {
			return in, Op{}, invalid("missing_word", op.WordID)
		}
		oldWords := append([]Word(nil), s.Words...)
		oldOverlays := cloneOverlays(s.Overlays)
		s.Words = append(s.Words[:i], s.Words[i+1:]...)
		if err := reanchorOverlays(&s, oldWords, false); err != nil {
			return in, Op{}, err
		}
		inverse = Op{Kind: OpRestoreTranscript, Words: oldWords, OverlaySnapshot: oldOverlays}

	case OpEditWord:
		if strings.TrimSpace(op.Text) == "" {
			return in, Op{}, invalid("word_text", "text must not be empty")
		}
		i := wordIndex(s.Words, op.WordID)
		if i < 0 {
			return in, Op{}, invalid("missing_word", op.WordID)
		}
		old := s.Words[i].Text
		s.Words[i].Text = op.Text
		inverse = Op{Kind: OpEditWord, WordID: op.WordID, Text: old}

	case OpRippleDeleteSourceRange:
		r := op.Source
		if !r.Valid() {
			r = op.Range
		}
		if !r.Valid() {
			return in, Op{}, invalid("source_range", "range must be non-empty and non-negative")
		}
		oldClips := append([]Clip(nil), s.Clips...)
		oldWords := append([]Word(nil), s.Words...)
		oldOverlays := cloneOverlays(s.Overlays)
		clips, err := RippleDelete(s.Clips, r)
		if err != nil {
			return in, Op{}, err
		}
		s.Clips = clips
		kept := make([]Word, 0, len(s.Words))
		for _, word := range s.Words {
			if !word.Source.Overlaps(r) {
				kept = append(kept, word)
			}
		}
		s.Words = kept
		if err := reanchorOverlays(&s, oldWords, false); err != nil {
			return in, Op{}, err
		}
		inverse = Op{Kind: OpRestoreRipple, ClipSnapshot: oldClips, Words: oldWords, OverlaySnapshot: oldOverlays}

	case OpRestoreRipple:
		if len(op.ClipSnapshot) == 0 {
			return in, Op{}, invalid("clip_restore", "clip snapshot is required")
		}
		oldClips := append([]Clip(nil), s.Clips...)
		oldWords := append([]Word(nil), s.Words...)
		oldOverlays := cloneOverlays(s.Overlays)
		for _, clip := range op.ClipSnapshot {
			if err := validateClip(s, clip); err != nil {
				return in, Op{}, err
			}
		}
		s.Clips = append([]Clip(nil), op.ClipSnapshot...)
		words, err := cloneAndValidateWords(op.Words)
		if err != nil {
			return in, Op{}, err
		}
		s.Words = words
		overlays, err := cloneAndValidateOverlays(s, op.OverlaySnapshot)
		if err != nil {
			return in, Op{}, err
		}
		s.Overlays = overlays
		inverse = Op{Kind: OpRestoreRipple, ClipSnapshot: oldClips, Words: oldWords, OverlaySnapshot: oldOverlays}

	case OpDeleteSourceRange:
		r := op.Source
		if !r.Valid() {
			r = op.Range
		}
		if !r.Valid() {
			return in, Op{}, invalid("source_range", "range must be non-empty and non-negative")
		}
		oldWords := append([]Word(nil), s.Words...)
		oldOverlays := cloneOverlays(s.Overlays)
		kept := make([]Word, 0, len(s.Words))
		for _, word := range s.Words {
			if !word.Source.Overlaps(r) {
				kept = append(kept, word)
			}
		}
		s.Words = kept
		if err := reanchorOverlays(&s, oldWords, false); err != nil {
			return in, Op{}, err
		}
		inverse = Op{Kind: OpRestoreTranscript, Words: oldWords, OverlaySnapshot: oldOverlays}
	case OpAddOverlay:
		if op.Overlay == nil {
			return in, Op{}, invalid("overlay", "overlay is required")
		}
		o := cloneOverlay(*op.Overlay)
		if err := validateOverlay(s, o, -1); err != nil {
			return in, Op{}, err
		}
		s.Overlays = append(s.Overlays, o)
		inverse = Op{Kind: OpRemoveOverlay, ID: o.ID}

	case OpRemoveOverlay:
		i := overlayIndex(s.Overlays, op.ID)
		if i < 0 {
			return in, Op{}, invalid("missing_overlay", op.ID)
		}
		o := cloneOverlay(s.Overlays[i])
		s.Overlays = append(s.Overlays[:i], s.Overlays[i+1:]...)
		inverse = Op{Kind: OpRestoreOverlay, Overlay: &o, Index: i}

	case OpRestoreOverlay:
		if op.Overlay == nil || op.Index < 0 || op.Index > len(s.Overlays) {
			return in, Op{}, invalid("overlay_restore", "overlay and insertion index are required")
		}
		if err := validateOverlay(s, *op.Overlay, -1); err != nil {
			return in, Op{}, err
		}
		s.Overlays = insertOverlay(s.Overlays, op.Index, cloneOverlay(*op.Overlay))
		inverse = Op{Kind: OpRemoveOverlay, ID: op.Overlay.ID}

	case OpUpdateOverlay:
		if op.Overlay == nil {
			return in, Op{}, invalid("overlay", "overlay is required")
		}
		i := overlayIndex(s.Overlays, op.Overlay.ID)
		if i < 0 {
			return in, Op{}, invalid("missing_overlay", op.Overlay.ID)
		}
		old := cloneOverlay(s.Overlays[i])
		updated := cloneOverlay(*op.Overlay)
		if err := validateOverlay(s, updated, i); err != nil {
			return in, Op{}, err
		}
		s.Overlays[i] = updated
		inverse = Op{Kind: OpUpdateOverlay, Overlay: &old}

	default:
		return in, Op{}, invalid("unknown_operation", string(op.Kind))
	}

	if err := ValidateState(s); err != nil {
		return in, Op{}, fmt.Errorf("%w: resulting state: %v", ErrInvalid, err)
	}
	return s, inverse, nil
}

// ApplyTurn applies all operations atomically and returns inverses in undo order.
func ApplyTurn(in State, turn Turn) (State, Turn, error) {
	if err := ValidateState(in); err != nil {
		return in, Turn{}, err
	}
	if turn.ID == "" {
		return in, Turn{}, invalid("turn", "id is required")
	}
	state := in
	inverses := make([]Op, 0, len(turn.Ops))
	for _, op := range turn.Ops {
		next, inverse, err := Apply(state, op)
		if err != nil {
			return in, Turn{}, err
		}
		state = next
		inverses = append([]Op{inverse}, inverses...)
	}
	return state, Turn{ID: turn.ID, Ops: inverses}, nil
}

func (t Turn) Apply(in State) (State, Turn, error) { return ApplyTurn(in, t) }

func (t Turn) ApplyInverse(in State) (State, error) {
	state := in
	for _, op := range t.Ops {
		next, _, err := Apply(state, op)
		if err != nil {
			return in, err
		}
		state = next
	}
	return state, nil
}

func ValidateState(s State) error {
	if s.SchemaVersion != SchemaVersion {
		return invalid("schema", "unsupported schema version")
	}
	if s.Assets == nil || s.Clips == nil || s.Words == nil || s.Overlays == nil {
		return invalid("state", "required collections are missing")
	}
	for id, asset := range s.Assets {
		if id != asset.ID {
			return invalid("asset_id", id)
		}
		if err := validateAsset(asset); err != nil {
			return err
		}
	}
	seenClips := make(map[string]struct{}, len(s.Clips))
	for _, clip := range s.Clips {
		if _, exists := seenClips[clip.ID]; exists {
			return invalid("duplicate_clip", clip.ID)
		}
		seenClips[clip.ID] = struct{}{}
		if err := validateClip(s, clip); err != nil {
			return err
		}
	}
	if _, err := cloneAndValidateWords(s.Words); err != nil {
		return err
	}
	if _, err := cloneAndValidateOverlays(s, s.Overlays); err != nil {
		return err
	}
	return nil
}

func (s State) Valid() bool { return ValidateState(s) == nil }

func validateAsset(a Asset) error {
	if a.ID == "" || a.DurationUS <= 0 {
		return invalid("asset", "id and positive duration are required")
	}
	return nil
}

func validateClip(s State, c Clip) error {
	if c.ID == "" || c.AssetID == "" || !c.Source.Valid() {
		return invalid("clip", "id, asset and valid source range are required")
	}
	a, exists := s.Assets[c.AssetID]
	if !exists || c.Source.End > a.DurationUS {
		return invalid("asset_reference", c.AssetID)
	}
	return nil
}

func cloneAndValidateWords(words []Word) ([]Word, error) {
	copyWords := make([]Word, len(words))
	copy(copyWords, words)
	seen := make(map[string]struct{}, len(copyWords))
	for i, word := range copyWords {
		if word.ID == "" || !word.Source.Valid() {
			return nil, invalid("word", "id and valid source range are required")
		}
		if _, exists := seen[word.ID]; exists {
			return nil, invalid("duplicate_word", word.ID)
		}
		seen[word.ID] = struct{}{}
		for j := 0; j < i; j++ {
			if copyWords[j].Source.Overlaps(word.Source) {
				return nil, invalid("word_overlap", word.ID)
			}
		}
	}
	return copyWords, nil
}

func cloneAndValidateOverlays(s State, overlays []Overlay) ([]Overlay, error) {
	copyOverlays := make([]Overlay, 0, len(overlays))
	for i, overlay := range overlays {
		o := cloneOverlay(overlay)
		if err := validateOverlayAgainst(s, o, copyOverlays); err != nil {
			return nil, err
		}
		for j := 0; j < i; j++ {
			if copyOverlays[j].ID == o.ID {
				return nil, invalid("duplicate_overlay", o.ID)
			}
		}
		copyOverlays = append(copyOverlays, o)
	}
	return copyOverlays, nil
}

func validateOverlay(s State, o Overlay, replacing int) error {
	if o.ID == "" || o.TemplateID == "" || o.Lane == "" || o.StartUS < 0 || o.DurationUS <= 0 {
		return invalid("overlay", "id, template, lane and positive duration are required")
	}
	if _, ok := addUS(o.StartUS, o.DurationUS); !ok {
		return invalid("overlay_overflow", o.ID)
	}
	if o.Anchor != nil {
		if o.Anchor.WordID == "" {
			return invalid("anchor", o.ID)
		}
		wordIndex := wordIndex(s.Words, o.Anchor.WordID)
		if wordIndex < 0 {
			return invalid("anchor", o.ID)
		}
		start, ok := overlayAnchorTime(s, s.Words[wordIndex], o.Anchor.OffsetUS)
		if !ok || start < 0 || start != o.StartUS {
			return invalid("anchor_time", o.ID)
		}
	}
	for i, existing := range s.Overlays {
		if i == replacing {
			continue
		}
		if existing.ID == o.ID {
			return invalid("duplicate_overlay", o.ID)
		}
		er, _ := addUS(existing.StartUS, existing.DurationUS)
		or, _ := addUS(o.StartUS, o.DurationUS)
		if existing.Lane == o.Lane && (Range{o.StartUS, or}).Overlaps(Range{existing.StartUS, er}) {
			return invalid("overlay_overlap", o.ID)
		}
	}
	return nil
}

func validateOverlayAgainst(s State, o Overlay, existing []Overlay) error {
	if o.ID == "" || o.TemplateID == "" || o.Lane == "" || o.StartUS < 0 || o.DurationUS <= 0 {
		return invalid("overlay", o.ID)
	}
	or, ok := addUS(o.StartUS, o.DurationUS)
	if !ok {
		return invalid("overlay_overflow", o.ID)
	}
	if o.Anchor != nil {
		wordIndex := wordIndex(s.Words, o.Anchor.WordID)
		if o.Anchor.WordID == "" || wordIndex < 0 {
			return invalid("anchor", o.ID)
		}
		start, valid := overlayAnchorTime(s, s.Words[wordIndex], o.Anchor.OffsetUS)
		if !valid || start < 0 || start != o.StartUS {
			return invalid("anchor_time", o.ID)
		}
	}
	for _, prior := range existing {
		pr, _ := addUS(prior.StartUS, prior.DurationUS)
		if prior.ID == o.ID {
			return invalid("duplicate_overlay", o.ID)
		}
		if prior.Lane == o.Lane && (Range{o.StartUS, or}).Overlaps(Range{prior.StartUS, pr}) {
			return invalid("overlay_overlap", o.ID)
		}
	}
	return nil
}

func reanchorOverlays(s *State, oldWords []Word, replacement bool) error {
	var mapping *Mapping
	assetID := ""
	if len(s.Clips) > 0 {
		segments, err := TimelineSegments(s.Clips)
		if err == nil {
			mapping, err = NewMapping(segments)
			if err == nil && len(segments) > 0 {
				assetID = segments[0].AssetID
			}
		}
	}
	for i := range s.Overlays {
		o := &s.Overlays[i]
		if o.Anchor == nil {
			continue
		}
		oldIndex := wordIndex(oldWords, o.Anchor.WordID)
		newIndex := wordIndex(s.Words, o.Anchor.WordID)
		if newIndex >= 0 {
			if err := setOverlayAnchorMapped(o, s.Words[newIndex], mapping, assetID); err != nil {
				return err
			}
			continue
		}
		if oldIndex < 0 {
			o.Anchor = nil
			continue
		}
		var candidate Word
		var ok bool
		if replacement {
			candidate, ok = nearestReplacementWord(s.Words, oldWords[oldIndex].Source)
		} else {
			candidate, ok = nearestWord(s.Words, oldWords[oldIndex].Source)
		}
		if !ok {
			o.Anchor = nil
			continue
		}
		if err := setOverlayAnchorMapped(o, candidate, mapping, assetID); err != nil {
			return err
		}
	}
	return nil
}

func nearestWord(words []Word, target Range) (Word, bool) {
	var after, before Word
	gotAfter, gotBefore := false, false
	for _, word := range words {
		if word.Source.Start >= target.End && (!gotAfter || word.Source.Start < after.Source.Start) {
			after, gotAfter = word, true
		}
		if word.Source.Start < target.Start && (!gotBefore || word.Source.Start > before.Source.Start) {
			before, gotBefore = word, true
		}
	}
	if gotAfter {
		return after, true
	}
	return before, gotBefore
}

func nearestReplacementWord(words []Word, target Range) (Word, bool) {
	var candidate Word
	var bestDistance US
	found := false
	for _, word := range words {
		distance := US(0)
		if word.Source.End <= target.Start {
			distance = target.Start - word.Source.End
		} else if word.Source.Start >= target.End {
			distance = word.Source.Start - target.End
		}
		if !found || distance < bestDistance || (distance == bestDistance && word.Source.Start < candidate.Source.Start) {
			candidate = word
			bestDistance = distance
			found = true
		}
	}
	return candidate, found
}

func setOverlayAnchor(o *Overlay, word Word) error {
	start, ok := addUS(word.Source.Start, o.Anchor.OffsetUS)
	if !ok || start < 0 {
		return invalid("anchor_time", o.ID)
	}
	o.Anchor = &Anchor{WordID: word.ID, OffsetUS: o.Anchor.OffsetUS}
	o.StartUS = start
	return nil
}

func overlayAnchorTime(s State, word Word, offset US) (US, bool) {
	source, ok := addUS(word.Source.Start, offset)
	if !ok || source < 0 {
		return 0, false
	}
	if len(s.Clips) == 0 {
		return source, true
	}
	segments, err := TimelineSegments(s.Clips)
	if err != nil || len(segments) == 0 {
		return source, true
	}
	mapping, err := NewMapping(segments)
	if err != nil {
		return source, true
	}
	if timeline, mapped := mapping.SrcToTL(segments[0].AssetID, source); mapped {
		return timeline, true
	}
	return source, true
}

func setOverlayAnchorMapped(o *Overlay, word Word, mapping *Mapping, assetID string) error {
	if mapping == nil || assetID == "" {
		return setOverlayAnchor(o, word)
	}
	source, ok := addUS(word.Source.Start, o.Anchor.OffsetUS)
	if !ok || source < 0 {
		return invalid("anchor_time", o.ID)
	}
	start, ok := mapping.SrcToTL(assetID, source)
	if !ok {
		return invalid("anchor_time", o.ID)
	}
	o.Anchor = &Anchor{WordID: word.ID, OffsetUS: o.Anchor.OffsetUS}
	o.StartUS = start
	return nil
}

func cloneOverlay(o Overlay) Overlay {
	copy := o
	if o.Anchor != nil {
		anchor := *o.Anchor
		copy.Anchor = &anchor
	}
	return copy
}

func cloneOverlays(overlays []Overlay) []Overlay {
	if overlays == nil {
		return nil
	}
	copy := make([]Overlay, 0, len(overlays))
	for _, overlay := range overlays {
		copy = append(copy, cloneOverlay(overlay))
	}
	return copy
}

func hasClip(clips []Clip, id string) bool { return clipIndex(clips, id) >= 0 }

func clipIndex(clips []Clip, id string) int {
	for i, clip := range clips {
		if clip.ID == id {
			return i
		}
	}
	return -1
}

func wordIndex(words []Word, id string) int {
	for i, word := range words {
		if word.ID == id {
			return i
		}
	}
	return -1
}

func overlayIndex(overlays []Overlay, id string) int {
	for i, overlay := range overlays {
		if overlay.ID == id {
			return i
		}
	}
	return -1
}
func insertClip(clips []Clip, index int, clip Clip) []Clip {
	clips = append(clips, Clip{})
	copy(clips[index+1:], clips[index:])
	clips[index] = clip
	return clips
}

func insertOverlay(overlays []Overlay, index int, overlay Overlay) []Overlay {
	overlays = append(overlays, Overlay{})
	copy(overlays[index+1:], overlays[index:])
	overlays[index] = overlay
	return overlays
}
