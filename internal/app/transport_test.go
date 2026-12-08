package app

import (
	"encoding/json"
	"reflect"
	"testing"

	"example.com/cutpilot/internal/domain"
)

type responseFixture struct {
	Revision uint64 `json:"revision"`
}

func TestSuccessResponseInvariantAndJSONShape(t *testing.T) {
	response := Success(responseFixture{Revision: 7}, "stale cache")
	if !response.OK || response.Error != nil || response.Data == nil {
		t.Fatalf("success invariant violated: %#v", response)
	}
	encoded, err := json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"ok":true,"data":{"revision":7},"warnings":["stale cache"]}`
	if string(encoded) != want {
		t.Fatalf("JSON shape = %s, want %s", encoded, want)
	}

	withoutData := SuccessWithoutData[ProjectSummary]("queued")
	if !withoutData.OK || withoutData.Error != nil || withoutData.Data != nil {
		t.Fatalf("success-without-data invariant violated: %#v", withoutData)
	}
	encoded, err = json.Marshal(withoutData)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != `{"ok":true,"warnings":["queued"]}` {
		t.Fatalf("JSON without data = %s", encoded)
	}
}

func TestFailureResponseInvariantAndJSONShape(t *testing.T) {
	response := Failure[ProjectSummary](Error{
		Code:    "invalid_range",
		Path:    "range.start_us",
		Message: "start must be before end",
		Hint:    "provide a non-empty range",
	}, "using project bounds")
	if response.OK || response.Data != nil || response.Error == nil {
		t.Fatalf("failure invariant violated: %#v", response)
	}
	encoded, err := json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"ok":false,"warnings":["using project bounds"],"error":{"code":"invalid_range","path":"range.start_us","message":"start must be before end","hint":"provide a non-empty range"}}`
	if string(encoded) != want {
		t.Fatalf("JSON shape = %s, want %s", encoded, want)
	}
}

func TestReadCapabilities(t *testing.T) {
	want := []string{
		CapabilityProjectSummary,
		CapabilityGetTranscriptRange,
		CapabilityFindWords,
		CapabilityGetScenePlan,
		CapabilityGetTimeline,
		CapabilitySearchTemplates,
		CapabilityGetTemplateSchema,
		CapabilityGetCleanupProposals,
		CapabilityInspectPreviewFrame,
	}
	got := ReadCapabilities()
	if !reflect.DeepEqual(got[:], want) {
		t.Fatalf("capabilities = %#v, want %#v", got, want)
	}
}

func TestPortsUseDomainTypes(t *testing.T) {
	request := TranscriptRangeRequest{Range: domain.Range{Start: 1, End: 2}}
	if request.Range.Start != domain.US(1) {
		t.Fatalf("unexpected domain range: %#v", request)
	}
}
