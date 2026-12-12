// Package transcript parses untrusted timed transcript files into validated
// immutable domain words.
package transcript

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"

	"example.com/cutpilot/internal/domain"
)

var ErrInvalid = errors.New("invalid transcript")

const (
	MaxBytes = 8 << 20
	MaxWords = 500_000
)

type timedDocument struct {
	Words []timedWord `json:"words"`
}

type timedWord struct {
	ID      string `json:"id,omitempty"`
	Text    string `json:"text"`
	StartUS int64  `json:"start_us"`
	EndUS   int64  `json:"end_us"`
}

// ReadBounded reads at most MaxBytes plus one byte so callers can reject
// oversized files before retaining an unbounded input in memory.
func ReadBounded(reader io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, MaxBytes+1))
	if err != nil {
		return nil, fmt.Errorf("%w: input could not be read", ErrInvalid)
	}
	if len(data) == 0 || len(data) > MaxBytes {
		return nil, fmt.Errorf("%w: file size is empty or exceeds limit", ErrInvalid)
	}
	return data, nil
}

// ParseJSON accepts exactly one strict JSON object with a words array. IDs are
// generated deterministically from input order when omitted.
func ParseJSON(data []byte, duration domain.US) ([]domain.Word, error) {
	if len(data) == 0 || len(data) > MaxBytes {
		return nil, fmt.Errorf("%w: file size is empty or exceeds limit", ErrInvalid)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var document timedDocument
	if err := decoder.Decode(&document); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		if err == nil {
			return nil, fmt.Errorf("%w: trailing JSON value", ErrInvalid)
		}
		return nil, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	if len(document.Words) == 0 || len(document.Words) > MaxWords {
		return nil, fmt.Errorf("%w: words array is empty or exceeds limit", ErrInvalid)
	}
	words := make([]domain.Word, len(document.Words))
	for i, item := range document.Words {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			id = fmt.Sprintf("word-%06d", i+1)
		}
		if strings.TrimSpace(item.Text) == "" {
			return nil, fmt.Errorf("%w: word %d text is empty", ErrInvalid, i+1)
		}
		rangeValue := domain.Range{Start: domain.US(item.StartUS), End: domain.US(item.EndUS)}
		if !rangeValue.Valid() || rangeValue.End > duration {
			return nil, fmt.Errorf("%w: word %d range is outside the source duration", ErrInvalid, i+1)
		}
		if i > 0 && rangeValue.Start < words[i-1].Source.End {
			return nil, fmt.Errorf("%w: word ranges overlap or are out of order at index %d", ErrInvalid, i)
		}
		words[i] = domain.Word{ID: id, Source: rangeValue, Text: item.Text}
	}
	state := domain.NewState()
	state.Assets["transcript-source"] = domain.Asset{ID: "transcript-source", Role: "main", DurationUS: duration}
	state.Words = words
	if err := domain.ValidateState(state); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	return words, nil
}
