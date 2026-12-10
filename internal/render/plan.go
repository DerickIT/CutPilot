// Package render builds deterministic, validated media plans for P0 preview/export.
package render

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"example.com/cutpilot/internal/domain"
)

type FPS struct {
	Num int
	Den int
}

type SubtitleCue struct {
	Index int
	Start domain.US
	End   domain.US
	Text  string
}

type Plan struct {
	SourcePath string
	Segments   []domain.MappingSegment
	Cues       []SubtitleCue
	Duration   domain.US
	Width      int
	Height     int
	FPS        FPS
}

func BuildPlan(state domain.State, subtitlePath string) (Plan, error) {
	if len(state.Assets) != 1 {
		return Plan{}, fmt.Errorf("P0 render requires exactly one source asset")
	}
	var asset domain.Asset
	for _, value := range state.Assets {
		asset = value
	}
	if strings.TrimSpace(asset.SourcePath) == "" {
		return Plan{}, fmt.Errorf("source asset path is missing")
	}
	if _, err := os.Stat(asset.SourcePath); err != nil {
		return Plan{}, fmt.Errorf("source asset is unavailable")
	}
	if subtitlePath == "" {
		return Plan{}, fmt.Errorf("subtitle path is required")
	}
	segments, err := domain.TimelineSegments(state.Clips)
	if err != nil {
		return Plan{}, err
	}
	mapping, err := domain.NewMapping(segments)
	if err != nil {
		return Plan{}, err
	}
	words := append([]domain.Word(nil), state.Words...)
	sort.Slice(words, func(i, j int) bool { return words[i].Source.Start < words[j].Source.Start })
	cues := make([]SubtitleCue, 0, len(words))
	for _, word := range words {
		start, startOK := mapping.SrcToTL(asset.ID, word.Source.Start)
		endSource := word.Source.End - 1
		endInclusive, endOK := mapping.SrcToTL(asset.ID, endSource)
		if !startOK || !endOK {
			continue
		}
		end := endInclusive + 1
		if end <= start {
			continue
		}
		cues = append(cues, SubtitleCue{Index: len(cues) + 1, Start: start, End: end, Text: word.Text})
	}
	if err := writeSRT(subtitlePath, cues); err != nil {
		return Plan{}, err
	}
	return Plan{SourcePath: filepath.Clean(asset.SourcePath), Segments: segments, Cues: cues, Duration: mapping.Total(), Width: 1920, Height: 1080, FPS: FPS{Num: 30, Den: 1}}, nil
}

func writeSRT(path string, cues []SubtitleCue) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return fmt.Errorf("create subtitle directory: %w", err)
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create subtitles: %w", err)
	}
	defer file.Close()
	for _, cue := range cues {
		if _, err := fmt.Fprintf(file, "%d\n%s --> %s\n%s\n\n", cue.Index, srtTime(cue.Start), srtTime(cue.End), cue.Text); err != nil {
			return fmt.Errorf("write subtitles: %w", err)
		}
	}
	if err := file.Sync(); err != nil {
		return fmt.Errorf("sync subtitles: %w", err)
	}
	return nil
}

func srtTime(value domain.US) string {
	if value < 0 {
		value = 0
	}
	ms := int64(value / 1000)
	hours := ms / 3_600_000
	ms %= 3_600_000
	minutes := ms / 60_000
	ms %= 60_000
	seconds := ms / 1000
	ms %= 1000
	return fmt.Sprintf("%02d:%02d:%02d,%03d", hours, minutes, seconds, ms)
}
