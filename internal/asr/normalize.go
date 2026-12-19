// Package asr adapts provider responses into source-bound transcripts.
package asr

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"cutpilot/internal/domain"
)

const (
	maxResponseBytes = 1 << 20
	maxSegments      = 4096
	maxSegmentRunes  = 5000 // One segment must fit a transcript.get page.
)

// NormalizeGroq reads one verbose_json response. The project and configured
// model, not the provider payload, identify the source. Array order is the
// global evidence index; never sort, drop, merge or infer word timestamps.
func NormalizeGroq(project domain.Project, model string, body io.Reader) (domain.Transcript, error) {
	var zero domain.Transcript
	if body == nil || project.DurationMS <= 0 || !validMetadata(model) ||
		!validMetadata(project.SourceHash) || utf8.RuneCountInString(project.SourceHash) < 16 {
		return zero, errors.New("invalid ASR input or project metadata")
	}
	data, err := io.ReadAll(io.LimitReader(body, maxResponseBytes+1))
	if err != nil || len(data) > maxResponseBytes || !utf8.Valid(data) || !json.Valid(data) {
		return zero, errors.New("unreadable, oversized or invalid Groq response")
	}
	root, err := object(data)
	if err != nil || len(root["segments"]) == 0 || root["segments"][0] != '[' || root["error"] != nil {
		return zero, errors.New("expected Groq verbose_json segments")
	}
	out := domain.Transcript{SchemaVersion: 1, SourceHash: project.SourceHash, Provider: "groq", Model: model}
	decoder := json.NewDecoder(bytes.NewReader(root["segments"]))
	// json.Valid and the '[' check above guarantee the opening token.
	_, _ = decoder.Token()
	var previousEnd int64
	for decoder.More() {
		i := len(out.Segments)
		if i >= maxSegments {
			return zero, errors.New("too many Groq segments")
		}
		var raw json.RawMessage
		if err := decoder.Decode(&raw); err != nil {
			return zero, fmt.Errorf("segment %d: invalid JSON", i)
		}
		fields, err := object(raw)
		if err != nil {
			return zero, fmt.Errorf("segment %d: invalid object", i)
		}
		var segment domain.TranscriptSegment
		if json.Unmarshal(fields["text"], &segment.Text) != nil || !validText(segment.Text, maxSegmentRunes) {
			return zero, fmt.Errorf("segment %d: invalid text", i)
		}
		start, startOK := milliseconds(fields["start"], project.DurationMS)
		end, endOK := milliseconds(fields["end"], project.DurationMS)
		if !startOK || !endOK || start < previousEnd || end <= start {
			return zero, fmt.Errorf("segment %d: invalid or overlapping time range", i)
		}
		segment.StartMS, segment.EndMS = start, end
		out.Segments = append(out.Segments, segment)
		previousEnd = end
	}
	if err := out.Validate(project); err != nil {
		return zero, err
	}
	return out, nil
}

// Provider metadata may evolve. Accept extra fields, but never let a duplicate
// key silently replace an earlier timestamp, text or segment list.
func object(data []byte) (map[string]json.RawMessage, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	token, err := decoder.Token()
	if err != nil || token != json.Delim('{') {
		return nil, errors.New("expected object")
	}
	fields := make(map[string]json.RawMessage)
	for decoder.More() {
		key, err := decoder.Token()
		name, ok := key.(string)
		if err != nil || !ok || fields[name] != nil || len(fields) >= 128 {
			return nil, errors.New("invalid or duplicate field")
		}
		var value json.RawMessage
		if err := decoder.Decode(&value); err != nil {
			return nil, errors.New("invalid field value")
		}
		fields[name] = value
	}
	return fields, nil
}

// The input is already valid JSON. Parse bounded decimal seconds exactly so
// negative/out-of-range fractions cannot round back into the source. Round
// half milliseconds up once, without float drift or int64 overflow.
func milliseconds(raw json.RawMessage, durationMS int64) (int64, bool) {
	if len(raw) == 0 || len(raw) > 48 || raw[0] < '0' || raw[0] > '9' {
		return 0, false
	}
	if i := bytes.IndexAny(raw, "eE"); i >= 0 {
		if _, err := strconv.ParseInt(string(raw[i+1:]), 10, 8); err != nil {
			return 0, false
		}
	}
	ms, ok := new(big.Rat).SetString(string(raw))
	if !ok {
		return 0, false
	}
	ms.Mul(ms, big.NewRat(1000, 1))
	if ms.Cmp(big.NewRat(durationMS, 1)) > 0 {
		return 0, false
	}
	ms.Add(ms, big.NewRat(1, 2))
	return new(big.Int).Quo(ms.Num(), ms.Denom()).Int64(), true
}

func validMetadata(s string) bool {
	return validText(s, 256) && strings.IndexFunc(s, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.Is(unicode.Cf, r)
	}) == -1
}

func validText(text string, limit int) bool {
	if !utf8.ValidString(text) || utf8.RuneCountInString(text) > limit {
		return false
	}
	visible := false
	for _, r := range text {
		// encoding/json replaces unpaired UTF-16 surrogate escapes with RuneError.
		if r == utf8.RuneError || (unicode.IsControl(r) && !unicode.IsSpace(r)) || unicode.Is(unicode.Bidi_Control, r) {
			return false
		}
		if !unicode.IsSpace(r) && !unicode.Is(unicode.Cf, r) && !unicode.IsMark(r) {
			visible = true
		}
	}
	return visible
}
