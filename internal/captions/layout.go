package captions

import (
	"errors"
	"strings"
	"unicode"
)

// Conservative advance estimates in script pixels for the fixed 60px style.
// Full-width glyphs reserve one em; allow extra room for wide Latin letters.
func advance(r rune) int {
	switch {
	case r == ' ':
		return 18
	case r < 128 && !strings.ContainsRune("MWmw@%", r):
		return 42
	default:
		return 60
	}
}

// layout keeps the entire cue on screen at its real segment time. Prefer fewer
// lines, then phrase breaks and balanced lengths. Reject overflow instead of
// clipping text, inventing timestamps or shrinking the type unpredictably.
func layout(text string, width int) (string, error) {
	const maxLines = 4
	runes := []rune(plainText(text))
	if len(runes) == 0 {
		return "", errors.New("empty caption after normalization")
	}
	overflow := errors.New("caption cannot fit safely in four lines")
	if len(runes) > maxLines*(width/18+1) {
		return "", overflow
	}
	type choice struct{ lines, cost, next int }
	best := make([]choice, len(runes)+1)
	for i := len(runes) - 1; i >= 0; i-- {
		best[i].lines = maxLines + 1
		used := 0
		for j := i + 1; j <= len(runes); j++ {
			used += advance(runes[j-1])
			if used > width {
				break
			}
			if runes[j-1] == ' ' {
				continue
			}
			next := j
			if next < len(runes) && runes[next] == ' ' {
				next++
			}
			lines := 1 + best[next].lines
			if lines > maxLines || lines > best[i].lines {
				continue
			}
			cost := best[next].cost + (width-used)*(width-used)
			if next < len(runes) {
				left, right := runes[j-1], runes[next]
				if strings.ContainsRune("（《〈【「『‘“〔［｛([{", left) ||
					strings.ContainsRune("，。？！、；：…）》〉】」』’”〕］｝,.!?:;)]}%％‰", right) ||
					unicode.IsMark(right) || (unicode.IsDigit(left) && unicode.IsDigit(right)) ||
					(strings.ContainsRune(".,，．", left) && j >= 2 && unicode.IsDigit(runes[j-2]) && unicode.IsDigit(right)) {
					continue
				}
				switch {
				case strings.ContainsRune("，。！？；：、…’”」』,;!?:.", left):
					// Prefer the end of a phrase over a mid-phrase split.
				case next > j:
					cost += width * width / 4
				default:
					cost += width * width
				}
			}
			if lines < best[i].lines || cost < best[i].cost {
				best[i] = choice{lines, cost, next}
			}
		}
	}
	if best[0].lines > maxLines {
		return "", overflow
	}
	var lines []string
	for i := 0; i < len(runes); i = best[i].next {
		lines = append(lines, strings.TrimSpace(string(runes[i:best[i].next])))
	}
	return strings.Join(lines, `\N`), nil
}
