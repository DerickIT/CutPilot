// Package asr runs a configured local faster-whisper installation and returns
// the strict timed JSON consumed by the transcript importer.
package asr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/media"
	"example.com/cutpilot/internal/transcript"
)

const (
	PythonEnv   = "CUTPILOT_ASR_PYTHON"
	ModelEnv    = "CUTPILOT_ASR_MODEL"
	LanguageEnv = "CUTPILOT_ASR_LANGUAGE"
)

var ErrUnavailable = errors.New("local ASR runtime unavailable")

// Config controls the local Python faster-whisper runtime. Python may be
// selected with CUTPILOT_ASR_PYTHON, beside the application, or from PATH;
// the model is selected with CUTPILOT_ASR_MODEL or from an adjacent models
// directory. CUTPILOT_ASR_LANGUAGE defaults to Mandarin (zh).
type Config struct {
	PythonPath string
	ModelPath  string
	Language   string
	Runner     media.ProcessRunner
	Executable string
	ProjectDir string
}

type Service struct {
	python, model, language string
	runner                  media.ProcessRunner
}

func New(cfg Config) (*Service, error) {
	python := strings.TrimSpace(cfg.PythonPath)
	if python == "" {
		python = strings.TrimSpace(os.Getenv(PythonEnv))
	}
	projectDir := cfg.ProjectDir
	if projectDir == "" {
		projectDir, _ = os.Getwd()
	}
	if python == "" {
		python = adjacent(projectDir, "python", "python.exe")
	}
	if python == "" {
		for _, name := range []string{"python", "python3", "python.exe"} {
			if path, err := exec.LookPath(name); err == nil {
				python = path
				break
			}
		}
	}
	model := strings.TrimSpace(cfg.ModelPath)
	if model == "" {
		model = strings.TrimSpace(os.Getenv(ModelEnv))
	}
	if model == "" {
		for _, root := range []string{filepath.Dir(cfg.Executable), projectDir} {
			if root != "" {
				for _, candidate := range []string{filepath.Join(root, "models", "faster-whisper-small"), filepath.Join(root, "models", "small")} {
					if info, err := os.Stat(candidate); err == nil && info.IsDir() {
						model = candidate
						break
					}
				}
			}
			if model != "" {
				break
			}
		}
	}
	language := strings.TrimSpace(cfg.Language)
	if language == "" {
		language = strings.TrimSpace(os.Getenv(LanguageEnv))
	}
	if language == "" {
		language = "zh"
	}
	if python == "" || model == "" {
		return nil, fmt.Errorf("%w: configure %s and %s, or bundle Python and a faster-whisper model beside the application", ErrUnavailable, PythonEnv, ModelEnv)
	}
	runner := cfg.Runner
	if runner == nil {
		runner = media.ExecRunner{}
	}
	return &Service{python: python, model: model, language: language, runner: runner}, nil
}

func adjacent(root, dir, name string) string {
	if root == "" {
		return ""
	}
	for _, path := range []string{filepath.Join(filepath.Dir(root), dir, name), filepath.Join(root, dir, name)} {
		if info, err := os.Stat(path); err == nil && !info.IsDir() {
			return path
		}
	}
	return ""
}

// fasterWhisperScript emits only per-word timestamps. The process protocol is
// JSON on stdout; diagnostics remain on stderr.
const fasterWhisperScript = `import json, sys
from faster_whisper import WhisperModel
model = WhisperModel(sys.argv[2], device="cpu", compute_type="int8")
segments, _ = model.transcribe(sys.argv[1], language=sys.argv[3], word_timestamps=True, vad_filter=True)
words = []
for segment in segments:
    for word in segment.words or []:
        text = word.word.strip()
        if text:
            words.append({"text": text, "start": word.start, "end": word.end})
print(json.dumps({"words": words}, ensure_ascii=False, separators=(",", ":")))
`

type runtimeDocument struct {
	Words []runtimeWord `json:"words"`
}
type runtimeWord struct {
	Text  string  `json:"text"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

// Transcribe invokes Python without a shell and validates all generated timing
// against the probed source duration before returning transcript-compatible JSON.
func (s *Service) Transcribe(ctx context.Context, mediaPath string, duration domain.US) ([]byte, error) {
	if s == nil || s.runner == nil {
		return nil, fmt.Errorf("%w: service is not configured", ErrUnavailable)
	}
	result, err := s.runner.Run(ctx, s.python, []string{"-c", fasterWhisperScript, mediaPath, s.model, s.language})
	if err != nil {
		return nil, fmt.Errorf("local ASR process failed: %w", err)
	}
	if result.StdoutTruncated {
		return nil, errors.New("local ASR output exceeded limit")
	}
	var document runtimeDocument
	if err := json.Unmarshal(result.Stdout, &document); err != nil {
		return nil, fmt.Errorf("local ASR returned invalid JSON: %w", err)
	}
	if len(document.Words) == 0 || len(document.Words) > transcript.MaxWords {
		return nil, errors.New("local ASR returned an empty or oversized word list")
	}
	timed := struct {
		Words []struct {
			Text    string `json:"text"`
			StartUS int64  `json:"start_us"`
			EndUS   int64  `json:"end_us"`
		} `json:"words"`
	}{Words: make([]struct {
		Text    string `json:"text"`
		StartUS int64  `json:"start_us"`
		EndUS   int64  `json:"end_us"`
	}, len(document.Words))}
	for i, word := range document.Words {
		start, end := word.Start*1e6, word.End*1e6
		if math.IsNaN(start) || math.IsInf(start, 0) || math.IsNaN(end) || math.IsInf(end, 0) || start < 0 || end > float64(math.MaxInt64) || start > float64(math.MaxInt64) || end < math.MinInt64 {
			return nil, fmt.Errorf("local ASR word %d has invalid timestamps", i+1)
		}
		timed.Words[i].Text = word.Text
		timed.Words[i].StartUS = int64(math.Round(start))
		timed.Words[i].EndUS = int64(math.Round(end))
	}
	data, err := json.Marshal(timed)
	if err != nil {
		return nil, fmt.Errorf("encode local ASR transcript: %w", err)
	}
	if _, err := transcript.ParseJSON(data, duration); err != nil {
		return nil, fmt.Errorf("local ASR transcript is invalid: %w", err)
	}
	return data, nil
}
