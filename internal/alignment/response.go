package alignment

import (
	"encoding/json"
	"math/big"
	"regexp"
	"strconv"
	"unicode/utf8"
)

// ResultInput is trusted backend snapshot metadata, not a UI/provider request.
// Its digests must have been derived by the snapshot owner using D0 JCS.
// This core does not build AlignmentInputV1 or prove a digest's provenance.
type ResultInput struct {
	ProjectID            string `json:"project_id"`
	ProjectRevision      string `json:"project_revision"`
	InputDigest          string `json:"input_digest"`
	SourceIdentityDigest string `json:"source_identity_digest"`
	Language             string `json:"language"`
	SegmentationVersion  string `json:"segmentation_version"`
	MediaDurationUS      string `json:"media_duration_us"`
}

// AudioEvidence describes prevalidated extraction facts. Setting IdentityZero
// does not verify a file; production evidence acquisition is a later slice.
type AudioEvidence struct {
	SampleCount  int64
	IdentityZero bool
}

type Provider struct {
	ProviderID string  `json:"provider_id"`
	ModelID    *string `json:"model_id"`
}
type Segment struct {
	ParagraphID    string   `json:"paragraph_id"`
	TranscriptText string   `json:"transcript_text"`
	StartUS        string   `json:"start_us"`
	EndUS          string   `json:"end_us"`
	Confidence     *float64 `json:"confidence"`
	MatchStatus    string   `json:"match_status"`
	ReviewStatus   string   `json:"review_status"`
}
type Result struct {
	SchemaVersion         int         `json:"schema_version"`
	Provider              Provider    `json:"provider"`
	Input                 ResultInput `json:"input"`
	Segments              []Segment   `json:"segments"`
	UnalignedParagraphIDs []string    `json:"unaligned_paragraph_ids"`
	AlignmentOutcome      string      `json:"alignment_outcome"`
	Warnings              []string    `json:"warnings"`
}

var hexID = regexp.MustCompile(`^[0-9a-f]{32}$`)
var digestID = regexp.MustCompile(`^[0-9a-f]{64}$`)
var unsigned = regexp.MustCompile(`^(0|[1-9][0-9]*)$`)

// Canonical language selection belongs to the backend snapshot owner; this
// package only checks a bounded, nonempty ASCII tag envelope.
var languageTag = regexp.MustCompile(`^[A-Za-z0-9]{1,8}(-[A-Za-z0-9]{1,8})*$`)

func sourceDuration(input ResultInput) (int64, error) {
	if !hexID.MatchString(input.ProjectID) || !digestID.MatchString(input.InputDigest) || !digestID.MatchString(input.SourceIdentityDigest) || !unsigned.MatchString(input.ProjectRevision) || !unsigned.MatchString(input.MediaDurationUS) || input.SegmentationVersion != "paragraphs-v1" || len(input.Language) > 255 || !languageTag.MatchString(input.Language) {
		return 0, ErrInvalidInput
	}
	if _, err := strconv.ParseInt(input.ProjectRevision, 10, 64); err != nil {
		return 0, ErrInvalidInput
	}
	duration, err := strconv.ParseInt(input.MediaDurationUS, 10, 64)
	if err != nil || duration <= 0 || duration > MaxDurationUS {
		return 0, ErrInvalidInput
	}
	return duration, nil
}

// AdmitResponse validates an in-memory provider body and returns all segments
// or a zero Result and safe error. It does not publish or persist anything.
// The caller owns consent, snapshot currentness, canonical language selection,
// input/source digest construction and the origin of extraction evidence.
func AdmitResponse(text TextSnapshot, input ResultInput, audio AudioEvidence, body []byte) (Result, error) {
	duration, err := sourceDuration(input)
	if err != nil {
		return Result{}, err
	}
	if len(text.paragraphs) == 0 || text.vendorText == "" {
		return Result{}, ErrInvalidInput
	}
	if !audio.IdentityZero || audio.SampleCount <= 0 || audio.SampleCount > MaxDurationUS*16000/1000000 {
		return Result{}, ErrTimebaseUnsupported
	}
	wav := big.NewRat(audio.SampleCount, 16000)
	source := big.NewRat(duration, 1000000)
	if wav.Cmp(source) > 0 {
		return Result{}, ErrTimebaseUnsupported
	}
	if err := checkJSON(body); err != nil {
		return Result{}, err
	}
	top, err := object(body, "characters", "words", "loss")
	if err != nil {
		return Result{}, err
	}
	if _, err := decimal(top["loss"]); err != nil {
		return Result{}, err
	}
	runes := []rune(text.vendorText)
	chars, err := array(top["characters"], len(runes))
	if err != nil || len(chars) != len(runes) {
		return Result{}, ErrInvalidResponse
	}
	// Only aggregate per paragraph, not a second full array of timestamp objects.
	segments := make([]Segment, len(text.paragraphs))
	pindex := 0
	times := timeline{duration: wav, sourceUS: duration}
	for i, raw := range chars {
		item, err := object(raw, "text", "start", "end")
		if err != nil {
			return Result{}, err
		}
		var value string
		if json.Unmarshal(item["text"], &value) != nil || utf8.RuneCountInString(value) != 1 {
			return Result{}, ErrInvalidResponse
		}
		r, _ := utf8.DecodeRuneInString(value)
		if r != runes[i] {
			return Result{}, ErrInvalidResponse
		}
		span, err := times.admit(item["start"], item["end"])
		if err != nil {
			return Result{}, err
		}
		for pindex < len(text.paragraphs) && i >= text.paragraphs[pindex].EndRune {
			pindex++
		}
		if pindex >= len(text.paragraphs) {
			return Result{}, ErrInvalidResponse
		}
		p := text.paragraphs[pindex]
		if i < p.StartRune {
			continue
		} // validated synthetic LF, excluded from paragraph
		if i == p.StartRune {
			segments[pindex] = Segment{ParagraphID: p.ID, TranscriptText: p.Text, StartUS: strconv.FormatInt(span.start, 10), Confidence: nil, MatchStatus: "unassessable", ReviewStatus: "unreviewed"}
		}
		segments[pindex].EndUS = strconv.FormatInt(span.end, 10)
	}
	words, err := array(top["words"], 1<<20)
	if err != nil {
		return Result{}, err
	}
	wordTimes := timeline{duration: wav, sourceUS: duration}
	for _, raw := range words {
		item, err := object(raw, "text", "start", "end", "loss")
		if err != nil {
			return Result{}, err
		}
		var value string
		if json.Unmarshal(item["text"], &value) != nil || value == "" || len(value) > MaxParagraphBytes {
			return Result{}, ErrInvalidResponse
		}
		if _, err := decimal(item["loss"]); err != nil {
			return Result{}, err
		}
		if _, _, err := wordTimes.exact(item["start"], item["end"]); err != nil {
			return Result{}, err
		}
	}
	result := Result{SchemaVersion: 1, Provider: Provider{ProviderID: "elevenlabs"}, Input: input, Segments: segments, UnalignedParagraphIDs: []string{}, AlignmentOutcome: "complete", Warnings: []string{"confidence_unknown"}}
	encoded, err := json.Marshal(result)
	if err != nil || len(encoded) > MaxResponseBytes {
		return Result{}, ErrInvalidResponse
	}
	return result, nil
}
