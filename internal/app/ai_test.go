package app

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"cutpilot/internal/asr"
	"cutpilot/internal/consent"
)

func newTestAI(t *testing.T) (*AIService, *consent.Gate, string) {
	t.Helper()
	dir := t.TempDir()
	gate, err := consent.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { gate.Close() })
	svc, err := NewAIService(dir, nil, gate, func(context.Context, string) (string, error) { return strings.Repeat("a", 64), nil })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { CloseAIService(svc) })
	return svc, gate, dir
}
func llmProfile() AIProfile {
	return AIProfile{Provider: "Example", Protocol: "openai-compatible", BaseURL: "https://example.invalid/v1", Model: "synthetic-model"}
}
func TestAIConfigPersistsAndRejectsUnsafeEndpoints(t *testing.T) {
	s, _, dir := newTestAI(t)
	ctx := context.Background()
	p := llmProfile()
	initial, err := s.GetPublicConfig()
	if err != nil || initial.LLM.KeyConfigured || initial.LLM.TestStatus != "unavailable" {
		t.Fatal("default state incorrect")
	}
	if err = s.SaveLLMProfile(p); err != nil {
		t.Fatal(err)
	}
	loaded, err := NewAIService(dir, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer CloseAIService(loaded)
	pub, err := loaded.GetPublicConfig()
	if err != nil || pub.LLM.AIProfile != p {
		t.Fatal("profile not persisted")
	}
	for _, endpoint := range []string{"http://example.invalid/v1", "https://secret@example.invalid/v1", "https://example.invalid/v1?key=secret", "https://example.invalid/v1#secret"} {
		bad := p
		bad.BaseURL = endpoint
		if s.SaveLLMProfile(bad) == nil {
			t.Fatal("accepted unsafe endpoint")
		}
	}
	badASR := initial.ASR.AIProfile
	badASR.Model = "not-supported"
	if s.SaveASRProfile(badASR) == nil {
		t.Fatal("accepted unsupported ASR model")
	}
	scope, err := ProviderAccess(s).Scope(ctx, "project-a", "asr", "analysis")
	if err != nil || scope.Recipient != "Groq" || scope.Endpoint != asr.GroqEndpoint || scope.Model != asr.GroqModel {
		t.Fatal("Groq preset scope mismatch")
	}
	if _, err = ProviderAccess(s).Key("llm"); !errors.Is(err, errAIUnavailable) {
		t.Fatal("nil vault succeeded")
	}
	raw, _ := json.Marshal(pub)
	if strings.Contains(string(raw), "source_hash") {
		t.Fatal("private project data leaked")
	}
}
func TestLLMDiagnosticAndAnalysisShareEndpointNotConsent(t *testing.T) {
	s, _, _ := newTestAI(t)
	ctx := context.Background()
	const endpoint = "https://example.invalid/v1/chat/completions"
	for _, base := range []string{"https://example.invalid/v1", "https://example.invalid/v1/", endpoint, endpoint + "/"} {
		p := llmProfile()
		p.BaseURL = base
		if err := s.SaveLLMProfile(p); err != nil {
			t.Fatal(err)
		}
		test, err := ProviderAccess(s).Scope(ctx, "", "llm", "test")
		if err != nil || test.Endpoint != endpoint || test.Data != consent.Sample {
			t.Fatalf("diagnostic scope for %q: %+v %v", base, test, err)
		}
		analysis, err := ProviderAccess(s).Scope(ctx, "project-a", "llm", "analysis")
		if err != nil || analysis.Endpoint != endpoint || analysis.Data != consent.Planning || analysis.Purpose == test.Purpose {
			t.Fatalf("planning scope for %q: %+v %v", base, analysis, err)
		}
	}
}

func TestAIConsentRecomputesLiveScopeAndDoesNotConfirmProduction(t *testing.T) {
	s, gate, _ := newTestAI(t)
	ctx := context.Background()
	p := llmProfile()
	if err := s.SaveLLMProfile(p); err != nil {
		t.Fatal(err)
	}
	notice, err := s.PresentConsent(ctx, "project-a", "llm", "analysis")
	if err != nil {
		t.Fatal(err)
	}
	p.Model = "changed-model"
	if err = s.SaveLLMProfile(p); err != nil {
		t.Fatal(err)
	}
	if err = s.AcceptConsent(ctx, notice.Token); !errors.Is(err, consent.ErrDenied) {
		t.Fatal("stale notice accepted")
	}
	notice, err = s.PresentConsent(ctx, "project-a", "llm", "analysis")
	if err != nil {
		t.Fatal(err)
	}
	if err = s.AcceptConsent(ctx, notice.Token); err != nil {
		t.Fatal(err)
	}
	if _, err = gate.Check(notice.Scope); err != nil {
		t.Fatal(err)
	}
	if err = s.AcceptConsent(ctx, notice.Token); !errors.Is(err, consent.ErrDenied) {
		t.Fatal("notice replay accepted")
	}
	if err = s.RevokeConsent(ctx, "project-a", "llm", "analysis"); err != nil {
		t.Fatal(err)
	}
	if _, err = gate.Check(notice.Scope); !errors.Is(err, consent.ErrDenied) {
		t.Fatal("revoked grant accepted")
	}
	notice, err = s.PresentConsent(ctx, "", "llm", "test")
	if err != nil {
		t.Fatal(err)
	}
	if notice.Scope.Data != consent.Sample || notice.Scope.SourceHash != "" {
		t.Fatal("test scope included project material")
	}
	s.DismissConsent(notice.Token)
	if s.AcceptConsent(ctx, notice.Token) == nil {
		t.Fatal("dismissed notice accepted")
	}
	if _, err = s.PresentConsent(ctx, "project-a", "llm", "test"); err == nil {
		t.Fatal("project test consent accepted")
	}
}
