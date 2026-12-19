// Package consent owns D02 cloud permissions in the host's private user
// configuration directory. It is not a Worker tool or a Wails service.
package consent

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

var (
	ErrDenied  = errors.New("需要重新确认云数据授权")
	ErrStorage = errors.New("无法更新本机授权，请检查配置目录")
)

const (
	Audio    = "extracted-mono-flac"
	Planning = "instruction+transcript+project-summary+template-summary"
	Sample   = "synthetic-test-sample"
)

// Go builds this from the live project and provider settings, never from a
// submitted form. Data is a closed category, not caller-supplied content.
type Scope struct {
	ProjectID  string `json:"project_id"`
	SourceHash string `json:"source_hash"`
	Purpose    string `json:"purpose"`
	Recipient  string `json:"recipient"`
	Endpoint   string `json:"endpoint"`
	Model      string `json:"model"`
	Data       string `json:"data"`
}

func (s Scope) valid() bool {
	for _, v := range []string{s.ProjectID, s.Recipient, s.Endpoint, s.Model} {
		if !utf8.ValidString(v) || len(v) > 2048 || strings.ContainsAny(v, "\x00\r\n") {
			return false
		}
	}
	u, err := url.Parse(s.Endpoint)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.TrimSpace(s.Recipient) == "" || strings.TrimSpace(s.Model) == "" {
		return false
	}
	if s.Purpose == "test" {
		return s.ProjectID == "" && s.SourceHash == "" && s.Data == Sample
	}
	_, err = hex.DecodeString(s.SourceHash)
	return s.Purpose == "analysis" && strings.TrimSpace(s.ProjectID) != "" && len(s.SourceHash) == 64 && err == nil && (s.Data == Audio || s.Data == Planning)
}

// One current grant per project and data category. No stored paths, prompts,
// credentials, or URLs: compare against a fresh digest of the entire scope.
func (s Scope) name() string {
	return fmt.Sprintf("consent-%x.v1", sha256.Sum256([]byte(s.ProjectID+"\x00"+s.Data)))
}
func (s Scope) digest() string {
	data, _ := json.Marshal(s)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

type Notice struct {
	Scope   Scope     `json:"scope"`
	Token   string    `json:"token"`
	Expires time.Time `json:"expires"`
}

type Gate struct {
	mu      sync.Mutex
	root    *os.Root
	pending Notice
	blocked map[string]bool
}

// Open once per application, on an existing host-owned local config directory.
func Open(dir string) (*Gate, error) {
	if !filepath.IsAbs(dir) || len(filepath.VolumeName(dir)) > 2 {
		return nil, ErrStorage
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, ErrStorage
	}
	return &Gate{root: root, blocked: make(map[string]bool)}, nil
}
func (g *Gate) Close() error { return g.root.Close() }

// Present and Accept are separate so that consent cannot be submitted against
// a changed scope. Only the latest notice may be used, exactly once.
func (g *Gate) Present(s Scope) (Notice, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.pending = Notice{}
	if !s.valid() {
		return Notice{}, ErrDenied
	}
	g.pending = Notice{s, rand.Text(), time.Now().Add(10 * time.Minute)}
	return g.pending, nil
}

func (g *Gate) Dismiss(token string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if token == g.pending.Token {
		g.pending = Notice{}
	}
}

func (g *Gate) Accept(token string, live Scope) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	n := g.pending
	if token == "" || token != n.Token {
		return ErrDenied
	}
	g.pending = Notice{}
	if live != n.Scope || !time.Now().Before(n.Expires) {
		return ErrDenied
	}
	name := live.name()
	g.blocked[name] = true
	// Replace only after a complete, synced write. A new random generation
	// prevents work queued before revocation from reusing a later grant.
	tmp := ".consent-" + rand.Text()
	f, err := g.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return ErrStorage
	}
	defer g.root.Remove(tmp)
	var generation [16]byte
	rand.Read(generation[:])
	_, err = f.WriteString(live.digest() + "\n" + hex.EncodeToString(generation[:]))
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil || g.root.Rename(tmp, name) != nil {
		return ErrStorage
	}
	delete(g.blocked, name)
	return nil
}

func (g *Gate) Revoke(s Scope) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !s.valid() {
		return ErrDenied
	}
	name := s.name()
	if g.pending.Scope.name() == name {
		g.pending = Notice{}
	}
	g.blocked[name] = true
	if err := g.root.Remove(name); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return ErrStorage
	}
	delete(g.blocked, name)
	return nil
}

// Permit is opaque and short-lived in Go memory. A grant is not a dispatch
// instruction; the user must still initiate the analysis separately.
type Permit struct{ record string }

func (g *Gate) Check(s Scope) (Permit, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	name := s.name()
	if !s.valid() || g.blocked[name] {
		return Permit{}, ErrDenied
	}
	st, err := g.root.Lstat(name)
	if err != nil || !st.Mode().IsRegular() || st.Size() > 128 {
		return Permit{}, ErrDenied
	}
	f, err := g.root.Open(name)
	if err != nil {
		return Permit{}, ErrDenied
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 129))
	digest, generation, ok := strings.Cut(string(data), "\n")
	_, decodeErr := hex.DecodeString(generation)
	if err != nil || !ok || digest != s.digest() || len(generation) != 32 || decodeErr != nil {
		return Permit{}, ErrDenied
	}
	return Permit{string(data)}, nil
}

func (g *Gate) Recheck(p Permit, live Scope) error {
	current, err := g.Check(live)
	if err != nil || p != current {
		return ErrDenied
	}
	return nil
}
