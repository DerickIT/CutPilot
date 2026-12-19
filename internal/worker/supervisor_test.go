package worker

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Re-exec this test binary in place of Node. The only argument is the absolute
// fixture path, so this also exercises Start's real command and working dir.
func TestMain(m *testing.M) {
	if len(os.Args) == 2 && filepath.Ext(os.Args[1]) == ".fixture" {
		os.Exit(serveFixture(os.Args[1]))
	}
	os.Exit(m.Run())
}

func serveFixture(path string) int {
	cwd, err := os.Getwd()
	if err != nil || cwd != filepath.Dir(path) || os.Getenv("NODE_OPTIONS") != "" {
		return 10
	}
	mode := strings.TrimSuffix(filepath.Base(path), ".fixture")
	if strings.HasPrefix(mode, "typed-") {
		return typedFixture(mode)
	}
	fmt.Fprintln(os.Stderr, strings.Repeat("not JSONL", 1<<14))
	in := bufio.NewScanner(os.Stdin)
	out := json.NewEncoder(os.Stdout)
	var req struct {
		V                int
		Kind, ID, Method string
		Params           map[string]int
	}
	var first string
	for in.Scan() {
		req.Params = nil
		if json.Unmarshal(in.Bytes(), &req) != nil || req.V != 1 || req.Kind != "request" || req.ID == "" || req.ID == first {
			return 11
		}
		r := map[string]any{"v": 1, "kind": "response", "id": req.ID, "ok": true}
		if first == "" {
			if req.Method != "worker.hello" || len(req.Params) != 1 || req.Params["version"] != 1 {
				return 12
			}
			first = req.ID
			switch mode {
			case "hang":
				time.Sleep(time.Minute)
				return 13
			case "version":
				r["v"] = 2
			case "wrong-node":
				fmt.Printf(`{"v":1,"kind":"response","id":%q,"ok":true,"result":{"version":1,"capabilities":[],"runtime_paths":{"node":"other"}}}`+"\n", req.ID)
				continue
			case "reverse":
				fmt.Println(`{"v":1,"kind":"request","id":"node-1","method":"plan.submit","params":{"approved":true}}`)
				var denial struct {
					V        int
					Kind, ID string
					OK       *bool
					Error    struct {
						Code      string
						Retryable *bool
					}
				}
				if !in.Scan() || json.Unmarshal(in.Bytes(), &denial) != nil || denial.V != 1 || denial.Kind != "response" || denial.ID != "node-1" || denial.OK == nil || *denial.OK || denial.Error.Code != "E_AUTH" || denial.Error.Retryable == nil || *denial.Error.Retryable {
					return 14
				}
			}
			r["result"] = map[string]any{"version": 1, "capabilities": []string{}, "runtime_paths": map[string]string{"node": os.Args[0]}}
			if out.Encode(r) != nil {
				return 15
			}
			continue
		}
		if req.Method == "worker.shutdown" {
			if len(req.Params) != 1 || req.Params["grace_ms"] != 1000 {
				return 16
			}
			r["result"] = map[string]bool{"accepted": true}
			if out.Encode(r) != nil {
				return 17
			}
			if mode == "hang-after-ack" {
				time.Sleep(time.Minute)
			}
			if mode == "crash-after-ack" {
				return 18
			}
			if mode == "partial-after-ack" {
				fmt.Print("{")
			}
			return 0
		}
		switch req.Method {
		case "ignore":
			continue
		case "crash":
			return 19
		case "bad":
			fmt.Println("invalid stdout with sensitive data")
		case "truncated":
			fmt.Print("{")
			return 20
		case "oversize":
			fmt.Print(strings.Repeat("中", MaxLineBytes/3+1))
		case "utf8":
			fmt.Println("\xff")
		case "reject":
			r["ok"] = false
			r["error"] = map[string]any{"code": "E_AUTH", "message": "sensitive data", "retryable": false}
			if out.Encode(r) != nil {
				return 21
			}
		default:
			return 22
		}
	}
	return 0
}

func fixture(t *testing.T, mode string) Config {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "中文 目录")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, mode+".fixture")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return Config{NodePath: exe, EntryPath: path, WorkDir: dir}
}

func launch(t *testing.T, mode string) *Supervisor {
	t.Helper()
	s, err := Start(t.Context(), fixture(t, mode))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close(); checkPending(t, s, 0) })
	return s
}

func checkPending(t *testing.T, s *Supervisor, want int) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.pending) != want {
		t.Fatalf("pending=%d, want %d", len(s.pending), want)
	}
}

func TestAbsolutePaths(t *testing.T) {
	cfg := fixture(t, "ok")
	for _, bad := range []Config{
		{NodePath: "node", EntryPath: cfg.EntryPath, WorkDir: cfg.WorkDir},
		{NodePath: cfg.NodePath, EntryPath: "main.mjs", WorkDir: cfg.WorkDir},
		{NodePath: cfg.NodePath, EntryPath: cfg.EntryPath, WorkDir: "."},
		{NodePath: cfg.NodePath, EntryPath: cfg.WorkDir, WorkDir: cfg.WorkDir},
		{NodePath: cfg.NodePath, EntryPath: cfg.EntryPath, WorkDir: cfg.NodePath},
	} {
		if s, err := Start(t.Context(), bad); err == nil {
			_ = s.Close()
			t.Fatal("accepted invalid paths")
		}
	}
}

func TestReverseDeniedAndStderrIsolated(t *testing.T) {
	t.Setenv("NODE_OPTIONS", "must-not-be-inherited")
	s := launch(t, "reverse")
	if h := s.Hello(); h.Version != 1 || h.Capabilities == nil || len(h.Capabilities) != 0 {
		t.Fatalf("hello: %+v", h)
	}
	if err := s.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
	select {
	case <-s.Done():
	default:
		t.Fatal("shutdown returned before process exit")
	}
}

func TestStartupFailure(t *testing.T) {
	for _, mode := range []string{"version", "wrong-node", "hang"} {
		t.Run(mode, func(t *testing.T) {
			ctx := t.Context()
			want := ErrProtocol
			if mode == "hang" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithTimeout(ctx, 300*time.Millisecond)
				defer cancel()
				want = context.DeadlineExceeded
			}
			s, err := Start(ctx, fixture(t, mode))
			if s != nil {
				_ = s.Close()
				t.Fatal("unexpected start success")
			}
			if !errors.Is(err, want) {
				t.Fatalf("got %v, want %v", err, want)
			}
		})
	}
}

func TestPendingTimeoutAndRejection(t *testing.T) {
	s := launch(t, "ok")
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	if err := s.call(ctx, "ignore", map[string]int{}, nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal(err)
	}
	checkPending(t, s, 0)
	if err := s.call(t.Context(), "reject", map[string]int{}, nil); err != ErrRejected {
		t.Fatalf("untrusted error was not sanitized: %v", err)
	}
	checkPending(t, s, 0)
	if err := s.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func TestPendingCleanup(t *testing.T) {
	for _, mode := range []string{"close", "crash", "bad", "truncated", "oversize", "utf8"} {
		t.Run(mode, func(t *testing.T) {
			s := launch(t, "ok")
			ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
			defer cancel()
			first := make(chan error, 1)
			go func() { first <- s.call(ctx, "ignore", map[string]int{}, nil) }()
			for {
				s.mu.Lock()
				n := len(s.pending)
				s.mu.Unlock()
				if n == 1 {
					break
				}
				if ctx.Err() != nil {
					t.Fatal("request did not become pending")
				}
				time.Sleep(time.Millisecond)
			}
			want := ErrProtocol
			if mode == "close" {
				want = ErrClosed
				_ = s.Close()
			} else {
				if mode == "crash" {
					want = ErrExited
				}
				if err := s.call(ctx, mode, map[string]int{}, nil); !errors.Is(err, want) {
					t.Fatalf("got %v, want %v", err, want)
				}
			}
			if err := <-first; !errors.Is(err, want) {
				t.Fatalf("pending call got %v, want %v", err, want)
			}
			select {
			case <-s.Done():
			case <-ctx.Done():
				t.Fatal("child not reaped")
			}
			checkPending(t, s, 0)
		})
	}
}

func TestShutdownRequiresExit(t *testing.T) {
	for _, mode := range []string{"hang-after-ack", "crash-after-ack", "partial-after-ack"} {
		t.Run(mode, func(t *testing.T) {
			s := launch(t, mode)
			ctx := t.Context()
			want := ErrExited
			if mode == "hang-after-ack" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithTimeout(ctx, 300*time.Millisecond)
				defer cancel()
				want = context.DeadlineExceeded
			}
			if mode == "partial-after-ack" {
				want = ErrProtocol
			}
			if err := s.Shutdown(ctx); !errors.Is(err, want) {
				t.Fatalf("got %v, want %v", err, want)
			}
		})
	}
}
