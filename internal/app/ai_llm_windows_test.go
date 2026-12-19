//go:build windows

package app

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"cutpilot/internal/consent"
	"cutpilot/internal/credentials"
)

type diagnosticTransport func(*http.Request) (*http.Response, error)

func (f diagnosticTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func llmService(t *testing.T) *AIService {
	t.Helper()
	dir := t.TempDir()
	v, e := credentials.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { v.Close() })
	g, e := consent.Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { g.Close() })
	s, e := NewAIService(dir, v, g, nil)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { CloseAIService(s) })
	if e = s.SaveLLMProfile(llmProfile()); e != nil {
		t.Fatal(e)
	}
	if e = s.SetSecret("llm", "synthetic-test-NOT-A-REAL-KEY"); e != nil {
		t.Fatal(e)
	}
	return s
}
func authorizeLLMTest(t *testing.T, s *AIService) {
	t.Helper()
	n, e := s.PresentConsent(context.Background(), "", "llm", "test")
	if e != nil {
		t.Fatal(e)
	}
	if !strings.HasSuffix(n.Scope.Endpoint, "/chat/completions") {
		t.Fatal("notice is not actual dispatch endpoint")
	}
	if e = s.AcceptConsent(context.Background(), n.Token); e != nil {
		t.Fatal(e)
	}
}
func syntheticDiagnostic(t *testing.T, step int, req *http.Request) *http.Response {
	t.Helper()
	if req.URL.Scheme != "https" || req.GetBody != nil || req.Header.Get("Authorization") != "Bearer synthetic-test-NOT-A-REAL-KEY" {
		t.Fatal("unsafe request")
	}
	if _, ok := req.Context().Deadline(); !ok {
		t.Fatal("missing request deadline")
	}
	var body map[string]any
	if json.NewDecoder(req.Body).Decode(&body) != nil {
		t.Fatal("bad request JSON")
	}
	messages := body["messages"].([]any)
	content := messages[0].(map[string]any)["content"].(string)
	var challenge string
	switch step {
	case 1:
		challenge = strings.TrimPrefix(content, "Synthetic connection test only. Reply exactly: ")
	case 2, 3:
		challenge = strings.Split(strings.TrimPrefix(content, "Call the echo diagnostic exactly once with value "), ". After")[0]
	case 4:
		challenge = strings.TrimSuffix(strings.TrimPrefix(content, "Return JSON with echo equal to "), " and ok equal to true.")
	default:
		t.Fatal("unexpected request count")
	}
	if !strings.HasPrefix(challenge, "cutpilot-") {
		t.Fatal("missing synthetic nonce")
	}
	message := map[string]any{"content": challenge}
	finish := "stop"
	if step == 2 {
		finish = "tool_calls"
		message = map[string]any{"tool_calls": []any{map[string]any{"id": "diagnostic-1", "type": "function", "function": map[string]any{"name": "echo", "arguments": `{"value":"` + challenge + `"}`}}}}
	}
	if step == 3 {
		if len(messages) != 3 || messages[2].(map[string]any)["role"] != "tool" {
			t.Fatal("tool result not returned to model")
		}
		var output map[string]string
		if e := json.Unmarshal([]byte(messages[2].(map[string]any)["content"].(string)), &output); e != nil || output["echo"] != challenge || !strings.HasPrefix(output["receipt"], "receipt-") {
			t.Fatal("invalid echo receipt")
		}
		message["content"] = output["receipt"]
	}
	if step == 4 {
		if body["response_format"] == nil {
			t.Fatal("missing JSON schema")
		}
		message["content"] = `{"echo":"` + challenge + `","ok":true}`
	}
	raw, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": message, "finish_reason": finish}}, "usage": map[string]any{"prompt_tokens": 3, "completion_tokens": 2}})
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}
}
func TestLLMVerificationAndInvalidationOffline(t *testing.T) {
	s := llmService(t)
	calls := 0
	s.testTransport = diagnosticTransport(func(r *http.Request) (*http.Response, error) { calls++; return syntheticDiagnostic(t, calls, r), nil })
	if _, err := s.TestLLM(context.Background()); err == nil || calls != 0 {
		t.Fatal("test sent without consent")
	}
	authorizeLLMTest(t, s)
	result, err := s.TestLLM(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if calls != 4 || !result.Text || !result.ToolCalling || !result.JSONSchema || result.Status != "pass" || result.InputTokens != 12 || result.OutputTokens != 8 || !ProviderAccess(s).VerifiedLLM() {
		t.Fatal("three-check verification failed")
	}
	pub, err := s.GetPublicConfig()
	if err != nil || pub.LLM.TestStatus != "pass" {
		t.Fatal("missing pass state")
	}
	if err = s.SetSecret("llm", "synthetic-test-NOT-A-REAL-KEY"); err != nil {
		t.Fatal(err)
	}
	if ProviderAccess(s).VerifiedLLM() {
		t.Fatal("key save did not invalidate verification")
	}
	calls = 0
	if _, e := s.TestLLM(context.Background()); e == nil || calls != 0 {
		t.Fatal("reused a consumed test authorization")
	}
	authorizeLLMTest(t, s)
	result, err = s.TestLLM(context.Background())
	if err != nil || result.Status != "pass" {
		t.Fatal(err)
	}
	if err = s.SaveLLMProfile(llmProfile()); err != nil {
		t.Fatal(err)
	}
	if ProviderAccess(s).VerifiedLLM() {
		t.Fatal("profile save did not invalidate verification")
	}
	calls = 0
	authorizeLLMTest(t, s)
	if _, err = s.TestLLM(context.Background()); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewAIService(s.root.Name(), s.vault, s.gate, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer CloseAIService(reopened)
	if ProviderAccess(reopened).VerifiedLLM() {
		t.Fatal("verification survived restart")
	}
}
func TestLLMRevocationAndConfigChangeStopNextRequest(t *testing.T) {
	for _, change := range []string{"revoke", "key", "profile"} {
		t.Run(change, func(t *testing.T) {
			s := llmService(t)
			authorizeLLMTest(t, s)
			calls := 0
			s.testTransport = diagnosticTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				response := syntheticDiagnostic(t, calls, r)
				switch change {
				case "revoke":
					if e := s.RevokeConsent(context.Background(), "", "llm", "test"); e != nil {
						t.Fatal(e)
					}
				case "key":
					if e := s.SetSecret("llm", "synthetic-new-key"); e != nil {
						t.Fatal(e)
					}
				case "profile":
					p := llmProfile()
					p.Model = "changed"
					if e := s.SaveLLMProfile(p); e != nil {
						t.Fatal(e)
					}
				}
				return response, nil
			})
			if _, e := s.TestLLM(context.Background()); e == nil || calls != 1 || ProviderAccess(s).VerifiedLLM() {
				t.Fatal("changed permission/config dispatched again")
			}
		})
	}
}
func TestLLMProviderFailuresAreSanitizedOffline(t *testing.T) {
	for _, mode := range []string{"network", "redirect", "malformed", "tool", "large", "json"} {
		t.Run(mode, func(t *testing.T) {
			s := llmService(t)
			authorizeLLMTest(t, s)
			calls := 0
			s.testTransport = diagnosticTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if mode == "network" {
					return nil, errors.New("private provider body synthetic-test-NOT-A-REAL-KEY")
				}
				if mode == "redirect" {
					return &http.Response{StatusCode: 307, Header: http.Header{"Location": []string{"https://leak.invalid"}}, Body: io.NopCloser(strings.NewReader("private provider body"))}, nil
				}
				if mode == "malformed" {
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("private provider body"))}, nil
				}
				if mode == "large" {
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(strings.Repeat("x", 65537)))}, nil
				}
				response := syntheticDiagnostic(t, calls, r)
				if mode == "tool" && calls == 2 {
					response.Body = io.NopCloser(strings.NewReader(`{"choices":[{"message":{"tool_calls":[{"id":"x","type":"function","function":{"name":"bash","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}`))
				}
				if mode == "json" && calls == 4 {
					response.Body = io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"{}"},"finish_reason":"stop"}]}`))
				}
				return response, nil
			})
			result, e := s.TestLLM(context.Background())
			if e == nil || strings.Contains(e.Error(), "private provider body") || strings.Contains(e.Error(), "NOT-A-REAL-KEY") || result.Status != "failed" || ProviderAccess(s).VerifiedLLM() {
				t.Fatal("unsafe failure")
			}
			if mode == "redirect" && calls != 1 {
				t.Fatal("redirect followed")
			}
		})
	}
}
func TestLLMTransportIsDirectAndCancellationBounded(t *testing.T) {
	transport := llmTransport()
	defer transport.CloseIdleConnections()
	if transport.Proxy != nil || !transport.DisableKeepAlives || transport.ResponseHeaderTimeout <= 0 || transport.TLSHandshakeTimeout <= 0 {
		t.Fatal("unsafe production transport")
	}
	s := llmService(t)
	authorizeLLMTest(t, s)
	calls := 0
	s.testTransport = diagnosticTransport(func(r *http.Request) (*http.Response, error) { calls++; return nil, errors.New("must not run") })
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, e := s.TestLLM(ctx); e == nil || calls != 0 {
		t.Fatal("cancelled test dispatched")
	}
}
