package audio

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"example.com/cutpilot/internal/media"
)

// This explicit opt-in experiment only creates synthetic files in t.TempDir.
// No application project, user media, consent or provider is consulted.
func TestSyntheticFFmpeg(t *testing.T) {
	if os.Getenv("CUTPILOT_AUDIO_SMOKE") != "1" {
		t.Skip("set CUTPILOT_AUDIO_SMOKE=1 for local synthetic FFmpeg experiment")
	}
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Fatal(err)
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), "中文 音频")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	pcm := make([]byte, 64000)
	for _, i := range []int{0, 8000, 16000, 24000} {
		binary.LittleEndian.PutUint16(pcm[i*2:], 12000)
	}
	raw := filepath.Join(dir, "synthetic.s16le")
	if err := os.WriteFile(raw, pcm, 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	runner := media.ExecRunner{MaxStdoutBytes: MaxProbeBytes, MaxStderrBytes: 65536}
	run := func(exe string, args ...string) []byte {
		t.Helper()
		r, err := runner.Run(ctx, exe, args)
		if err != nil || r.StdoutTruncated {
			t.Fatalf("synthetic media process failed: %v, stderr=%s", err, r.Stderr)
		}
		return r.Stdout
	}
	source := filepath.Join(dir, "source.mov")
	run(ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30:duration=2", "-f", "s16le", "-ar", "16000", "-ac", "1", "-i", raw, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-bf", "0", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", "-use_editlist", "0", "-f", "mov", "-n", source)
	probe := func(path, kind string) []byte {
		entries := "stream=index,codec_type,codec_name,time_base,sample_rate,channels:frame=media_type,stream_index,pts,best_effort_timestamp,nb_samples"
		if kind == "v:0" {
			entries = "stream=index,codec_type,codec_name,time_base,avg_frame_rate,has_b_frames:frame=media_type,stream_index,pts,best_effort_timestamp"
		}
		return run(ffprobe, "-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-select_streams", kind, "-show_frames", "-show_streams", "-show_entries", entries+":stream_disposition=:stream_tags=:frame_side_data=side_data_type", "-of", "json", "-i", path)
	}
	a, v := probe(source, "a:0"), probe(source, "v:0")
	report, err := ValidateFrames(a, v, 2000000)
	if err != nil {
		t.Fatalf("synthetic frame admission: %v; audio=%s video=%s", err, a, v)
	}
	output := filepath.Join(dir, "extracted.wav")
	run(ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-xerror", "-copyts", "-protocol_whitelist", "file", "-f", "mov", "-i", source, "-map", fmt.Sprintf("0:%d", report.AudioIndex), "-vn", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-c:a", "pcm_s16le", "-ar", "16000", "-ac", "1", "-avoid_negative_ts", "disabled", "-fflags", "+bitexact", "-flags:a", "+bitexact", "-f", "wav", "-n", output)
	b, err := os.ReadFile(output)
	if err != nil {
		t.Fatal(err)
	}
	wav, err := InspectWAV(b)
	if err != nil {
		t.Fatal(err)
	}
	if report.SampleCount != 32000 || report.VideoFrames != 60 || wav.SampleCount != report.SampleCount || !bytes.Equal(wav.PCM, pcm) {
		t.Fatal("synthetic PCM changed")
	}
	t.Logf("PASS: %d audio samples, %d video frames, exact PCM bytes, Unicode path", wav.SampleCount, report.VideoFrames)

	// Create a real nonzero start. Confirm the muxer preserved the offset
	// before testing rejection; generation flags alone are not evidence.
	delayed := filepath.Join(dir, "delayed.mov")
	run(ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-copyts", "-i", source, "-map", "0", "-c", "copy", "-output_ts_offset", "0.5", "-use_editlist", "1", "-f", "mov", "-n", delayed)
	da, dv := probe(delayed, "a:0"), probe(delayed, "v:0")
	parsed, err := parseProbe(da)
	if err != nil {
		t.Fatal("invalid delayed fixture probe", err)
	}
	var first map[string]json.RawMessage
	if json.Unmarshal(parsed.Frames[0], &first) != nil {
		t.Fatal("invalid delayed first frame")
	}
	pts, err := num(first, "pts")
	if err != nil || pts <= 0 {
		t.Fatal("muxer did not preserve delayed fixture offset")
	}
	if _, err := ValidateFrames(da, dv, 2500000); !errors.Is(err, ErrTimebase) {
		t.Fatal("real nonzero start admitted", err)
	}
	t.Logf("PASS: real delayed source rejected; first audio PTS=%d", pts)
}
