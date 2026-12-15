// Package alignment implements the IO-free D1-T1 file/text conversion core.
// It does not authorize requests, inspect media, or provide a network transport.
package alignment

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"unicode/utf8"

	"example.com/cutpilot/internal/domain"
)

var (
	ErrInvalidManuscript   = errors.New("invalid_manuscript")
	ErrInvalidInput        = errors.New("invalid_input")
	ErrInvalidResponse     = errors.New("alignment_invalid")
	ErrResponseTooLarge    = errors.New("alignment_response_too_large")
	ErrTimebaseUnsupported = errors.New("media_timebase_unsupported")
)

const (
	MaxParagraphBytes       = 16 << 10
	MaxParagraphs           = 10000
	MaxResponseBytes        = 8 << 20
	MaxDurationUS     int64 = 600000000
)

// Paragraph offsets refer to the unchanged manuscript; rune ranges refer to
// the transformed vendor text. Separator LF runes belong to no paragraph.
type Paragraph struct {
	ID        string
	Order     int
	StartByte int
	EndByte   int
	Text      string
	StartRune int
	EndRune   int
}

// TextSnapshot is immutable to callers. Its private fields prevent mismatched
// text, ranges and digest from being passed to response admission.
type TextSnapshot struct {
	manuscript   string
	vendorText   string
	vendorDigest string
	paragraphs   []Paragraph
}

func (s TextSnapshot) Manuscript() string       { return s.manuscript }
func (s TextSnapshot) VendorText() string       { return s.vendorText }
func (s TextSnapshot) VendorTextDigest() string { return s.vendorDigest }
func (s TextSnapshot) Paragraphs() []Paragraph  { return append([]Paragraph(nil), s.paragraphs...) }

// PrepareText implements paragraphs-v1 without normalization or media IO.
// B1's UTF-8/size rules are reused; the adapter imposes its narrower segment limit.
func PrepareText(manuscript string) (TextSnapshot, error) {
	if !utf8.ValidString(manuscript) || len(manuscript) > domain.B1MaxManuscriptBytes {
		return TextSnapshot{}, ErrInvalidManuscript
	}
	var paragraphs []Paragraph
	var vendor strings.Builder
	runeOffset := 0
	for start := 0; start < len(manuscript); {
		end := start
		for end < len(manuscript) && manuscript[end] != '\r' && manuscript[end] != '\n' {
			end++
		}
		text := manuscript[start:end]
		if strings.Trim(text, " \t") != "" {
			if len(text) > MaxParagraphBytes || len(paragraphs) >= MaxParagraphs {
				return TextSnapshot{}, ErrInvalidManuscript
			}
			if len(paragraphs) > 0 {
				vendor.WriteByte('\n')
				runeOffset++
			}
			size := utf8.RuneCountInString(text)
			paragraphs = append(paragraphs, Paragraph{
				ID: "p:" + strconv.Itoa(len(paragraphs)+1), Order: len(paragraphs),
				StartByte: start, EndByte: end, Text: text, StartRune: runeOffset, EndRune: runeOffset + size,
			})
			vendor.WriteString(text)
			runeOffset += size
		}
		start = end
		if start < len(manuscript) {
			if manuscript[start] == '\r' && start+1 < len(manuscript) && manuscript[start+1] == '\n' {
				start++
			}
			start++
		}
	}
	if len(paragraphs) == 0 {
		return TextSnapshot{}, ErrInvalidManuscript
	}
	text := vendor.String()
	if len(text) > domain.B1MaxManuscriptBytes {
		return TextSnapshot{}, ErrInvalidManuscript
	}
	sum := sha256.Sum256([]byte("vendor-text-v1\n" + text))
	return TextSnapshot{manuscript, text, hex.EncodeToString(sum[:]), paragraphs}, nil
}
