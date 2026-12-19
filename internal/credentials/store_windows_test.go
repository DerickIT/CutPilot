//go:build windows

package credentials

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestDPAPITemporarySyntheticSecret(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	const secret = "synthetic-test-secret-NOT-A-REAL-KEY"
	if _, err = s.Get("llm"); !errors.Is(err, ErrMissing) {
		t.Fatalf("missing: %v", err)
	}
	if err = s.Set("llm", secret); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "llm.dpapi.v1"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(data, []byte(secret)) {
		t.Fatal("plaintext on disk")
	}
	got, err := s.Get("llm")
	if err != nil || got != secret {
		t.Fatal("DPAPI roundtrip failed")
	}
	if err = s.Set("llm", secret+"-replacement"); err != nil {
		t.Fatal(err)
	}
	if err = s.Set("../escape", secret); !errors.Is(err, ErrInvalid) {
		t.Fatal("unsafe name accepted")
	}
	if err = s.Set("asr", "bad\nsecret"); !errors.Is(err, ErrInvalid) {
		t.Fatal("header injection accepted")
	}
	if err = os.WriteFile(filepath.Join(dir, "asr.dpapi.v1"), []byte("corrupt ciphertext"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get("asr"); !errors.Is(err, ErrStorage) {
		t.Fatal("corruption accepted")
	}
	if err = s.Delete("llm"); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get("llm"); !errors.Is(err, ErrMissing) {
		t.Fatal("delete failed")
	}
}
