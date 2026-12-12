package media

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

type fakeRunner struct {
	run func(context.Context, string, []string) (ProcessResult, error)
}

func (f fakeRunner) Run(ctx context.Context, executable string, args []string) (ProcessResult, error) {
	return f.run(ctx, executable, args)
}

const validProbeJSON = `{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"time_base":"1/90000","duration":"10.000000","start_time":"0.000000","tags":{}}],"format":{"duration":"10.000000","start_time":"0.000000","format_name":"mov,mp4"},"packets":[]}`

func TestProbeBuildsBoundedArgvAndPreservesUnicodePath(t *testing.T) {
	var gotExecutable string
	var gotArgs []string
	runner := fakeRunner{run: func(_ context.Context, executable string, args []string) (ProcessResult, error) {
		gotExecutable = executable
		gotArgs = append([]string(nil), args...)
		return ProcessResult{Stdout: []byte(validProbeJSON)}, nil
	}}
	service, err := NewProbeService(ProbeConfig{ExecutablePath: `C:\tools\ffprobe.exe`, Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	path := `D:\素材\课程 你好.mp4`
	result, err := service.Probe(context.Background(), ProbeRequest{MediaPath: path})
	if err != nil {
		t.Fatal(err)
	}
	if gotExecutable != `C:\tools\ffprobe.exe` {
		t.Fatalf("executable = %q", gotExecutable)
	}
	wantArgs := []string{"-v", "error", "-show_streams", "-show_format", "-show_packets", "-of", "json", "-i", path}
	if !reflect.DeepEqual(gotArgs, wantArgs) {
		t.Fatalf("argv = %#v, want %#v", gotArgs, wantArgs)
	}
	if result.DurationUS != 10_000_000 || len(result.Streams) != 1 {
		t.Fatalf("unexpected result: %#v", result)
	}
}

func TestProbeHonorsContextCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	called := false
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
		called = true
		return ProcessResult{}, nil
	}}})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(ctx, ProbeRequest{MediaPath: "input.mp4"})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorCancelled || called {
		t.Fatalf("error=%v called=%v", err, called)
	}

	service, err = NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(ctx context.Context, _ string, _ []string) (ProcessResult, error) {
		<-ctx.Done()
		return ProcessResult{}, ctx.Err()
	}}})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel = context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { _, probeErr := service.Probe(ctx, ProbeRequest{MediaPath: "input.mp4"}); done <- probeErr }()
	cancel()
	if err := <-done; !errors.As(err, &probeErr) || probeErr.Code != ErrorCancelled {
		t.Fatalf("cancelled runner error=%v", err)
	}
}

func TestProbeRejectsAudioOnlyMedia(t *testing.T) {
	audioOnly := strings.Replace(validProbeJSON, `"codec_type":"video"`, `"codec_type":"audio"`, 1)
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
		return ProcessResult{Stdout: []byte(audioOnly)}, nil
	}}})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: "input.wav"})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorInvalidOutput || !strings.Contains(err.Error(), "no video stream") {
		t.Fatalf("audio-only probe error = %v", err)
	}
}

func TestProbeRejectsOutputAboveConfiguredLimit(t *testing.T) {
	service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", MaxStdoutBytes: 16, Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
		return ProcessResult{Stdout: []byte(strings.Repeat("x", 17))}, nil
	}}})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: "input.mp4"})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorInvalidOutput {
		t.Fatalf("error=%v", err)
	}

	service, err = NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
		return ProcessResult{Stdout: []byte(validProbeJSON), StdoutTruncated: true}, nil
	}}})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: "input.mp4"})
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorInvalidOutput {
		t.Fatalf("truncated stdout error=%v", err)
	}
}

func TestProbeRedactsStderrAndBoundsIt(t *testing.T) {
	mediaPath := `D:\素材\机密.mp4`
	executable := `D:\tools\ffprobe.exe`
	stderr := []byte("password=topsecret path=" + mediaPath + " executable=" + executable + " tail")
	service, err := NewProbeService(ProbeConfig{ExecutablePath: executable, MaxStderrBytes: 24, Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
		return ProcessResult{Stderr: stderr}, errors.New("exit status 1")
	}}})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: mediaPath})
	var probeErr *ProbeError
	if !errors.As(err, &probeErr) || probeErr.Code != ErrorProcess {
		t.Fatalf("error=%v", err)
	}
	if len(probeErr.Stderr) > 24 || !probeErr.Truncated {
		t.Fatalf("stderr length=%d truncated=%v", len(probeErr.Stderr), probeErr.Truncated)
	}
	if strings.Contains(probeErr.Stderr, mediaPath) || strings.Contains(probeErr.Stderr, executable) || strings.Contains(probeErr.Stderr, "topsecret") {
		t.Fatalf("stderr leaked secret/path: %q", probeErr.Stderr)
	}
}

func TestProbeClassifiesExecutableAndMissingSourceErrors(t *testing.T) {
	for _, test := range []struct {
		name string
		err  error
		code ErrorCode
		msg  string
	}{
		{name: "executable", err: errors.New("executable not found"), code: ErrorExecutable},
		{name: "source", err: errors.New("No such file or directory"), code: ErrorMissingSource},
	} {
		t.Run(test.name, func(t *testing.T) {
			service, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
				return ProcessResult{}, test.err
			}}})
			if err != nil {
				t.Fatal(err)
			}
			_, err = service.Probe(context.Background(), ProbeRequest{MediaPath: "input.mp4"})
			var probeErr *ProbeError
			if !errors.As(err, &probeErr) || probeErr.Code != test.code {
				t.Fatalf("error=%v", err)
			}
		})
	}
}

func TestBoundedBufferRetainsOnlyLatestBytes(t *testing.T) {
	var buffer boundedBuffer
	buffer.limit = 4
	_, _ = buffer.Write([]byte("abc"))
	_, _ = buffer.Write([]byte("def"))
	if got := string(buffer.Bytes()); got != "cdef" || !buffer.truncated {
		t.Fatalf("buffer=%q truncated=%v", got, buffer.truncated)
	}
}

func TestBoundedBufferExactLimitIsNotMarkedTruncated(t *testing.T) {
	var buffer boundedBuffer
	buffer.limit = 4
	_, _ = buffer.Write([]byte("abcd"))
	if got := string(buffer.Bytes()); got != "abcd" || buffer.truncated {
		t.Fatalf("buffer=%q truncated=%v", got, buffer.truncated)
	}
}
