package transcript

import (
	"strings"
	"testing"

	"example.com/cutpilot/internal/domain"
)

func TestParseJSONStrictTimedWords(t *testing.T) {
	words, err := ParseJSON([]byte(`{"words":[{"text":"你好","start_us":0,"end_us":1000000},{"id":"w2","text":"世界","start_us":1000000,"end_us":2000000}]}`), 3_000_000)
	if err != nil {
		t.Fatal(err)
	}
	if len(words) != 2 || words[0].ID != "word-000001" || words[1].ID != "w2" {
		t.Fatalf("words = %#v", words)
	}
}

func TestParseJSONRejectsTrailingUnknownAndInvalidRanges(t *testing.T) {
	cases := []string{
		`{"words":[{"text":"x","start_us":0,"end_us":1}]} {"extra":true}`,
		`{"words":[{"text":"x","start_us":0,"end_us":1,"unknown":true}]}`,
		`{"words":[{"text":"x","start_us":-1,"end_us":1}]}`,
		`{"words":[{"text":"x","start_us":0,"end_us":4},{"text":"y","start_us":3,"end_us":5}]}`,
	}
	for _, input := range cases {
		if _, err := ParseJSON([]byte(input), 10); err == nil {
			t.Fatalf("accepted invalid transcript: %s", input)
		}
	}
}

func TestReadBoundedRejectsOversizeInput(t *testing.T) {
	if _, err := ReadBounded(strings.NewReader(strings.Repeat("x", MaxBytes+1))); err == nil {
		t.Fatal("accepted oversized reader input")
	}
	data, err := ReadBounded(strings.NewReader(`{"words":[]}`))
	if err != nil || string(data) != `{"words":[]}` {
		t.Fatalf("ReadBounded = %q, %v", data, err)
	}
}

func TestParseJSONRejectsOversizeAndOutOfBounds(t *testing.T) {
	if _, err := ParseJSON([]byte(strings.Repeat("x", MaxBytes+1)), 10); err == nil {
		t.Fatal("accepted oversized transcript")
	}
	if _, err := ParseJSON([]byte(`{"words":[{"text":"x","start_us":0,"end_us":11}]}`), domain.US(10)); err == nil {
		t.Fatal("accepted out-of-bounds transcript")
	}
}
