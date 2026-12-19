// Package captions converts segment transcripts into basic-ass subtitles.
package captions

import (
	"bytes"
	"errors"
	"fmt"
	"strings"
	"unicode"

	"cutpilot/internal/domain"
)

// The compositor must supply the verified Noto Sans SC font to libass. WrapStyle 2
// disables automatic wrapping; only the line breaks inserted by layout are active.
const header = `[Script Info]
ScriptType: v4.00+
WrapStyle: 2
ScaledBorderAndShadow: yes
PlayResX: %d
PlayResY: %d

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Basic,Noto Sans SC,60,&H00FFFFFF,&H00FFFFFF,&H00141414,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,72,72,%d,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`

// GenerateASS returns UTF-8 subtitles for the project's 1080p output preset.
// The caller checks approval and captions.enabled. Each segment produces one
// event, never inferred word timings. Errors return no partial track or user text.
func GenerateASS(project domain.Project, transcript domain.Transcript) ([]byte, error) {
	if project.Width <= 0 || project.Height <= 0 || project.Width == project.Height {
		return nil, errors.New("invalid project orientation")
	}
	if err := transcript.Validate(project); err != nil {
		return nil, err
	}
	width, height, bottom := 1920, 1080, 90
	if project.Width < project.Height {
		width, height, bottom = 1080, 1920, 180
	}

	var out bytes.Buffer
	fmt.Fprintf(&out, header, width, height, bottom)
	var previousEnd int64
	for i, segment := range transcript.Segments {
		// Quantize both sides of a shared boundary identically. Never extend
		// an event beyond the source or turn a tiny cue into a zero-length one.
		start, end := segment.StartMS/10, segment.EndMS/10
		if segment.StartMS < previousEnd || end <= start || end >= 10*360000 {
			return nil, fmt.Errorf("segment %d: overlapping or unrepresentable ASS timing", i)
		}
		text, err := layout(segment.Text, width-2*72)
		if err != nil {
			return nil, fmt.Errorf("segment %d: %w", i, err)
		}
		fmt.Fprintf(&out, "Dialogue: 0,%s,%s,Basic,,0,0,0,,%s\n", assTime(start), assTime(end), text)
		previousEnd = segment.EndMS
	}
	return out.Bytes(), nil
}

func assTime(cs int64) string {
	return fmt.Sprintf("%d:%02d:%02d.%02d", cs/360000, cs/6000%60, cs/100%60, cs%100)
}

// Doubling a backslash is not a reliable escape for libass (notably \N).
// Use visible full-width equivalents for override and path delimiters. No
// untrusted string is used as a filter argument, filename, style or event field.
func plainText(text string) string {
	text = strings.Map(func(r rune) rune {
		switch r {
		case '\\':
			return '＼'
		case '/':
			return '／'
		case '{':
			return '｛'
		case '}':
			return '｝'
		}
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return ' '
		}
		return r
	}, text)
	return strings.Join(strings.Fields(text), " ")
}
