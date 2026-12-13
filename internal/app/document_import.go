package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/transcript"
)

type documentWord struct {
	ID      string `json:"id"`
	Text    string `json:"text"`
	StartUS int64  `json:"start_us"`
	EndUS   int64  `json:"end_us"`
}

type documentTranscript struct {
	Words []documentWord `json:"words"`
}

// buildDocumentTranscript turns ordinary paragraphs into deterministic timed
// words and reviewable visual overlays. It does not infer spoken content.
func buildDocumentTranscript(data []byte, duration domain.US) ([]byte, []domain.Overlay, error) {
	text := strings.TrimSpace(strings.ReplaceAll(string(data), "\r\n", "\n"))
	if text == "" {
		return nil, nil, errors.New("manuscript is empty")
	}
	paragraphs := manuscriptParagraphs(text)
	if len(paragraphs) == 0 {
		return nil, nil, errors.New("manuscript has no readable text")
	}

	type paragraph struct {
		text  string
		units []rune
	}
	parts := make([]paragraph, 0, len(paragraphs))
	totalUnits := 0
	for _, value := range paragraphs {
		units := make([]rune, 0, len([]rune(value)))
		for _, character := range []rune(value) {
			if !unicode.IsSpace(character) {
				units = append(units, character)
			}
		}
		if len(units) == 0 {
			continue
		}
		parts = append(parts, paragraph{text: string(units), units: units})
		totalUnits += len(units)
	}
	if totalUnits == 0 || totalUnits > transcript.MaxWords {
		return nil, nil, errors.New("manuscript has no words or exceeds the word limit")
	}
	if duration <= 0 || domain.US(totalUnits) > duration {
		return nil, nil, errors.New("video duration is too short for the manuscript")
	}

	words := make([]documentWord, 0, totalUnits)
	overlays := make([]domain.Overlay, 0, len(parts))
	unitIndex := 0
	for paragraphIndex, part := range parts {
		paragraphStart := unitIndex
		for _, character := range part.units {
			start := duration * domain.US(unitIndex) / domain.US(totalUnits)
			end := duration * domain.US(unitIndex+1) / domain.US(totalUnits)
			words = append(words, documentWord{
				ID:      fmt.Sprintf("document-word-%06d", unitIndex+1),
				Text:    string(character),
				StartUS: int64(start),
				EndUS:   int64(end),
			})
			unitIndex++
		}
		paragraphEnd := unitIndex
		start := duration * domain.US(paragraphStart) / domain.US(totalUnits)
		end := duration * domain.US(paragraphEnd) / domain.US(totalUnits)
		lane := "captions"
		templateID := "builtin/key-point@0.1.0"
		if strings.HasPrefix(strings.TrimSpace(paragraphs[paragraphIndex]), "#") {
			lane = "overlay"
			templateID = "builtin/chapter@0.1.0"
		}
		overlays = append(overlays, domain.Overlay{
			ID:         fmt.Sprintf("document-effect-%03d", paragraphIndex+1),
			TemplateID: templateID,
			Lane:       lane,
			StartUS:    start,
			DurationUS: end - start,
			Anchor:     &domain.Anchor{WordID: words[paragraphStart].ID},
		})
	}

	dataJSON, err := json.Marshal(documentTranscript{Words: words})
	if err != nil {
		return nil, nil, fmt.Errorf("encode manuscript transcript: %w", err)
	}
	if _, err := transcript.ParseJSON(dataJSON, duration); err != nil {
		return nil, nil, fmt.Errorf("manuscript transcript is invalid: %w", err)
	}
	return dataJSON, overlays, nil
}

func manuscriptParagraphs(text string) []string {
	lines := strings.Split(text, "\n")
	paragraphs := make([]string, 0, len(lines))
	var current strings.Builder
	flush := func() {
		value := strings.TrimSpace(current.String())
		if value != "" {
			paragraphs = append(paragraphs, value)
		}
		current.Reset()
	}
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			flush()
			continue
		}
		if current.Len() > 0 {
			current.WriteString(" ")
		}
		current.WriteString(line)
	}
	flush()
	return paragraphs
}
