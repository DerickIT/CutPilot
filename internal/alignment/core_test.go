package alignment

import (
	"encoding/json"
	"errors"
	"math/big"
	"reflect"
	"strings"
	"testing"
)

const goodBody = `{"characters":[{"text":"你","start":0.12,"end":0.3},{"text":"好","start":0.3,"end":0.6},{"text":"。","start":0.6,"end":0.84}],"words":[{"text":"你好。","start":0.12,"end":0.84,"loss":0.25}],"loss":0.25}`

func fixtureInput() ResultInput {
	return ResultInput{ProjectID: "0123456789abcdef0123456789abcdef", ProjectRevision: "7", InputDigest: "523ab15b19a77bf5ca306453d229edb43be820e58df12f16b265a8824f949dc4", SourceIdentityDigest: "c7da7b6b1c63eab767986c5cfbef7d7b6c6ef799ca2d13e6216afbbcbba8288c", Language: "zh-CN", SegmentationVersion: "paragraphs-v1", MediaDurationUS: "2500000"}
}
func mustText(t *testing.T, s string) TextSnapshot {
	t.Helper()
	v, err := PrepareText(s)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestParagraphGolden(t *testing.T) {
	original := "\n 第一🙂 \r\n\r\n第二段\n\t\n重句\n重句\n"
	text := mustText(t, original)
	expected := []Paragraph{
		{"p:1", 0, 1, 13, " 第一🙂 ", 0, 5},
		{"p:2", 1, 17, 26, "第二段", 6, 9},
		{"p:3", 2, 29, 35, "重句", 10, 12},
		{"p:4", 3, 36, 42, "重句", 13, 15},
	}
	if !reflect.DeepEqual(text.Paragraphs(), expected) {
		t.Fatalf("paragraphs: %#v", text.Paragraphs())
	}
	if text.Manuscript() != original || text.VendorText() != " 第一🙂 \n第二段\n重句\n重句" {
		t.Fatal("text changed")
	}
	copy := text.Paragraphs()
	copy[0].Text = "changed"
	if text.Paragraphs()[0].Text != " 第一🙂 " {
		t.Fatal("mutable snapshot exposed")
	}
	for _, tc := range []struct{ text, digest string }{
		{"甲\r\n甲", "b5c051568ea51b2fb4b59de3b4ad311231fb2aed8a078eced7a83ca7e07a3b50"},
		{"你好。", "e2f8783f9adbbdb56511ec7d316faa7ed0939d10a6b45c9335645edd4a217a01"},
	} {
		if got := mustText(t, tc.text).VendorTextDigest(); got != tc.digest {
			t.Fatalf("digest %s", got)
		}
	}
}

func TestTextBoundaries(t *testing.T) {
	for _, s := range []string{"", " \t\r\n\t", "\xff", strings.Repeat("a", MaxParagraphBytes+1), strings.Repeat("x\n", MaxParagraphs+1), strings.Repeat("x", (1<<20)+1)} {
		if _, err := PrepareText(s); !errors.Is(err, ErrInvalidManuscript) {
			t.Fatal("accepted invalid manuscript")
		}
	}
	for _, s := range []string{"\u00a0", "🙂", "e\u0301", "a\rb\r\nc\nd", strings.Repeat("x", MaxParagraphBytes), strings.Repeat("x\n", MaxParagraphs)} {
		if _, err := PrepareText(s); err != nil {
			t.Fatalf("valid boundary: %v", err)
		}
	}
	if s := mustText(t, "\r\na\r\t\r\nb\n"); s.VendorText() != "a\nb" {
		t.Fatal("newline rules")
	}
	a, b := mustText(t, "a\n \nb"), mustText(t, "a\r\nb")
	if a.VendorTextDigest() != b.VendorTextDigest() || a.Manuscript() == b.Manuscript() {
		t.Fatal("vendor digest semantics")
	}
	// The vendor digest intentionally excludes skipped raw text; an owning D0
	// input digest must still bind the entire unchanged manuscript separately.
}

func TestExactTimes(t *testing.T) {
	for _, tc := range []struct {
		raw string
		us  int64
	}{
		{"0", 0}, {"0.0000005", 0}, {"0.0000015", 2}, {"0.0000025", 2}, {"0.0012345", 1234}, {"2.5", 2500000}, {"1e-6", 1}, {"1E+0", 1000000},
	} {
		n, err := decimal(json.RawMessage(tc.raw))
		if err != nil {
			t.Fatal(err)
		}
		got, err := microseconds(n)
		if err != nil || got != tc.us {
			t.Fatalf("%s: %d %v", tc.raw, got, err)
		}
	}
	if got, err := microseconds(big.NewRat(1, 3)); err != nil || got != 333333 {
		t.Fatal("rational conversion")
	}
	for _, s := range []string{"NaN", "Infinity", "null", "true", `"1"`, `[]`, `{}`, "1e19", "1e-19", "1e999999999", strings.Repeat("1", 65)} {
		if _, err := decimal(json.RawMessage(s)); err == nil {
			t.Fatalf("accepted %s", s)
		}
	}
	if _, err := microseconds(big.NewRat(-1, 10000000)); err == nil {
		t.Fatal("rounded negative to zero")
	}
	if _, err := microseconds(new(big.Rat).SetInt(new(big.Int).Lsh(big.NewInt(1), 100))); err == nil {
		t.Fatal("overflow accepted")
	}
}

func TestCompleteResponse(t *testing.T) {
	text := mustText(t, "你好。")
	result, err := AdmitResponse(text, fixtureInput(), AudioEvidence{40000, true}, []byte(goodBody))
	if err != nil {
		t.Fatal(err)
	}
	if result.AlignmentOutcome != "complete" || len(result.Segments) != 1 || len(result.UnalignedParagraphIDs) != 0 || result.Provider.ModelID != nil {
		t.Fatal("wrong result")
	}
	s := result.Segments[0]
	if s.StartUS != "120000" || s.EndUS != "840000" || s.TranscriptText != "你好。" || s.Confidence != nil || s.MatchStatus != "unassessable" || s.ReviewStatus != "unreviewed" {
		t.Fatalf("segment %#v", s)
	}
	encoded, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(encoded), `"confidence":null`) || !strings.Contains(string(encoded), `"unaligned_paragraph_ids":[]`) {
		t.Fatal("null/empty wire")
	}
	for _, body := range []string{
		strings.ReplaceAll(goodBody, `"loss":0.25`, `"loss":-2`),
		strings.Replace(goodBody, `"text":"你好。","start":0.12,"end":0.84`, `"text":"你好。","start":0,"end":0.0000001`, 1),
		strings.Replace(goodBody, `[{"text":"你好。","start":0.12,"end":0.84,"loss":0.25}]`, `[]`, 1),
	} {
		if _, err := AdmitResponse(text, fixtureInput(), AudioEvidence{40000, true}, []byte(body)); err != nil {
			t.Fatal("valid loss/empty words", err)
		}
	}
}

func TestRepeatedParagraphsAndSeparator(t *testing.T) {
	body := `{"characters":[{"text":"甲","start":0,"end":0.1},{"text":"\n","start":0.1,"end":0.2},{"text":"甲","start":0.2,"end":0.3}],"words":[],"loss":0}`
	text := mustText(t, "甲\r\n甲")
	result, err := AdmitResponse(text, fixtureInput(), AudioEvidence{40000, true}, []byte(body))
	if err != nil {
		t.Fatal(err)
	}
	if result.Segments[0].StartUS != "0" || result.Segments[0].EndUS != "100000" || result.Segments[1].StartUS != "200000" || result.Segments[1].EndUS != "300000" {
		t.Fatal("wrong positional mapping")
	}
	for _, bad := range []string{
		strings.Replace(body, `"start":0.1,"end":0.2`, `"start":0.1,"end":0.1`, 1),
		strings.Replace(body, `"start":0.2`, `"start":0.19`, 1),
		strings.Replace(body, `{"text":"\n","start":0.1,"end":0.2},`, ``, 1),
	} {
		if r, err := AdmitResponse(text, fixtureInput(), AudioEvidence{40000, true}, []byte(bad)); !errors.Is(err, ErrInvalidResponse) || !reflect.DeepEqual(r, Result{}) {
			t.Fatal("separator was repaired")
		}
	}
}

func TestMalformedResponses(t *testing.T) {
	cases := map[string]string{
		"trailing":          goodBody + ` {}`,
		"unknown":           strings.Replace(goodBody, `"loss":0.25}`, `"loss":0.25,"url":"secret"}`, 1),
		"duplicate":         strings.Replace(goodBody, `"loss":0.25}`, `"loss":0.25,"loss":0.4}`, 1),
		"escaped duplicate": strings.Replace(goodBody, `"loss":0.25}`, `"loss":0.25,"lo\u0073s":0.4}`, 1),
		"missing":           strings.Replace(goodBody, `,"loss":0.25}`, `}`, 1),
		"null number":       strings.Replace(goodBody, `"start":0.12`, `"start":null`, 1),
		"string number":     strings.Replace(goodBody, `"start":0.12`, `"start":"0.12"`, 1),
		"bool text":         strings.Replace(goodBody, `"text":"你"`, `"text":true`, 1),
		"null text":         strings.Replace(goodBody, `"text":"你"`, `"text":null`, 1),
		"negative":          strings.Replace(goodBody, `"start":0.12`, `"start":-0.0000001`, 1),
		"reverse":           strings.Replace(goodBody, `"start":0.12`, `"start":0.4`, 1),
		"overlap":           strings.Replace(goodBody, `"start":0.3`, `"start":0.29`, 1),
		"zero punctuation":  strings.Replace(goodBody, `"start":0.6,"end":0.84`, `"start":0.6,"end":0.6`, 1),
		"collapse":          strings.Replace(goodBody, `"start":0.12,"end":0.3`, `"start":0.0000001,"end":0.0000002`, 1),
		"past wav":          strings.Replace(goodBody, `"end":0.84`, `"end":3`, 1),
		"multi scalar":      strings.Replace(goodBody, `"text":"你"`, `"text":"你好"`, 1),
		"wrong text":        strings.Replace(goodBody, `"text":"你"`, `"text":"他"`, 1),
		"high surrogate":    strings.Replace(goodBody, `"text":"你"`, `"text":"\ud800"`, 1),
		"low surrogate":     strings.Replace(goodBody, `"text":"你"`, `"text":"\udc00"`, 1),
		"bad utf8":          strings.Replace(goodBody, "你", string([]byte{0xff}), 1),
		"null chars":        `{"characters":null,"words":[],"loss":0}`,
		"null words":        strings.Replace(goodBody, `"words":[{"text":"你好。","start":0.12,"end":0.84,"loss":0.25}]`, `"words":null`, 1),
		"word zero":         strings.Replace(goodBody, `"text":"你好。","start":0.12`, `"text":"你好。","start":0.84`, 1),
		"word empty":        strings.Replace(goodBody, `"text":"你好。"`, `"text":""`, 1),
		"exponent":          strings.Replace(goodBody, `"loss":0.25`, `"loss":1e19`, 1),
		"deep":              strings.Repeat("[", 18) + strings.Repeat("]", 18),
		"top null":          "null",
	}
	text := mustText(t, "你好。")
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			result, err := AdmitResponse(text, fixtureInput(), AudioEvidence{40000, true}, []byte(body))
			if !errors.Is(err, ErrInvalidResponse) || !reflect.DeepEqual(result, Result{}) {
				t.Fatalf("got %v %#v", err, result)
			}
			if strings.Contains(err.Error(), "secret") {
				t.Fatal("unsafe error")
			}
		})
	}
	if _, err := AdmitResponse(text, fixtureInput(), AudioEvidence{40000, true}, []byte(strings.Repeat(" ", MaxResponseBytes+1))); !errors.Is(err, ErrResponseTooLarge) {
		t.Fatal("response cap")
	}
}

func TestUnicodeReconstruction(t *testing.T) {
	for _, tc := range []struct {
		text, character string
		valid           bool
	}{
		{"🙂", `\ud83d\ude42`, true}, {"\ufffd", `\ufffd`, true}, {"é", `e`, false}, {"e\u0301", `é`, false}, {"\\ud800", `\ud800`, false},
	} {
		body := `{"characters":[{"text":"` + tc.character + `","start":0,"end":1}],"words":[],"loss":0}`
		_, err := AdmitResponse(mustText(t, tc.text), fixtureInput(), AudioEvidence{40000, true}, []byte(body))
		if (err == nil) != tc.valid {
			t.Fatalf("Unicode case %q: %v", tc.text, err)
		}
	}
}

func TestInputAndTimebaseRejection(t *testing.T) {
	text := mustText(t, "你好。")
	for _, audio := range []AudioEvidence{{0, true}, {-1, true}, {40000, false}, {40001, true}, {9600001, true}} {
		if _, err := AdmitResponse(text, fixtureInput(), audio, []byte(goodBody)); !errors.Is(err, ErrTimebaseUnsupported) {
			t.Fatal("bad evidence accepted", audio, err)
		}
	}
	for _, mutate := range []func(*ResultInput){
		func(v *ResultInput) { v.MediaDurationUS = "01" }, func(v *ResultInput) { v.MediaDurationUS = "600000001" }, func(v *ResultInput) { v.ProjectRevision = "9223372036854775808" }, func(v *ResultInput) { v.InputDigest = "secret" }, func(v *ResultInput) { v.SegmentationVersion = "new" }, func(v *ResultInput) { v.Language = "en\nsecret" }, func(v *ResultInput) { v.ProjectID = "" },
	} {
		input := fixtureInput()
		mutate(&input)
		if _, err := AdmitResponse(text, input, AudioEvidence{40000, true}, []byte(goodBody)); !errors.Is(err, ErrInvalidInput) {
			t.Fatal("bad input accepted", err)
		}
	}
	if _, err := AdmitResponse(TextSnapshot{}, fixtureInput(), AudioEvidence{40000, true}, []byte(goodBody)); !errors.Is(err, ErrInvalidInput) {
		t.Fatal("zero snapshot")
	}
	// Last sample duration is exact, not its rounded microsecond counterpart.
	body := `{"characters":[{"text":"x","start":0,"end":0.000063}],"words":[],"loss":0}`
	if _, err := AdmitResponse(mustText(t, "x"), fixtureInput(), AudioEvidence{1, true}, []byte(body)); !errors.Is(err, ErrInvalidResponse) {
		t.Fatal("clamped to WAV sample boundary")
	}
	body = strings.Replace(body, "0.000063", "0.0000625", 1)
	r, err := AdmitResponse(mustText(t, "x"), fixtureInput(), AudioEvidence{1, true}, []byte(body))
	if err != nil || r.Segments[0].EndUS != "62" {
		t.Fatal("exact sample edge", err)
	}
}

func FuzzResponseNeverRepairsOrPanics(f *testing.F) {
	f.Add([]byte(goodBody))
	f.Add([]byte(`{"characters":null}`))
	f.Add([]byte(`"\ud800"`))
	text, _ := PrepareText("你好。")
	f.Fuzz(func(t *testing.T, body []byte) {
		r, err := AdmitResponse(text, fixtureInput(), AudioEvidence{40000, true}, body)
		if err != nil {
			if !reflect.DeepEqual(r, Result{}) {
				t.Fatal("partial result on error")
			}
			return
		}
		if len(r.Segments) != 1 || r.Segments[0].TranscriptText != "你好。" || r.AlignmentOutcome != "complete" {
			t.Fatal("repaired response")
		}
	})
}
