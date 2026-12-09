//go:build windows

package app

import (
	"encoding/base64"
	"encoding/json"
	"testing"
)

func TestInspectPreviewFrameValidationAndFixtureUnavailable(t *testing.T) {
	service := NewService()
	tests := []struct {
		name    string
		request PreviewFrameRequest
		code    string
	}{
		{
			name:    "negative time",
			request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "-1"},
			code:    "time_out_of_range",
		},
		{
			name:    "time at duration",
			request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "10000000"},
			code:    "time_out_of_range",
		},
		{
			name:    "stale revision",
			request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "1", TimeUS: "1000000"},
			code:    "stale_revision",
		},
		{
			name:    "project mismatch",
			request: PreviewFrameRequest{ProjectID: "other-project", Revision: "0", TimeUS: "1000000"},
			code:    "project_mismatch",
		},
		{
			name:    "project required",
			request: PreviewFrameRequest{Revision: "0", TimeUS: "1000000"},
			code:    "project_id_required",
		},
		{
			name:    "revision signed value",
			request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "-1", TimeUS: "1000000"},
			code:    "invalid_revision",
		},
		{
			name:    "time malformed value",
			request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "1.5"},
			code:    "invalid_time",
		},
		{
			name:    "fixture unavailable",
			request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "1000000"},
			code:    "preview_unavailable",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := service.InspectPreviewFrame(test.request)
			if response.OK || response.Data != nil || response.Error == nil {
				t.Fatalf("response = %#v, want failure envelope", response)
			}
			if response.Error.Code != test.code {
				t.Fatalf("error code = %q, want %q", response.Error.Code, test.code)
			}
		})
	}
}

func TestInspectPreviewFrameDecimalWireValuesAndEnvelope(t *testing.T) {
	service := NewService()
	request := PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "9999999"}
	encoded, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != `{"project_id":"fixture-project","revision":"0","time_us":"9999999"}` {
		t.Fatalf("request JSON = %s", encoded)
	}

	response := service.InspectPreviewFrame(request)
	encoded, err = json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"ok":false,"error":{"code":"preview_unavailable","message":"preview frame rendering is unavailable"}}`
	if string(encoded) != want {
		t.Fatalf("response JSON = %s, want %s", encoded, want)
	}
}

func TestPreviewFrameSuccessRequiresBoundedPNGData(t *testing.T) {
	valid := PreviewFrameData{
		Image:          base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\n")),
		MIMEType:       previewFrameMIMEType,
		Encoding:       previewFrameEncoding,
		TimeUS:         "1000000",
		SourceRevision: "0",
		Width:          1920,
		Height:         1080,
	}
	response := previewFrameSuccess(valid)
	if !response.OK || response.Data == nil || response.Data.Image == "" {
		t.Fatalf("valid response = %#v", response)
	}
	if response.Data.Encoding != "base64" || response.Data.MIMEType != "image/png" {
		t.Fatalf("response contract = %#v", response.Data)
	}

	invalid := valid
	invalid.Image = ""
	response = previewFrameSuccess(invalid)
	if response.OK || response.Error == nil || response.Error.Code != "invalid_preview" {
		t.Fatalf("empty image response = %#v", response)
	}

	invalid = valid
	invalid.Image = base64.StdEncoding.EncodeToString([]byte("not a png"))
	response = previewFrameSuccess(invalid)
	if response.OK || response.Error == nil || response.Error.Code != "invalid_preview" {
		t.Fatalf("non-PNG image response = %#v", response)
	}
}
