// Package domain implements deterministic, IO-free project state transitions.
package domain

import "errors"

const SchemaVersion = 1

// US is a signed number of microseconds. Timeline persistence never uses floats.
type US int64

// Range is a half-open interval: [Start, End).
type Range struct {
	Start US `json:"start_us"`
	End   US `json:"end_us"`
}

func (r Range) Valid() bool { return r.Start >= 0 && r.End > r.Start }

func (r Range) Contains(t US) bool { return t >= r.Start && t < r.End }

func (r Range) Overlaps(s Range) bool { return r.Start < s.End && s.Start < r.End }

type Asset struct {
	ID         string `json:"id"`
	Role       string `json:"role"`
	DurationUS US     `json:"duration_us"`
	SourcePath string `json:"source_path,omitempty"`
	Digest     string `json:"digest,omitempty"`
}

type Clip struct {
	ID      string `json:"id"`
	AssetID string `json:"asset_id"`
	Source  Range  `json:"source"`
}

type Anchor struct {
	WordID   string `json:"word_id"`
	OffsetUS US     `json:"offset_us"`
}

type Word struct {
	ID     string `json:"id"`
	Source Range  `json:"source"`
	Text   string `json:"text"`
}

type Overlay struct {
	ID         string  `json:"id"`
	TemplateID string  `json:"template_id"`
	Lane       string  `json:"lane"`
	StartUS    US      `json:"start_us"`
	DurationUS US      `json:"duration_us"`
	Anchor     *Anchor `json:"anchor,omitempty"`
}

type State struct {
	SchemaVersion int              `json:"schema_version"`
	Assets        map[string]Asset `json:"assets"`
	Clips         []Clip           `json:"clips"`
	Words         []Word           `json:"words"`
	Overlays      []Overlay        `json:"overlays"`
}

func NewState() State {
	return State{
		SchemaVersion: SchemaVersion,
		Assets:        map[string]Asset{},
		Clips:         []Clip{},
		Words:         []Word{},
		Overlays:      []Overlay{},
	}
}

func (s State) Clone() State {
	o := NewState()
	o.SchemaVersion = s.SchemaVersion
	for k, v := range s.Assets {
		o.Assets[k] = v
	}
	o.Clips = append(o.Clips, s.Clips...)
	o.Words = append(o.Words, s.Words...)
	for _, v := range s.Overlays {
		copy := v
		if v.Anchor != nil {
			anchor := *v.Anchor
			copy.Anchor = &anchor
		}
		o.Overlays = append(o.Overlays, copy)
	}
	return o
}

var ErrInvalid = errors.New("invalid operation")

// ValidationError makes reducer failures classifiable without exposing infrastructure details.
type ValidationError struct {
	Code   string
	Detail string
}

func (e *ValidationError) Error() string {
	if e.Detail == "" {
		return e.Code
	}
	return e.Code + ": " + e.Detail
}

func (e *ValidationError) Unwrap() error { return ErrInvalid }

func invalid(code, detail string) error { return &ValidationError{Code: code, Detail: detail} }

func addUS(a, b US) (US, bool) {
	const maxUS = US(^uint64(0) >> 1)
	const minUS = -maxUS - 1
	if b > 0 && a > maxUS-b {
		return 0, false
	}
	if b < 0 && a < minUS-b {
		return 0, false
	}
	return a + b, true
}
