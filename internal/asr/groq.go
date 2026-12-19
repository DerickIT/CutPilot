package asr

import (
	"bytes"
	"context"
	"errors"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"time"
	"unicode/utf8"

	"cutpilot/internal/domain"
)

// GroqEndpoint and GroqModel are shared by the consent summary and upload.
const (
	GroqEndpoint = "https://api.groq.com/openai/v1/audio/transcriptions"
	GroqModel    = "whisper-large-v3-turbo"
	maxFLACBytes = 24 << 20
)

// Only fixed errors may cross the adapter boundary. Provider replies, the
// authorization callback and wrapped network errors can all contain secrets.
var (
	ErrGroqConsent     = errors.New("Groq upload not authorized")
	ErrGroqAuth        = errors.New("Groq authentication failed")
	ErrGroqTooLarge    = errors.New("Groq audio upload too large")
	ErrGroqInput       = errors.New("invalid Groq source or FLAC audio")
	ErrGroqUnavailable = errors.New("Groq transcription unavailable")
	ErrGroqResponse    = errors.New("invalid Groq transcript response")
)

// TranscribeGroq uploads only locally extracted mono 16 kHz FLAC after a final
// authorization check. Cancellation and timeouts return context.Canceled and
// context.DeadlineExceeded. A failed request is never retried automatically.
func TranscribeGroq(ctx context.Context, project domain.Project, flac []byte, key string, authorize func() error) (domain.Transcript, error) {
	// One fresh, direct HTTP/1.1 connection. No shared transport, proxy, HTTP/2
	// stream retries or http.Client redirect handling for this billable POST.
	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	transport := &http.Transport{
		Protocols:              protocols,
		DisableKeepAlives:      true,
		DisableCompression:     true,
		TLSHandshakeTimeout:    10 * time.Second,
		MaxResponseHeaderBytes: 32 << 10,
	}
	return transcribeGroq(ctx, project, flac, key, authorize, transport)
}

func transcribeGroq(ctx context.Context, project domain.Project, flac []byte, key string, authorize func() error, transport http.RoundTripper) (domain.Transcript, error) {
	var zero domain.Transcript
	if authorize == nil {
		return zero, ErrGroqConsent
	}
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	if len(key) == 0 || len(key) > 1024 {
		return zero, ErrGroqAuth
	}
	for _, r := range key {
		if r < '!' || r > '~' {
			return zero, ErrGroqAuth
		}
	}
	if len(flac) > maxFLACBytes {
		return zero, ErrGroqTooLarge
	}
	if project.DurationMS <= 0 || !validMetadata(project.SourceHash) || utf8.RuneCountInString(project.SourceHash) < 16 || !isExtractedFLAC(flac) {
		return zero, ErrGroqInput
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	for _, field := range [][2]string{
		{"model", GroqModel}, {"language", "zh"}, {"response_format", "verbose_json"}, {"timestamp_granularities[]", "segment"},
	} {
		if err := form.WriteField(field[0], field[1]); err != nil {
			return zero, ErrGroqInput
		}
	}
	part, err := form.CreateFormFile("file", "audio.flac")
	if err != nil {
		return zero, ErrGroqInput
	}
	if _, err := part.Write(flac); err != nil || form.Close() != nil {
		return zero, ErrGroqInput
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, GroqEndpoint, &body)
	if err != nil {
		return zero, ErrGroqInput
	}
	req.GetBody = nil // Do not supply a replay function for this single-use request.
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+key)
	if err := authorize(); err != nil {
		return zero, ErrGroqConsent
	}
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	resp, err := transport.RoundTrip(req)
	if err != nil {
		return zero, networkError(ctx, err)
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return zero, ErrGroqAuth
	case http.StatusRequestEntityTooLarge:
		return zero, ErrGroqTooLarge
	case http.StatusRequestTimeout, http.StatusGatewayTimeout:
		return zero, context.DeadlineExceeded
	case http.StatusOK:
		// Bound the read before normalization so a mid-stream transport failure
		// remains distinguishable from malformed (but fully received) JSON.
		data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
		if err != nil {
			return zero, networkError(ctx, err)
		}
		if err := ctx.Err(); err != nil {
			return zero, err
		}
		transcript, err := NormalizeGroq(project, GroqModel, bytes.NewReader(data))
		if err != nil {
			return zero, ErrGroqResponse
		}
		return transcript, nil
	default:
		return zero, ErrGroqUnavailable
	}
}

func networkError(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return context.DeadlineExceeded
	}
	if errors.Is(err, context.Canceled) {
		return context.Canceled
	}
	return ErrGroqUnavailable
}

// Check native FLAC framing, mandatory STREAMINFO, the extraction preset and
// first frame sync. This is a format guard, not a substitute for decoding or
// for the caller binding the extracted bytes to the authorized source.
func isExtractedFLAC(data []byte) bool {
	if len(data) < 42 || string(data[:4]) != "fLaC" || data[4]&0x7f != 0 || !bytes.Equal(data[5:8], []byte{0, 0, 34}) {
		return false
	}
	rate := int(data[18])<<12 | int(data[19])<<4 | int(data[20])>>4
	if rate != 16000 || data[20]&0x0e != 0 {
		return false
	}
	for offset := 4; offset+4 <= len(data); {
		block := data[offset:]
		length := int(block[1])<<16 | int(block[2])<<8 | int(block[3])
		if length > len(block)-4 || (offset > 4 && block[0]&0x7f == 0) || block[0]&0x7f > 6 {
			return false
		}
		offset += 4 + length
		if block[0]&0x80 != 0 {
			frame := data[offset:]
			return len(frame) >= 10 && frame[0] == 0xff && frame[1]&0xfe == 0xf8
		}
	}
	return false
}
