package media

import (
	"context"
	"reflect"
	"testing"
)

func TestProbeForAssetAcceptsSingleMediaKindAndRejectsWrongStream(t *testing.T) {
	fixtures := []struct {
		name, kind, output string
		wantError          bool
	}{
		{"video-only", "video", `{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1280,"height":720}],"format":{"duration":"2.0","format_name":"mp4"}}`, false},
		{"audio-only", "audio", `{"streams":[{"index":0,"codec_type":"audio","codec_name":"aac"}],"format":{"duration":"2.0","format_name":"mp3"}}`, false},
		{"audio-as-video", "video", `{"streams":[{"index":0,"codec_type":"audio","codec_name":"aac"}],"format":{"duration":"2.0","format_name":"mp4"}}`, true},
		{"video-as-audio", "audio", `{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1,"height":1}],"format":{"duration":"2.0","format_name":"mp4"}}`, true},
	}
	for _, fixture := range fixtures {
		t.Run(fixture.name, func(t *testing.T) {
			service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
				return ProcessResult{Stdout: []byte(fixture.output)}, nil
			}}})
			if err != nil {
				t.Fatal(err)
			}
			_, err = service.ProbeForAsset(context.Background(), ProbeRequest{MediaPath: "asset"}, fixture.kind)
			if (err != nil) != fixture.wantError {
				t.Fatalf("ProbeForAsset error = %v, want error %v", err, fixture.wantError)
			}
		})
	}
}

func TestProbeBasicDoesNotRequireDetailedTimingMetadata(t *testing.T) {
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
		return ProcessResult{Stdout: []byte(`{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1280,"height":720},{"index":1,"codec_type":"audio","codec_name":"aac"}],"format":{"duration":"2.0","format_name":"mp4"}}`)}, nil
	}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.ProbeBasic(context.Background(), ProbeRequest{MediaPath: "video.mp4"}); err != nil {
		t.Fatalf("basic probe rejected valid C1 metadata: %v", err)
	}
}

func TestProbeBasicRejectsMalformedOrIncompleteMetadata(t *testing.T) {
	fixtures := []string{
		`{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1,"height":1},{"index":1,"codec_type":"audio","codec_name":"aac"}],"format":{"duration":"1","format_name":"mp4"}} trailing`,
		`{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1,"height":1}],"format":{"duration":"1","format_name":"mp4"}}`,
		`{"streams":[{"index":0,"codec_type":"audio","codec_name":"aac"}],"format":{"duration":"1","format_name":"mp4"}}`,
		`{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":0,"height":1},{"index":1,"codec_type":"audio","codec_name":"aac"}],"format":{"duration":"1","format_name":"mp4"}}`,
	}
	for _, fixture := range fixtures {
		runner := fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
			return ProcessResult{Stdout: []byte(fixture)}, nil
		}}
		service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: runner})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := service.ProbeBasic(context.Background(), ProbeRequest{MediaPath: "video.mp4"}); err == nil {
			t.Fatalf("accepted malformed/basic-invalid fixture %q", fixture)
		}
	}
}

func TestProbeBasicUsesStreamFormatOnlyAndAcceptsNoPackets(t *testing.T) {
	var got []string
	runner := fakeRunner{run: func(_ context.Context, _ string, args []string) (ProcessResult, error) {
		got = append([]string(nil), args...)
		return ProcessResult{Stdout: []byte(`{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"time_base":"1/90000"},{"index":1,"codec_type":"audio","codec_name":"aac","time_base":"1/48000"}],"format":{"duration":"1.25","format_name":"mov,mp4"}}`)}, nil
	}}
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	result, err := service.ProbeBasic(context.Background(), ProbeRequest{MediaPath: "素材 video.mp4"})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"-v", "error", "-show_streams", "-show_format", "-of", "json", "-i", "素材 video.mp4"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("argv = %#v, want %#v", got, want)
	}
	if result.DurationUS != 1_250_000 || len(result.Packets) != 0 {
		t.Fatalf("result = %#v", result)
	}
}
