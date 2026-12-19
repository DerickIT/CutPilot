package media

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const metadata = `{
 "format":{"format_name":"mov,mp4,m4a,3gp,3g2,mj2","duration":"60.000000","tags":{"major_brand":"mp42"}},
 "streams":[
  {"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"avg_frame_rate":"30000/1001","r_frame_rate":"30000/1001","tags":{"rotate":"-90"}},
  {"index":1,"codec_type":"audio","codec_name":"aac","sample_rate":"44100","channels":2}
 ]}`

func TestMetadata(t *testing.T) {
	for _, tc := range []struct {
		name, from, to string
		want           error
	}{
		{"invalid_json", "{", "[", ErrInvalidMedia},
		{"mov", "mp42", "qt  ", ErrNotMP4},
		{"not_mp4", "mov,mp4", "notmp4", ErrNotMP4},
		{"cover_only", `"width":1920`, `"disposition":{"attached_pic":1},"width":1920`, ErrNoVideo},
		{"hevc", "h264", "hevc", ErrCodec},
		{"opus", "aac", "opus", ErrCodec},
		{"bad_channels", `"channels":2`, `"channels":0`, ErrInvalidMedia},
		{"missing_audio", `"audio"`, `"data"`, ErrNoAudio},
		{"bad_dimensions", `"width":1920`, `"width":0`, ErrInvalidMedia},
		{"bad_fps", "30000/1001", "30/0", ErrInvalidMedia},
		{"bad_index", `"index":1`, `"index":0`, ErrInvalidMedia},
		{"bad_angle", "-90", "45", ErrRotation},
		{"invalid_angle", "-90", "missing", ErrRotation},
		{"short", "60.000000", "29.999999", ErrDuration},
		{"long", "60.000000", "60.000001", ErrDuration},
		{"nan", "60.000000", "NaN", ErrInvalidMedia},
		{"infinite", "60.000000", "Inf", ErrInvalidMedia},
		{"no_duration", "60.000000", "N/A", ErrInvalidMedia},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := strings.Replace(metadata, tc.from, tc.to, 1)
			if _, err := parseProbe([]byte(data)); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}

func TestFrameRateRotationAndWarnings(t *testing.T) {
	info, err := parseProbe([]byte(metadata))
	if err != nil || info.Width != 1080 || info.Height != 1920 || info.Rotation != 270 || info.DurationMS != 60000 || info.FPS != 30000.0/1001 || len(info.Warnings) != 0 {
		t.Fatalf("legacy rotate tag: %+v, %v", info, err)
	}
	data := strings.Replace(metadata, `"r_frame_rate":"30000/1001"`, `"r_frame_rate":"30/1","color_transfer":"smpte2084","side_data_list":[{}, {"rotation":180}]`, 1)
	data = strings.Replace(data, `"index":1`, `"index":1,"codec_type":"audio","codec_name":"opus"},{"index":2`, 1)
	info, err = parseProbe([]byte(data))
	if err != nil || info.Width != 1920 || info.Height != 1080 || info.Rotation != 180 || info.AudioStream != 2 || len(info.Warnings) != 2 {
		t.Fatalf("display matrix, AAC track or VFR/HDR warnings: %+v, %v", info, err)
	}
}

func TestPathAndCancellation(t *testing.T) {
	dir := t.TempDir()
	for _, tc := range []struct {
		probe, source string
		want          error
	}{
		{"ffprobe", dir, ErrPath},
		{dir, "relative.mp4", ErrPath},
		{dir, "https://example.invalid/video.mp4", ErrPath},
		{dir, `\\host\share\file.mp4`, ErrPath},
		{dir, dir, ErrSource},
		{dir, filepath.Join(dir, "missing.mp4"), ErrSource},
	} {
		if _, err := Probe(t.Context(), tc.probe, tc.source); !errors.Is(err, tc.want) {
			t.Fatalf("probe=%q source=%q: %v, want %v", tc.probe, tc.source, err, tc.want)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := Probe(ctx, dir, dir); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestSourceChange(t *testing.T) {
	path := filepath.Join(t.TempDir(), "video")
	if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	after, err := os.Stat(path)
	if err != nil || sameSource(before, after) {
		t.Fatalf("didn't detect source modification: %v", err)
	}
}

// Re-exec only this test to exercise the real process/pipe boundary.
func TestProcessLimits(t *testing.T) {
	switch os.Getenv("CUTPILOT_MEDIA_TEST_CHILD") {
	case "timeout":
		time.Sleep(10 * time.Second)
		return
	case "stdout":
		os.Stdout.Write(make([]byte, maxProbeOutput+1))
		return
	case "stderr":
		os.Stderr.Write(make([]byte, maxProbeOutput+1))
		return
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		mode    string
		timeout time.Duration
		want    error
	}{
		{"timeout", 300 * time.Millisecond, context.DeadlineExceeded},
		{"stdout", 5 * time.Second, ErrOutputLimit},
		{"stderr", 5 * time.Second, ErrOutputLimit},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), tc.timeout)
			defer cancel()
			cmd := exec.CommandContext(ctx, exe, "-test.run=^TestProcessLimits$")
			cmd.Dir = t.TempDir()
			cmd.Env = []string{"CUTPILOT_MEDIA_TEST_CHILD=" + tc.mode}
			data, err := runProbe(ctx, cmd)
			if !errors.Is(err, tc.want) || data != nil || cmd.ProcessState == nil || (tc.mode == "timeout" && cmd.ProcessState.Success()) {
				t.Fatalf("process state=%v, output len=%d, got %v, want %v", cmd.ProcessState, len(data), err, tc.want)
			}
		})
	}
}
