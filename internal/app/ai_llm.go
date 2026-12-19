package app

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

var errLLMTest = errors.New("模型验证失败：请检查连接、模型及工具调用能力；未保存响应正文")
var errLLMChanged = errors.New("模型配置、密钥或测试授权已变化，请重新授权并测试")
var errLLMBusy = errors.New("模型连接测试正在进行，请稍候")

type LLMTestResult struct {
	Provider       string `json:"provider"`
	Model          string `json:"model"`
	Status         string `json:"status"`
	Text           bool   `json:"text"`
	ToolCalling    bool   `json:"tool_calling"`
	JSONSchema     bool   `json:"json_schema"`
	LatencyMS      int64  `json:"latency_ms"`
	InputTokens    int64  `json:"input_tokens"`
	OutputTokens   int64  `json:"output_tokens"`
	UsageAvailable bool   `json:"usage_available"`
}
type llmVerification struct {
	fingerprint [32]byte
	revision    uint64
	result      LLMTestResult
}

func llmFingerprint(p AIProfile, key string) [32]byte {
	data, _ := json.Marshal(p)
	data = append(data, 0)
	data = append(data, key...)
	defer clear(data)
	return sha256.Sum256(data)
}
func (s *AIService) llmStatusLocked(key string) string {
	if s.llmTesting {
		return "testing"
	}
	if s.llmTest.fingerprint != llmFingerprint(s.config.LLM, key) || s.llmTest.revision != s.llmRevision {
		return "untested"
	}
	if s.llmTest.result.Status == "pass" {
		return "pass"
	}
	if s.llmTest.result.Status == "failed" {
		return "failed"
	}
	return "untested"
}

// VerifiedLLM is Go-only: it authorizes no upload and does not replace per-project consent.
func (a AIProviderAccess) VerifiedLLM() bool {
	a.s.mu.Lock()
	defer a.s.mu.Unlock()
	if a.s.vault == nil {
		return false
	}
	key, err := a.s.vault.Get("llm")
	return err == nil && a.s.llmStatusLocked(key) == "pass"
}
// Pi appends the route itself. Accept either form in Settings but bind both
// diagnostic and analysis consent to the actual POST endpoint.
const chatRoute = "/chat/completions"

func llmEndpoint(base string) string {
	base = strings.TrimSuffix(strings.TrimRight(base, "/"), chatRoute)
	return strings.TrimRight(base, "/") + chatRoute
}
func llmTransport() *http.Transport {
	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	return &http.Transport{Proxy: nil, DialContext: (&net.Dialer{Timeout: 10 * time.Second}).DialContext, Protocols: protocols, DisableKeepAlives: true, DisableCompression: true, TLSHandshakeTimeout: 10 * time.Second, ResponseHeaderTimeout: 15 * time.Second, MaxResponseHeaderBytes: 16 << 10}
}

type llmReply struct {
	Choices []struct {
		Message struct {
			Content   string `json:"content"`
			ToolCalls []struct {
				ID       string `json:"id"`
				Type     string `json:"type"`
				Function struct {
					Name      string `json:"name"`
					Arguments string `json:"arguments"`
				} `json:"function"`
			} `json:"tool_calls"`
		} `json:"message"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage *struct {
		PromptTokens     int64 `json:"prompt_tokens"`
		CompletionTokens int64 `json:"completion_tokens"`
	} `json:"usage"`
}

func strictDiagnostic(raw string, challenge string) bool {
	var v struct {
		Echo string `json:"echo"`
		OK   bool   `json:"ok"`
	}
	d := json.NewDecoder(strings.NewReader(raw))
	d.DisallowUnknownFields()
	return d.Decode(&v) == nil && d.Decode(new(any)) == io.EOF && v.Echo == challenge && v.OK
}

// TestLLM only sends synthetic diagnostic content after independent D02 test consent.
// The only executable tool is an in-memory echo; no provider content is logged or persisted.
func (s *AIService) TestLLM(ctx context.Context) (result LLMTestResult, err error) {
	s.mu.Lock()
	if s.llmTesting {
		s.mu.Unlock()
		return result, errLLMBusy
	}
	if s.vault == nil || s.gate == nil {
		s.mu.Unlock()
		return result, errAIUnavailable
	}
	p := s.config.LLM
	scope, scopeErr := s.scope(ctx, "", "llm", "test")
	if scopeErr != nil {
		s.mu.Unlock()
		return result, scopeErr
	}
	key, keyErr := s.vault.Get("llm")
	if keyErr != nil {
		s.mu.Unlock()
		return result, keyErr
	}
	if s.llmApproved == nil || s.llmApprovedRevision != s.llmRevision {
		s.mu.Unlock()
		return result, errLLMChanged
	}
	permit := *s.llmApproved
	s.llmApproved = nil // one explicit D02 confirmation per billable diagnostic, never across restarts
	if permitErr := s.gate.Recheck(permit, scope); permitErr != nil {
		s.mu.Unlock()
		return result, permitErr
	}
	revision := s.llmRevision
	fingerprint := llmFingerprint(p, key)
	transport := s.testTransport
	s.llmTesting = true
	s.llmTest = llmVerification{}
	s.mu.Unlock()
	start := time.Now()
	result = LLMTestResult{Provider: p.Provider, Model: p.Model, Status: "failed"}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	live := func() error {
		if ctx.Err() != nil {
			return errLLMTest
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		current, currentErr := s.vault.Get("llm")
		if currentErr != nil || s.llmRevision != revision || s.config.LLM != p || llmFingerprint(p, current) != fingerprint {
			return errLLMChanged
		}
		actual, scopeErr := s.scope(ctx, "", "llm", "test")
		if scopeErr != nil || actual != scope || s.gate.Recheck(permit, actual) != nil {
			return errLLMChanged
		}
		return nil
	}
	defer func() {
		if finalErr := live(); finalErr != nil {
			err = finalErr
			result.Status = "failed"
		}
		result.LatencyMS = time.Since(start).Milliseconds()
		s.mu.Lock()
		defer s.mu.Unlock()
		s.llmTesting = false
		if s.llmRevision == revision && s.config.LLM == p {
			s.llmTest = llmVerification{fingerprint: fingerprint, revision: revision, result: result}
		}
	}()
	if transport == nil {
		direct := llmTransport()
		defer direct.CloseIdleConnections()
		transport = direct
	}
	endpoint := llmEndpoint(p.BaseURL)
	send := func(payload map[string]any) (llmReply, error) {
		var reply llmReply
		payload["model"] = p.Model
		payload["stream"] = false
		payload["max_tokens"] = 256
		body, marshalErr := json.Marshal(payload)
		if marshalErr != nil {
			return reply, errLLMTest
		}
		requestCtx, requestCancel := context.WithTimeout(ctx, 20*time.Second)
		defer requestCancel()
		req, requestErr := http.NewRequestWithContext(requestCtx, http.MethodPost, endpoint, bytes.NewReader(body))
		if requestErr != nil {
			return reply, errLLMTest
		}
		req.GetBody = nil
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+key)
		if e := live(); e != nil {
			return reply, e
		}
		// RoundTrip deliberately does not follow redirects or perform application retries.
		response, requestErr := transport.RoundTrip(req)
		if requestErr != nil {
			return reply, errLLMTest
		}
		if response == nil || response.Body == nil {
			return reply, errLLMTest
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			return reply, errLLMTest
		}
		data, readErr := io.ReadAll(io.LimitReader(response.Body, (64<<10)+1))
		defer clear(data)
		if readErr != nil || len(data) > 64<<10 {
			return reply, errLLMTest
		}
		decoder := json.NewDecoder(bytes.NewReader(data))
		if decoder.Decode(&reply) != nil || decoder.Decode(new(any)) != io.EOF || len(reply.Choices) != 1 {
			return reply, errLLMTest
		}
		if reply.Usage != nil && reply.Usage.PromptTokens >= 0 && reply.Usage.CompletionTokens >= 0 && reply.Usage.PromptTokens <= 1000000 && reply.Usage.CompletionTokens <= 1000000 {
			result.UsageAvailable = true
			result.InputTokens += reply.Usage.PromptTokens
			result.OutputTokens += reply.Usage.CompletionTokens
		}
		return reply, nil
	}
	challenge := "cutpilot-" + rand.Text()
	user := func(content string) map[string]any { return map[string]any{"role": "user", "content": content} }
	reply, e := send(map[string]any{"messages": []any{user("Synthetic connection test only. Reply exactly: " + challenge)}})
	if e != nil {
		return result, e
	}
	if reply.Choices[0].FinishReason != "stop" || len(reply.Choices[0].Message.ToolCalls) != 0 || strings.TrimSpace(reply.Choices[0].Message.Content) != challenge {
		return result, errLLMTest
	}
	result.Text = true
	tool := map[string]any{"type": "function", "function": map[string]any{"name": "echo", "description": "Return a synthetic diagnostic value unchanged; no filesystem or network access.", "parameters": map[string]any{"type": "object", "properties": map[string]any{"value": map[string]any{"type": "string", "enum": []string{challenge}}}, "required": []string{"value"}, "additionalProperties": false}}}
	instruction := user("Call the echo diagnostic exactly once with value " + challenge + ". After receiving its result, reply with only the receipt field from the tool result, exactly.")
	reply, e = send(map[string]any{"messages": []any{instruction}, "tools": []any{tool}, "tool_choice": map[string]any{"type": "function", "function": map[string]any{"name": "echo"}}})
	if e != nil {
		return result, e
	}
	calls := reply.Choices[0].Message.ToolCalls
	if reply.Choices[0].FinishReason != "tool_calls" || len(calls) != 1 || calls[0].Type != "function" || calls[0].Function.Name != "echo" || len(calls[0].ID) == 0 || len(calls[0].ID) > 128 {
		return result, errLLMTest
	}
	for _, r := range calls[0].ID {
		if r < '!' || r > '~' {
			return result, errLLMTest
		}
	}
	var args struct {
		Value string `json:"value"`
	}
	decoder := json.NewDecoder(strings.NewReader(calls[0].Function.Arguments))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&args) != nil || decoder.Decode(new(any)) != io.EOF || args.Value != challenge {
		return result, errLLMTest
	}
	// Reconstruct from validated fields, never replay arbitrary assistant content.
	arguments, _ := json.Marshal(map[string]string{"value": challenge})
	assistant := map[string]any{"role": "assistant", "content": nil, "tool_calls": []any{map[string]any{"id": calls[0].ID, "type": "function", "function": map[string]any{"name": "echo", "arguments": string(arguments)}}}}
	// The receipt exists only in the tool reply, so repeating the user's challenge cannot pass check 2.
	receipt := "receipt-" + rand.Text()
	toolOutput, _ := json.Marshal(map[string]string{"echo": args.Value, "receipt": receipt})
	reply, e = send(map[string]any{"messages": []any{instruction, assistant, map[string]any{"role": "tool", "tool_call_id": calls[0].ID, "content": string(toolOutput)}}, "tools": []any{tool}, "tool_choice": "none"})
	if e != nil {
		return result, e
	}
	if reply.Choices[0].FinishReason != "stop" || len(reply.Choices[0].Message.ToolCalls) != 0 || strings.TrimSpace(reply.Choices[0].Message.Content) != receipt {
		return result, errLLMTest
	}
	result.ToolCalling = true
	schema := map[string]any{"type": "object", "properties": map[string]any{"echo": map[string]any{"type": "string", "enum": []string{challenge}}, "ok": map[string]any{"type": "boolean", "enum": []bool{true}}}, "required": []string{"echo", "ok"}, "additionalProperties": false}
	reply, e = send(map[string]any{"messages": []any{user("Return JSON with echo equal to " + challenge + " and ok equal to true.")}, "response_format": map[string]any{"type": "json_schema", "json_schema": map[string]any{"name": "cutpilot_diagnostic", "strict": true, "schema": schema}}})
	if e != nil {
		return result, e
	}
	if reply.Choices[0].FinishReason != "stop" || len(reply.Choices[0].Message.ToolCalls) != 0 || !strictDiagnostic(reply.Choices[0].Message.Content, challenge) {
		return result, errLLMTest
	}
	result.JSONSchema = true
	result.Status = "pass"
	return result, nil
}
