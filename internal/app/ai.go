package app

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode/utf8"

	"cutpilot/internal/asr"
	"cutpilot/internal/consent"
	"cutpilot/internal/credentials"
)

var errAIConfig = errors.New("AI 配置无效：请检查服务商、HTTPS 端点、协议和模型")
var errAIStorage = errors.New("无法读取或保存本机 AI 配置")
var errAIUnavailable = errors.New("此能力尚未接入，未发送任何云请求")

type AIProfile struct {
	Provider string `json:"provider"`
	Protocol string `json:"protocol"`
	BaseURL  string `json:"base_url"`
	Model    string `json:"model"`
	Language string `json:"language"`
}
type AIPublicProfile struct {
	AIProfile
	KeyConfigured bool   `json:"key_configured"`
	TestStatus    string `json:"test_status"`
}
type AIPublicConfig struct {
	LLM         AIPublicProfile `json:"llm"`
	ASR         AIPublicProfile `json:"asr"`
	CloudPolicy string          `json:"cloud_policy"`
}
type aiConfig struct {
	Version int       `json:"version"`
	LLM     AIProfile `json:"llm"`
	ASR     AIProfile `json:"asr"`
}
type aiPending struct{ projectID, kind, purpose, token string }

// AIService is the only UI-facing configuration/consent surface. Never register its dependencies as Wails services.
type AIService struct {
	mu                  sync.Mutex
	root                *os.Root
	config              aiConfig
	vault               *credentials.Store
	gate                *consent.Gate
	sourceHash          func(context.Context, string) (string, error)
	pending             aiPending
	llmRevision         uint64
	llmTesting          bool
	llmApproved         *consent.Permit
	llmApprovedRevision uint64
	llmTest             llmVerification
	testTransport       http.RoundTripper // injected only by package tests; nil uses direct HTTPS
}

// NewAIService uses an existing private local config directory; it performs no network calls.
func NewAIService(dir string, vault *credentials.Store, gate *consent.Gate, sourceHash func(context.Context, string) (string, error)) (*AIService, error) {
	if !filepath.IsAbs(dir) || len(filepath.VolumeName(dir)) > 2 {
		return nil, errAIStorage
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, errAIStorage
	}
	s := &AIService{root: root, vault: vault, gate: gate, sourceHash: sourceHash, config: aiConfig{Version: 1, LLM: AIProfile{Provider: "OpenAI Compatible", Protocol: "openai-compatible"}, ASR: AIProfile{Provider: "Groq", Protocol: "groq", BaseURL: asr.GroqEndpoint, Model: asr.GroqModel, Language: "zh"}}}
	st, err := root.Lstat("ai-config.v1.json")
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil || !st.Mode().IsRegular() || st.Size() > 16384 {
		root.Close()
		return nil, errAIStorage
	}
	f, err := root.Open("ai-config.v1.json")
	if err != nil {
		root.Close()
		return nil, errAIStorage
	}
	defer f.Close()
	d := json.NewDecoder(io.LimitReader(f, 16385))
	d.DisallowUnknownFields()
	var c aiConfig
	if d.Decode(&c) != nil || d.Decode(new(any)) != io.EOF || c.Version != 1 || validateProfile("llm", c.LLM, true) != nil || validateProfile("asr", c.ASR, false) != nil {
		root.Close()
		return nil, errAIStorage
	}
	s.config = c
	return s, nil
}

// CloseAIService releases the configuration handle, not the shared vault or gate.
// A package function deliberately keeps shutdown out of the Wails method surface.
func CloseAIService(s *AIService) error { return s.root.Close() }
func validateProfile(kind string, p AIProfile, allowEmpty bool) error {
	for _, v := range []string{p.Provider, p.Protocol, p.BaseURL, p.Model, p.Language} {
		if len(v) > 2048 || !utf8.ValidString(v) || strings.ContainsAny(v, "\x00\r\n") {
			return errAIConfig
		}
	}
	if kind == "llm" && allowEmpty && p.BaseURL == "" && p.Model == "" && p.Provider == "OpenAI Compatible" && p.Protocol == "openai-compatible" && p.Language == "" {
		return nil
	}
	u, err := url.Parse(p.BaseURL)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.TrimSpace(p.Model) == "" || strings.TrimSpace(p.Provider) == "" {
		return errAIConfig
	}
	if kind == "llm" {
		if p.Protocol != "openai-compatible" || p.Language != "" {
			return errAIConfig
		}
	} else if kind == "asr" {
		if p.Provider != "Groq" || p.Protocol != "groq" || p.BaseURL != asr.GroqEndpoint || p.Model != asr.GroqModel || p.Language != "zh" {
			return errAIConfig
		}
	} else {
		return errAIConfig
	}
	return nil
}
func (s *AIService) GetPublicConfig() (AIPublicConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	pub := func(p AIProfile, kind string) (AIPublicProfile, error) {
		out := AIPublicProfile{AIProfile: p, TestStatus: "unavailable"}
		if s.vault == nil {
			return out, nil
		}
		key, err := s.vault.Get(kind)
		if err == nil {
			out.KeyConfigured = true
			if kind == "llm" {
				out.TestStatus = s.llmStatusLocked(key)
			}
		} else if !errors.Is(err, credentials.ErrMissing) {
			return out, err
		}
		return out, nil
	}
	llm, err := pub(s.config.LLM, "llm")
	if err != nil {
		return AIPublicConfig{}, err
	}
	a, err := pub(s.config.ASR, "asr")
	if err != nil {
		return AIPublicConfig{}, err
	}
	return AIPublicConfig{LLM: llm, ASR: a, CloudPolicy: "per-project-explicit-consent"}, nil
}
func (s *AIService) save(kind string, p AIProfile) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := validateProfile(kind, p, false); err != nil {
		return err
	}
	next := s.config
	if kind == "llm" {
		next.LLM = p
	} else {
		next.ASR = p
	}
	data, err := json.Marshal(next)
	if err != nil {
		return errAIStorage
	}
	tmp := ".ai-" + rand.Text()
	f, err := s.root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return errAIStorage
	}
	defer s.root.Remove(tmp)
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return errAIStorage
	}
	if s.root.Rename(tmp, "ai-config.v1.json") != nil {
		return errAIStorage
	}
	s.config = next
	if kind == "llm" {
		s.llmRevision++
		s.llmTest = llmVerification{}
	}
	return nil
}
func (s *AIService) SaveLLMProfile(p AIProfile) error { return s.save("llm", p) }
func (s *AIService) SaveASRProfile(p AIProfile) error { return s.save("asr", p) }
func (s *AIService) SetSecret(kind, secret string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.vault == nil {
		return errAIUnavailable
	}
	if err := s.vault.Set(kind, secret); err != nil {
		return err
	}
	if kind == "llm" {
		s.llmRevision++
		s.llmTest = llmVerification{}
	}
	return nil
}
func (s *AIService) DeleteSecret(kind string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.vault == nil {
		return errAIUnavailable
	}
	if err := s.vault.Delete(kind); err != nil {
		return err
	}
	if kind == "llm" {
		s.llmRevision++
		s.llmTest = llmVerification{}
	}
	return nil
}
func (s *AIService) scope(ctx context.Context, projectID, kind, purpose string) (consent.Scope, error) {
	p := s.config.LLM
	data := consent.Planning
	if kind == "asr" {
		p = s.config.ASR
		data = consent.Audio
	} else if kind != "llm" {
		return consent.Scope{}, errAIConfig
	}
	if err := validateProfile(kind, p, false); err != nil {
		return consent.Scope{}, err
	}
	hash := ""
	if purpose == "test" {
		if projectID != "" {
			return consent.Scope{}, consent.ErrDenied
		}
		data = consent.Sample
		if kind == "llm" {
			p.BaseURL = llmTestEndpoint(p.BaseURL)
		}
	} else if purpose == "analysis" {
		if s.sourceHash == nil || projectID == "" {
			return consent.Scope{}, errAIUnavailable
		}
		var err error
		hash, err = s.sourceHash(ctx, projectID)
		if err != nil {
			return consent.Scope{}, errors.New("无法核对当前工程源素材")
		}
	} else {
		return consent.Scope{}, consent.ErrDenied
	}
	return consent.Scope{ProjectID: projectID, SourceHash: hash, Purpose: purpose, Recipient: p.Provider, Endpoint: p.BaseURL, Model: p.Model, Data: data}, nil
}
func (s *AIService) PresentConsent(ctx context.Context, projectID, kind, purpose string) (consent.Notice, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gate == nil {
		return consent.Notice{}, errAIUnavailable
	}
	scope, err := s.scope(ctx, projectID, kind, purpose)
	if err != nil {
		return consent.Notice{}, err
	}
	notice, err := s.gate.Present(scope)
	if err == nil {
		s.pending = aiPending{projectID, kind, purpose, notice.Token}
	}
	return notice, err
}
func (s *AIService) AcceptConsent(ctx context.Context, token string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gate == nil || token == "" || token != s.pending.token {
		return consent.ErrDenied
	}
	p := s.pending
	s.pending = aiPending{}
	scope, err := s.scope(ctx, p.projectID, p.kind, p.purpose)
	if err != nil {
		s.gate.Dismiss(token)
		return err
	}
	if err := s.gate.Accept(token, scope); err != nil {
		return err
	}
	if p.kind == "llm" && p.purpose == "test" {
		permit, err := s.gate.Check(scope)
		if err != nil {
			return err
		}
		s.llmApproved = &permit
		s.llmApprovedRevision = s.llmRevision
	}
	return nil
}
func (s *AIService) DismissConsent(token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gate != nil {
		s.gate.Dismiss(token)
	}
	if token == s.pending.token {
		s.pending = aiPending{}
	}
}
func (s *AIService) RevokeConsent(ctx context.Context, projectID, kind, purpose string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gate == nil {
		return errAIUnavailable
	}
	scope, err := s.scope(ctx, projectID, kind, purpose)
	if err != nil {
		return err
	}
	return s.gate.Revoke(scope)
}

// AIProviderAccess is Go-only. Do not register this type with Wails.
type AIProviderAccess struct{ s *AIService }

func ProviderAccess(s *AIService) AIProviderAccess { return AIProviderAccess{s} }
func (a AIProviderAccess) Scope(ctx context.Context, projectID, kind, purpose string) (consent.Scope, error) {
	a.s.mu.Lock()
	defer a.s.mu.Unlock()
	return a.s.scope(ctx, projectID, kind, purpose)
}
func (a AIProviderAccess) Key(kind string) (string, error) {
	if a.s.vault == nil {
		return "", errAIUnavailable
	}
	return a.s.vault.Get(kind)
}
func (a AIProviderAccess) Profile(kind string) (AIProfile, error) {
	a.s.mu.Lock()
	defer a.s.mu.Unlock()
	if kind == "llm" {
		return a.s.config.LLM, nil
	}
	if kind == "asr" {
		return a.s.config.ASR, nil
	}
	return AIProfile{}, errAIConfig
}
