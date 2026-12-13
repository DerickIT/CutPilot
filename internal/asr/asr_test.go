package asr

import (
	"context"
	"errors"
	"strings"
	"testing"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
)

type runtimeRunner struct {
	result     media.ProcessResult
	err        error
	executable string
	args       []string
}

func (r *runtimeRunner) Run(_ context.Context, executable string, args []string) (media.ProcessResult, error) {
	r.executable, r.args = executable, append([]string(nil), args...)
	return r.result, r.err
}

func TestTranscribeConvertsWordTimestampsAndUsesDirectArgv(t *testing.T) {
	runner := &runtimeRunner{result: media.ProcessResult{Stdout: []byte(`{"words":[{"text":"你好","start":0.125,"end":0.75}]}`)}}
	service, err := New(Config{PythonPath: "python-local", ModelPath: "model path", Language: "zh", Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	got, err := service.Transcribe(context.Background(), `D:\媒体\片段.mp4`, 1_000_000)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != `{"words":[{"text":"你好","start_us":125000,"end_us":750000}]}` {
		t.Fatalf("transcript JSON = %s", got)
	}
	if runner.executable != "python-local" || len(runner.args) != 5 || runner.args[0] != "-c" || runner.args[2] != `D:\媒体\片段.mp4` || runner.args[3] != "model path" || runner.args[4] != "zh" {
		t.Fatalf("process invocation = %q %#v", runner.executable, runner.args)
	}
}

func TestTranscribeRejectsMalformedAndOutOfRangeOutput(t *testing.T) {
	for _, output := range []string{`{"words":[]}`, `{"words":[{"text":"x","start":1.0,"end":2.0}]}`, `{"words":[{"text":"x","start":0.8,"end":0.2}]}`, `{"words":[{"text":"x","start":NaN,"end":1}]}`} {
		t.Run(output, func(t *testing.T) {
			service, err := New(Config{PythonPath: "python", ModelPath: "model", Runner: &runtimeRunner{result: media.ProcessResult{Stdout: []byte(output)}}})
			if err != nil {
				t.Fatal(err)
			}
			if _, err = service.Transcribe(context.Background(), "video", domain.US(1_000_000)); err == nil {
				t.Fatal("expected invalid ASR output error")
			}
		})
	}
}

func TestNewRequiresConfiguredRuntime(t *testing.T) {
	t.Setenv(PythonEnv, "")
	t.Setenv(ModelEnv, "")
	_, err := New(Config{})
	if !errors.Is(err, ErrUnavailable) || !strings.Contains(err.Error(), PythonEnv) || !strings.Contains(err.Error(), ModelEnv) {
		t.Fatalf("runtime config error = %v", err)
	}
}

func TestTranscribePropagatesRuntimeFailure(t *testing.T) {
	want := errors.New("runtime exit")
	service, err := New(Config{PythonPath: "python", ModelPath: "model", Runner: &runtimeRunner{err: want}})
	if err != nil {
		t.Fatal(err)
	}
	_, err = service.Transcribe(context.Background(), "video", 1_000_000)
	if !errors.Is(err, want) {
		t.Fatalf("transcribe error = %v", err)
	}
}
