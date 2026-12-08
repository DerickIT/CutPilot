package media

import (
	"context"
	"errors"
	"strings"
	"testing"
)

type probeRunner struct {
	result ProcessResult
	err    error
	args   []string
	block  bool
}

func (r *probeRunner) Run(ctx context.Context, executable string, args []string) (ProcessResult, error) {
	r.args = append([]string{executable}, args...)
	if r.block {
		<-ctx.Done()
		return ProcessResult{}, ctx.Err()
	}
	return r.result, r.err
}

func validProbeJSON() []byte {
	return []byte(`{"streams":[{"index":0,"codec_type":"audio","codec_name":"aac","time_base":"1/48000","duration":"2.5","start_time":"-0.5"}],"format":{"duration":"2.5","start_time":"-0.5","format_name":"wav"},"packets":[{"stream_index":0,"pts":-24000,"pts_time":"-0.5","dts":-24000,"dts_time":"-0.5","duration":1024,"duration_time":"0.021333"}]}`)
}

func TestProbePreservesUnicodeArgumentsAndSourceTimestamps(t *testing.T) {
	runner := &probeRunner{result: ProcessResult{Stdout: validProbeJSON()}}
	service, err := NewProbeService(ProbeConfig{ExecutablePath: `C:\工具\ffprobe.exe`, Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	result, err := service.Probe(context.Background(), ProbeRequest{MediaPath: `D:\素材\访谈 01.wav`})
	if err != nil {
		t.Fatal(err)
	}
	if result.DurationUS != 2_500_000 || len(result.Streams) != 1 || result.Streams[0].TimeBase != (Rational{Num: 1, Den: 48000}) {
		t.Fatalf("unexpected probe result: %#v", result)
	}
	if !result.Streams[0].HasStartTime || result.Streams[0].StartTime.Microseconds != -500_000 {
		t.Fatalf("negative start time was not retained: %#v", result.Streams[0])
	}
	if len(result.Packets) != 1 || !result.Packets[0].HasPTS || result.Packets[0].PTS != -24000 {
		t.Fatalf("packet PTS was not retained: %#v", result.Packets)
	}
	if runner.args[len(runner.args)-1] != `D:\素材\访谈 01.wav` {
		t.Fatalf("media path argument = %q", runner.args[len(runner.args)-1])
	}
}

func TestProbeRejectsTrailingData(t *testing.T) {
	runner := &probeRunner{result: ProcessResult{Stdout: append(validProbeJSON(), []byte(" trailing")...)}}
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: "input.wav"})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorInvalidOutput {
		t.Fatalf("error = %v, want invalid output", err)
	}
}

func TestProbeRedactsAndBoundsStderr(t *testing.T) {
	runner := &probeRunner{result: ProcessResult{
		Stderr: []byte(strings.Repeat("x", 100) + " token=secret-value input=C:\\secret\\file.wav"),
	}}
	service, err := NewProbeService(ProbeConfig{ExecutablePath: `C:\bin\ffprobe.exe`, Runner: runner, MaxStderrBytes: 80})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: `C:\secret\file.wav`})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || !probeErr.Truncated || len(probeErr.Stderr) > 80 {
		t.Fatalf("stderr handling = %#v", probeErr)
	}
	if strings.Contains(probeErr.Stderr, "secret-value") || strings.Contains(probeErr.Stderr, "C:\\secret\\file.wav") {
		t.Fatalf("stderr was not redacted: %q", probeErr.Stderr)
	}
}

func TestProbeHonorsCancellation(t *testing.T) {
	runner := &probeRunner{block: true}
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = service.Probe(ctx, ProbeRequest{MediaPath: "input.wav"})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorCancelled {
		t.Fatalf("error = %v, want cancelled", err)
	}
}

func TestProbeReportsMissingSource(t *testing.T) {
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe"})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: "missing-input.wav"})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorMissingSource {
		t.Fatalf("error = %v, want missing source", err)
	}
}
