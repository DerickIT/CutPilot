//go:build windows

package app

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"cutpilot/internal/credentials"
)

func TestAISecretPublicStateNeverReturnsRawKey(t *testing.T) {
	dir := t.TempDir()
	vault, err := credentials.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer vault.Close()
	service, err := NewAIService(dir, vault, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer CloseAIService(service)
	const synthetic = "synthetic-NOT-A-REAL-KEY-42"
	if err = service.SetSecret("llm", synthetic); err != nil {
		t.Fatal(err)
	}
	public, err := service.GetPublicConfig()
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(public)
	if err != nil {
		t.Fatal(err)
	}
	if !public.LLM.KeyConfigured || public.ASR.KeyConfigured || strings.Contains(string(data), synthetic) {
		t.Fatal("public secret metadata incorrect")
	}
	got, err := ProviderAccess(service).Key("llm")
	if err != nil || got != synthetic {
		t.Fatal("Go-only adapter cannot access configured key")
	}
	if err = service.DeleteSecret("llm"); err != nil {
		t.Fatal(err)
	}
	public, err = service.GetPublicConfig()
	if err != nil || public.LLM.KeyConfigured {
		t.Fatal("deleted secret still configured")
	}
	// Wails registers every exported service method: no secret reads or shutdown here.
	methods := reflect.TypeOf(service)
	for _, name := range []string{"Key", "GetSecret", "Profile", "Scope", "Close", "ProviderAccess"} {
		if _, ok := methods.MethodByName(name); ok {
			t.Fatalf("unsafe binding surface: %s", name)
		}
	}
}

func TestAIConfigIndependentASRAndCorruptionFailsClosed(t *testing.T) {
	dir := t.TempDir()
	service, err := NewAIService(dir, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	initial, err := service.GetPublicConfig()
	if err != nil {
		t.Fatal(err)
	}
	if err = service.SaveASRProfile(initial.ASR.AIProfile); err != nil {
		t.Fatal(err)
	}
	if err = CloseAIService(service); err != nil {
		t.Fatal(err)
	}
	reopened, err := NewAIService(dir, nil, nil, nil)
	if err != nil {
		t.Fatal("saving ASR alone must preserve unconfigured LLM")
	}
	old := reopened.config
	CloseAIService(reopened)
	if err = reopened.SaveLLMProfile(llmProfile()); err == nil || reopened.config != old {
		t.Fatal("failed save changed live config")
	}
	if err = os.WriteFile(filepath.Join(dir, "ai-config.v1.json"), []byte(`{"version":1,"unexpected":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	if bad, err := NewAIService(dir, nil, nil, nil); err == nil {
		CloseAIService(bad)
		t.Fatal("corrupt config silently accepted")
	}
}
