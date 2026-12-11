//go:build windows

package app

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"testing"

	"example.com/cutpilot/internal/media"
)

type previewTestRunner struct{}

func (previewTestRunner) Run(_ context.Context, _ string, args []string) (media.ProcessResult, error) {
	file, err := os.Create(args[len(args)-1])
	if err != nil {
		return media.ProcessResult{}, err
	}
	defer file.Close()
	frame := image.NewRGBA(image.Rect(0, 0, 2, 2))
	for y := range 2 {
		for x := range 2 {
			frame.Set(x, y, color.RGBA{R: 20, G: 40, B: 60, A: 255})
		}
	}
	return media.ProcessResult{}, png.Encode(file, frame)
}

func previewServiceWithRunner(t *testing.T) *Service {
	t.Helper()
	service := NewService()
	video, err := os.CreateTemp(t.TempDir(), "source-*.mp4")
	if err != nil {
		t.Fatal(err)
	}
	if err := video.Close(); err != nil {
		t.Fatal(err)
	}
	service.mu.Lock()
	asset := service.project.State.Assets["a1"]
	asset.SourcePath = video.Name()
	service.project.State.Assets["a1"] = asset
	service.previewRunner = previewTestRunner{}
	service.mu.Unlock()
	return service
}

func TestInspectPreviewFrameValidation(t *testing.T) {
	service := previewServiceWithRunner(t)
	tests := []struct {
		name    string
		request PreviewFrameRequest
		code    string
	}{
		{name: "negative time", request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "-1"}, code: "time_out_of_range"},
		{name: "time at duration", request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "10000000"}, code: "time_out_of_range"},
		{name: "stale revision", request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "1", TimeUS: "1000000"}, code: "stale_revision"},
		{name: "project mismatch", request: PreviewFrameRequest{ProjectID: "other-project", Revision: "0", TimeUS: "1000000"}, code: "project_mismatch"},
		{name: "project required", request: PreviewFrameRequest{Revision: "0", TimeUS: "1000000"}, code: "project_id_required"},
		{name: "revision signed value", request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "-1", TimeUS: "1000000"}, code: "invalid_revision"},
		{name: "time malformed value", request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "1.5"}, code: "invalid_time"},
		{name: "valid time", request: PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "1000000"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := service.InspectPreviewFrame(test.request)
			if test.code == "" {
				if !response.OK || response.Data == nil || response.Data.SourceRevision != "0" || response.Data.TimeUS != "1000000" {
					t.Fatalf("successful response = %#v", response)
				}
				return
			}
			if response.OK || response.Data != nil || response.Error == nil || response.Error.Code != test.code {
				t.Fatalf("response = %#v, want failure code %q", response, test.code)
			}
		})
	}
}

func TestInspectPreviewFrameDecimalWireValuesAndEnvelope(t *testing.T) {
	service := previewServiceWithRunner(t)
	request := PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "9999999"}
	encoded, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != `{"project_id":"fixture-project","revision":"0","time_us":"9999999"}` {
		t.Fatalf("request JSON = %s", encoded)
	}
	response := service.InspectPreviewFrame(request)
	if !response.OK || response.Data == nil {
		t.Fatalf("response = %#v", response)
	}
	encoded, err = json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	var decoded PreviewFrameResponse
	if err := json.Unmarshal(encoded, &decoded); err != nil || decoded.Data == nil || decoded.Data.SourceRevision != "0" {
		t.Fatalf("response JSON = %s (decode error %v)", encoded, err)
	}
}

func TestInspectPreviewFrameHonorsCancellation(t *testing.T) {
	service := previewServiceWithRunner(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	response := service.inspectPreviewFrameContext(ctx, PreviewFrameRequest{ProjectID: "fixture-project", Revision: "0", TimeUS: "1000000"})
	if response.OK || response.Error == nil || response.Error.Code != "preview_cancelled" {
		t.Fatalf("cancelled response = %#v", response)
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
