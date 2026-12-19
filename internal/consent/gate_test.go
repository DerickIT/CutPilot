package consent

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func sample() Scope {
	return Scope{"prj_example", strings.Repeat("a", 64), "analysis", "Example ASR", "https://example.invalid/transcribe", "model-a", Audio}
}
func openGate(t *testing.T, dir string) *Gate {
	t.Helper()
	g, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { g.Close() })
	return g
}
func accept(t *testing.T, g *Gate, s Scope) Permit {
	t.Helper()
	n, err := g.Present(s)
	if err != nil || g.Accept(n.Token, s) != nil || g.Accept(n.Token, s) != ErrDenied {
		t.Fatal("expected exactly one decision")
	}
	p, err := g.Check(s)
	if err != nil {
		t.Fatal(err)
	}
	return p
}
func TestConsentLifecycle(t *testing.T) {
	dir := t.TempDir()
	g := openGate(t, dir)
	s := sample()
	n, _ := g.Present(s)
	if _, err := g.Check(s); err != ErrDenied {
		t.Fatal("notice itself granted access")
	}
	g.Dismiss(n.Token)
	if g.Accept(n.Token, s) != ErrDenied {
		t.Fatal("dismissed notice")
	}
	n, _ = g.Present(s)
	g.pending.Expires = time.Now().Add(-time.Second)
	if g.Accept(n.Token, s) != ErrDenied {
		t.Fatal("expired notice")
	}
	changed := s
	changed.Model = "other"
	n, _ = g.Present(s)
	if g.Accept(n.Token, changed) != ErrDenied || g.Accept(n.Token, s) != ErrDenied {
		t.Fatal("stale notice")
	}
	p := accept(t, g, s)
	data, err := os.ReadFile(filepath.Join(dir, s.name()))
	if err != nil || bytes.Contains(data, []byte(s.ProjectID)) || bytes.Contains(data, []byte(s.Model)) || bytes.Contains(data, []byte(s.Endpoint)) {
		t.Fatal("private fields persisted")
	}
	g.Close()
	g = openGate(t, dir)
	if g.Recheck(p, s) != nil {
		t.Fatal("grant not durable")
	}
	for _, change := range []func(*Scope){
		func(v *Scope) { v.ProjectID = "prj_other" }, func(v *Scope) { v.SourceHash = strings.Repeat("b", 64) }, func(v *Scope) { v.Purpose = "test" }, func(v *Scope) { v.Recipient = "other" }, func(v *Scope) { v.Endpoint += "/new" }, func(v *Scope) { v.Model = "other" }, func(v *Scope) { v.Data = Planning },
	} {
		v := s
		change(&v)
		if g.Recheck(p, v) != ErrDenied {
			t.Fatal("granted changed scope")
		}
	}
	llm := s
	llm.Data = Planning
	other := accept(t, g, llm)
	n, _ = g.Present(s)
	if g.Revoke(s) != nil || g.Accept(n.Token, s) != ErrDenied || g.Recheck(p, s) != ErrDenied || g.Recheck(other, llm) != nil {
		t.Fatal("wrong revocation scope")
	}
	accept(t, g, s)
	if g.Recheck(p, s) != ErrDenied {
		t.Fatal("revoked permit revived")
	}
	accept(t, g, changed)
	if _, err := g.Check(s); err != ErrDenied {
		t.Fatal("superseded grant")
	}
	if g.Revoke(changed) != nil {
		t.Fatal("revoke")
	}
	g.Close()
	if _, err := openGate(t, dir).Check(changed); err != ErrDenied {
		t.Fatal("revocation not durable")
	}
}
func TestConsentBoundaries(t *testing.T) {
	dir := t.TempDir()
	g := openGate(t, dir)
	s := sample()
	for _, change := range []func(*Scope){
		func(v *Scope) { v.Endpoint = "http://example.invalid" }, func(v *Scope) { v.Endpoint = "https://user@example.invalid" }, func(v *Scope) { v.Endpoint += "?secret=x" }, func(v *Scope) { v.Data = "video" }, func(v *Scope) { v.SourceHash = "" }, func(v *Scope) { v.Model = "" }, func(v *Scope) { v.Purpose = "test"; v.Data = Sample },
	} {
		v := s
		change(&v)
		if _, err := g.Present(v); err != ErrDenied {
			t.Fatal("unsafe scope")
		}
	}
	test := s
	test.Purpose, test.ProjectID, test.SourceHash, test.Data = "test", "", "", Sample
	if g.Recheck(accept(t, g, test), s) != ErrDenied {
		t.Fatal("test authorized project")
	}
	n, _ := g.Present(s)
	var winners atomic.Int32
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			if g.Accept(n.Token, s) == nil {
				winners.Add(1)
			}
		})
	}
	wg.Wait()
	if winners.Load() != 1 {
		t.Fatal("expected a single winner")
	}
	path := filepath.Join(dir, s.name())
	if err := os.WriteFile(path, []byte(s.digest()), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := g.Check(s); err != ErrDenied {
		t.Fatal("accepted truncated record")
	}
	g.Close()
	n, _ = g.Present(s)
	if g.Accept(n.Token, s) != ErrStorage || g.Revoke(s) != ErrStorage {
		t.Fatal("storage failure hidden")
	}
	if _, err := g.Check(s); err != ErrDenied {
		t.Fatal("failed open")
	}
}
