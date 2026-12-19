package asr

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"cutpilot/internal/domain"
)

const (
	fakeKey   = "synthetic-test-token"
	fakeReply = `{"segments":[{"start":0,"end":0.02,"text":"测试"}]}`
)

// FFmpeg lavfi anullsrc=r=16000:cl=mono:d=0.02, FLAC, -fflags +bitexact
// -metadata_header_padding 0. No recordings or external test files.
func silentFLAC() []byte {
	data, err := hex.DecodeString("664c6143000000220140014000000000029503e800f000000000000000000000000000000000000000008400000e0600000066666d70656700000000fff8750800013f5f00000013ab")
	if err != nil {
		panic(err)
	}
	return data
}

type offlineTransport func(*http.Request) (*http.Response, error)

func (f offlineTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestGroqMultipart(t *testing.T) {
	flac := silentFLAC()
	var calls []string
	authorize := func() error {
		calls = append(calls, "authorize")
		return nil
	}
	transport := offlineTransport(func(req *http.Request) (*http.Response, error) {
		calls = append(calls, "send")
		defer req.Body.Close()
		if req.Method != http.MethodPost || req.URL.String() != "https://api.groq.com/openai/v1/audio/transcriptions" || req.GetBody != nil {
			t.Fatal("unexpected endpoint, method or replayable request")
		}
		if req.Header.Get("Authorization") != "Bearer "+fakeKey || len(req.Header) != 2 {
			t.Fatal("unexpected request headers")
		}
		deadline, ok := req.Context().Deadline()
		if !ok || time.Until(deadline) > 120*time.Second {
			t.Fatal("unbounded request")
		}
		if err := req.ParseMultipartForm(1 << 20); err != nil {
			t.Fatal(err)
		}
		want := map[string][]string{"model": {"whisper-large-v3-turbo"}, "response_format": {"verbose_json"}, "language": {"zh"}, "timestamp_granularities[]": {"segment"}}
		if !reflect.DeepEqual(req.MultipartForm.Value, want) || len(req.MultipartForm.File) != 1 || len(req.MultipartForm.File["file"]) != 1 {
			t.Fatal("unexpected fields or file count")
		}
		file, header, err := req.FormFile("file")
		if err != nil {
			t.Fatal(err)
		}
		defer file.Close()
		got, err := io.ReadAll(file)
		if err != nil || !bytes.Equal(got, flac) || header.Filename != "audio.flac" {
			t.Fatal("wrong upload name or bytes")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(fakeReply))}, nil
	})
	got, err := transcribeGroq(t.Context(), source(), flac, fakeKey, authorize, transport)
	if err != nil || !reflect.DeepEqual(calls, []string{"authorize", "send"}) {
		t.Fatalf("unexpected order or error: %v %v", calls, err)
	}
	if got.SourceHash != source().SourceHash || got.Provider != "groq" || got.Model != testModel || len(got.Segments) != 1 || got.Segments[0].Text != "测试" || got.Segments[0].EndMS != 20 {
		t.Fatal("expected normalized transcript")
	}
}

func TestGroqNeverSendsWithoutConsent(t *testing.T) {
	for _, tc := range []struct {
		name      string
		authorize func() error
	}{
		{"absent", nil},
		{"denied", func() error { return errors.New(fakeKey + " private.mp4 " + fakeReply) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			transport := offlineTransport(func(*http.Request) (*http.Response, error) { t.Fatal("unauthorized send"); return nil, nil })
			_, err := transcribeGroq(t.Context(), source(), silentFLAC(), fakeKey, tc.authorize, transport)
			if err != ErrGroqConsent {
				t.Fatal("expected sanitized consent error")
			}
		})
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	transport := offlineTransport(func(*http.Request) (*http.Response, error) { t.Fatal("sent canceled request"); return nil, nil })
	_, err := transcribeGroq(ctx, source(), silentFLAC(), fakeKey, func() error { cancel(); return nil }, transport)
	if err != context.Canceled {
		t.Fatal("cancel during authorization")
	}
	_, err = transcribeGroq(ctx, source(), silentFLAC(), fakeKey, func() error { t.Fatal("pre-canceled request reached authorization"); return nil }, transport)
	if err != context.Canceled {
		t.Fatal("expected cancellation")
	}
}

func TestGroqRejectsInvalidInputLocally(t *testing.T) {
	mutate := func(index int, b byte) []byte { data := silentFLAC(); data[index] = b; return data }
	for _, tc := range []struct {
		name  string
		audio []byte
		key   string
		want  error
	}{
		{"none", nil, fakeKey, ErrGroqInput},
		{"magic only", []byte("fLaC"), fakeKey, ErrGroqInput},
		{"wrong container", mutate(0, 'X'), fakeKey, ErrGroqInput},
		{"bad STREAMINFO length", mutate(7, 33), fakeKey, ErrGroqInput},
		{"wrong rate", mutate(19, 1), fakeKey, ErrGroqInput},
		{"stereo", mutate(20, 2), fakeKey, ErrGroqInput},
		{"truncated metadata", mutate(43, 255), fakeKey, ErrGroqInput},
		{"no frames", silentFLAC()[:60], fakeKey, ErrGroqInput},
		{"missing last block", silentFLAC()[:42], fakeKey, ErrGroqInput},
		{"wrong sync", mutate(60, 0), fakeKey, ErrGroqInput},
		{"oversize", make([]byte, 24<<20+1), fakeKey, ErrGroqTooLarge},
		{"empty key", silentFLAC(), "", ErrGroqAuth},
		{"key injection", silentFLAC(), fakeKey + "\r\nInvalid: value", ErrGroqAuth},
		{"invalid key", silentFLAC(), "bad token", ErrGroqAuth},
	} {
		t.Run(tc.name, func(t *testing.T) {
			transport := offlineTransport(func(*http.Request) (*http.Response, error) { t.Fatal("sent invalid request"); return nil, nil })
			_, err := transcribeGroq(t.Context(), source(), tc.audio, tc.key, func() error { t.Fatal("invalid request reached authorization"); return nil }, transport)
			if err != tc.want {
				t.Fatal("wrong error class")
			}
		})
	}
}

type observedBody struct {
	io.Reader
	closed bool
}

func (b *observedBody) Close() error { b.closed = true; return nil }

func TestGroqSingleAttemptAndPrivateErrors(t *testing.T) {
	secret := fakeKey + " private.mp4 " + fakeReply
	for _, tc := range []struct {
		name          string
		status        int
		body          io.Reader
		sendErr, want error
	}{
		{"redirect", 307, nil, nil, ErrGroqUnavailable},
		{"unauthorized", 401, nil, nil, ErrGroqAuth},
		{"forbidden", 403, nil, nil, ErrGroqAuth},
		{"size", 413, nil, nil, ErrGroqTooLarge},
		{"rate limited", 429, nil, nil, ErrGroqUnavailable},
		{"unavailable", 503, nil, nil, ErrGroqUnavailable},
		{"gateway timeout", 504, nil, nil, context.DeadlineExceeded},
		{"invalid response", 200, strings.NewReader(secret), nil, ErrGroqResponse},
		{"large response", 200, strings.NewReader(fakeReply + strings.Repeat(" ", 1<<20)), nil, ErrGroqResponse},
		{"read error", 200, iotest.ErrReader(errors.New(secret)), nil, ErrGroqUnavailable},
		{"read timeout", 200, iotest.ErrReader(context.DeadlineExceeded), nil, context.DeadlineExceeded},
		{"transport", 0, nil, errors.New(secret), ErrGroqUnavailable},
		{"timeout", 0, nil, context.DeadlineExceeded, context.DeadlineExceeded},
		{"cancel", 0, nil, context.Canceled, context.Canceled},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sent, authorized := 0, 0
			body := &observedBody{Reader: tc.body}
			transport := offlineTransport(func(req *http.Request) (*http.Response, error) {
				sent++
				req.Body.Close()
				if tc.sendErr != nil {
					return nil, tc.sendErr
				}
				return &http.Response{StatusCode: tc.status, Body: body, Header: http.Header{"Location": {"https://example.invalid/" + fakeKey}}}, nil
			})
			got, err := transcribeGroq(t.Context(), source(), silentFLAC(), fakeKey, func() error { authorized++; return nil }, transport)
			if err != tc.want || !reflect.DeepEqual(got, domain.Transcript{}) {
				t.Fatal("expected exact sanitized error and zero output")
			}
			if sent != 1 || authorized != 1 || (tc.sendErr == nil && !body.closed) {
				t.Fatal("retry, redirect or unclosed response")
			}
		})
	}
}
