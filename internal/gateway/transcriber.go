package gateway

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"example.com/cutpilot/internal/domain"
	"example.com/cutpilot/internal/transcript"
)

const (
	DefaultBaseURL  = "http://127.0.0.1:3425"
	GatewayURL      = "CUTPILOT_AI_GATEWAY_URL"
	GatewayAPIKey   = "CUTPILOT_AI_GATEWAY_API_KEY"
	GatewayModel    = "CUTPILOT_AI_GATEWAY_MODEL"
	GatewayLanguage = "CUTPILOT_AI_GATEWAY_LANGUAGE"
	FFmpegPath      = "CUTPILOT_MEDIA_FFMPEG_PATH"
)

var ErrUnavailable = errors.New("AI gateway is unavailable")

type Config struct {
	BaseURL    string
	APIKey     string
	Model      string
	Language   string
	FFmpeg     string
	HTTPClient *http.Client
	ProjectDir string
}

type Transcriber struct {
	baseURL  string
	apiKey   string
	model    string
	language string
	ffmpeg   string
	client   *http.Client
}

func New(cfg Config) (*Transcriber, error) {
	baseURL := strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	if baseURL == "" {
		baseURL = strings.TrimRight(strings.TrimSpace(os.Getenv(GatewayURL)), "/")
	}
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}
	apiKey := strings.TrimSpace(cfg.APIKey)
	if apiKey == "" {
		apiKey = strings.TrimSpace(os.Getenv(GatewayAPIKey))
	}
	model := strings.TrimSpace(cfg.Model)
	if model == "" {
		model = strings.TrimSpace(os.Getenv(GatewayModel))
	}
	if model == "" {
		model = "whisper-1"
	}
	language := strings.TrimSpace(cfg.Language)
	if language == "" {
		language = strings.TrimSpace(os.Getenv(GatewayLanguage))
	}
	if language == "" {
		language = "zh"
	}
	ffmpeg := strings.TrimSpace(cfg.FFmpeg)
	if ffmpeg == "" {
		ffmpeg = strings.TrimSpace(os.Getenv(FFmpegPath))
	}
	if ffmpeg == "" {
		ffmpeg = "ffmpeg"
	}
	if baseURL == "" {
		return nil, fmt.Errorf("%w: configure %s", ErrUnavailable, GatewayURL)
	}
	parsed, err := url.Parse(baseURL)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, fmt.Errorf("%w: %s must be an absolute URL", ErrUnavailable, GatewayURL)
	}
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Minute}
	}
	return &Transcriber{baseURL: baseURL, apiKey: apiKey, model: model, language: language, ffmpeg: ffmpeg, client: client}, nil
}

type word struct {
	Text  string  `json:"text"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type segment struct {
	Text  string  `json:"text"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Words []word  `json:"words"`
}

type response struct {
	Text     string    `json:"text"`
	Words    []word    `json:"words"`
	Segments []segment `json:"segments"`
}

func (t *Transcriber) Transcribe(ctx context.Context, mediaPath string, duration domain.US) ([]byte, error) {
	if t == nil || t.client == nil {
		return nil, ErrUnavailable
	}
	audioPath, err := t.extractAudio(ctx, mediaPath)
	if err != nil {
		return nil, err
	}
	defer os.Remove(audioPath)
	payload, err := t.request(ctx, audioPath)
	if err != nil {
		return nil, err
	}
	words := payload.Words
	if len(words) == 0 {
		for _, segment := range payload.Segments {
			if len(segment.Words) > 0 {
				words = append(words, segment.Words...)
				continue
			}
			words = append(words, splitSegment(segment)...)
		}
	}
	if len(words) == 0 {
		return nil, errors.New("AI gateway returned no timed words")
	}
	return encodeWords(words, duration)
}

func (t *Transcriber) extractAudio(ctx context.Context, mediaPath string) (string, error) {
	file, err := os.CreateTemp("", "cutpilot-gateway-*.wav")
	if err != nil {
		return "", fmt.Errorf("create gateway audio file: %w", err)
	}
	path := file.Name()
	if err := file.Close(); err != nil {
		os.Remove(path)
		return "", fmt.Errorf("create gateway audio file: %w", err)
	}
	command := exec.CommandContext(ctx, t.ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", mediaPath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", path)
	if output, err := command.CombinedOutput(); err != nil {
		os.Remove(path)
		return "", fmt.Errorf("extract audio for AI gateway: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return path, nil
}

func (t *Transcriber) request(ctx context.Context, audioPath string) (response, error) {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	model, err := writer.CreateFormField("model")
	if err != nil {
		return response{}, err
	}
	if _, err := io.WriteString(model, t.model); err != nil {
		return response{}, err
	}
	language, err := writer.CreateFormField("language")
	if err != nil {
		return response{}, err
	}
	if _, err := io.WriteString(language, t.language); err != nil {
		return response{}, err
	}
	format, err := writer.CreateFormField("response_format")
	if err != nil {
		return response{}, err
	}
	if _, err := io.WriteString(format, "verbose_json"); err != nil {
		return response{}, err
	}
	granularity, err := writer.CreateFormField("timestamp_granularities[]")
	if err != nil {
		return response{}, err
	}
	if _, err := io.WriteString(granularity, "word"); err != nil {
		return response{}, err
	}
	file, err := os.Open(audioPath)
	if err != nil {
		return response{}, err
	}
	defer file.Close()
	part, err := writer.CreateFormFile("file", filepath.Base(audioPath))
	if err != nil {
		return response{}, err
	}
	if _, err := io.Copy(part, file); err != nil {
		return response{}, err
	}
	if err := writer.Close(); err != nil {
		return response{}, err
	}
	requestURL := t.baseURL + "/v1/audio/transcriptions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, requestURL, body)
	if err != nil {
		return response{}, err
	}
	req.Header.Set("Authorization", "Bearer "+t.apiKey)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	res, err := t.client.Do(req)
	if err != nil {
		return response{}, fmt.Errorf("AI gateway request failed: %w", err)
	}
	defer res.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(res.Body, 16<<20))
	if err != nil {
		return response{}, fmt.Errorf("read AI gateway response: %w", err)
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return response{}, fmt.Errorf("AI gateway returned HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(responseBody)))
	}
	var decoded response
	if err := json.Unmarshal(responseBody, &decoded); err != nil {
		return response{}, fmt.Errorf("decode AI gateway response: %w", err)
	}
	return decoded, nil
}

func splitSegment(value segment) []word {
	characters := []rune(strings.TrimSpace(value.Text))
	if len(characters) == 0 || value.End <= value.Start {
		return nil
	}
	words := make([]word, 0, len(characters))
	for index, character := range characters {
		start := value.Start + (value.End-value.Start)*float64(index)/float64(len(characters))
		end := value.Start + (value.End-value.Start)*float64(index+1)/float64(len(characters))
		words = append(words, word{Text: string(character), Start: start, End: end})
	}
	return words
}

func encodeWords(input []word, duration domain.US) ([]byte, error) {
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
	}, 0, len(input))}
	for _, item := range input {
		if strings.TrimSpace(item.Text) == "" || item.Start < 0 || item.End <= item.Start {
			continue
		}
		timed.Words = append(timed.Words, struct {
			Text    string `json:"text"`
			StartUS int64  `json:"start_us"`
			EndUS   int64  `json:"end_us"`
		}{Text: strings.TrimSpace(item.Text), StartUS: int64(item.Start * 1_000_000), EndUS: int64(item.End * 1_000_000)})
	}
	data, err := json.Marshal(timed)
	if err != nil {
		return nil, err
	}
	if _, err := transcript.ParseJSON(data, duration); err != nil {
		return nil, fmt.Errorf("AI gateway transcript is invalid: %w", err)
	}
	return data, nil
}
