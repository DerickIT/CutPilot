// Package worker owns the Go-to-Node JSONL subprocess boundary.
package worker

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

var (
	ErrClosed   = errors.New("worker closed")
	ErrExited   = errors.New("E_WORKER_EXITED: worker process exited")
	ErrProtocol = errors.New("E_SCHEMA_INVALID: invalid worker protocol")
	ErrRejected = errors.New("worker rejected request")
)

// Config paths must be absolute and supplied by the trusted host, never by
// project contents, the UI or a model. No PATH search or shell is involved.
type Config struct {
	NodePath  string
	EntryPath string
	WorkDir   string
	// ToolHandler receives only allowlisted, current-run planning calls.
	// It must validate business schemas, commit before returning, and honor ctx.
	ToolHandler func(context.Context, string, json.RawMessage) (any, error)
	// OnEvent is serialized off the pipe reader; it must return promptly.
	OnEvent func(Event)
}

type HelloResult struct {
	Version      int      `json:"version"`
	Capabilities []string `json:"capabilities"`
	RuntimePaths struct {
		Node string `json:"node"`
	} `json:"runtime_paths"`
}

type reply struct {
	result json.RawMessage
	err    error
}

// A Supervisor owns exactly one worker. Start a new one after an exit; no
// request (including potentially billable work) is ever replayed on reconnect.
type Supervisor struct {
	cancel    context.CancelFunc
	hello     HelloResult
	outbound  chan []byte
	done      chan struct{}
	mu        sync.Mutex
	pending   map[string]chan reply
	stopped   error
	waitErr   error // published by closing done
	life      context.Context
	job       *activeJob
	tools     func(context.Context, string, json.RawMessage) (any, error)
	onEvent   func(Event)
	toolSlots chan struct{}
	events    chan Event
	seen      map[string]bool
	used      map[string]bool
}

// Start launches the worker and negotiates v1. ctx bounds startup, not the
// worker lifetime. The caller must Shutdown or Close a successful Supervisor.
func Start(ctx context.Context, cfg Config) (*Supervisor, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	for _, item := range []struct {
		path string
		dir  bool
	}{
		{cfg.NodePath, false}, {cfg.EntryPath, false}, {cfg.WorkDir, true},
	} {
		if !filepath.IsAbs(item.path) {
			return nil, errors.New("worker paths must be absolute")
		}
		info, err := os.Stat(item.path)
		if err != nil {
			return nil, err
		}
		if item.dir && !info.IsDir() || !item.dir && !info.Mode().IsRegular() {
			return nil, fmt.Errorf("invalid worker path: %s", item.path)
		}
	}
	life, cancel := context.WithCancel(context.Background())
	s := &Supervisor{cancel: cancel, life: life, outbound: make(chan []byte, 16), done: make(chan struct{}), pending: make(map[string]chan reply), tools: cfg.ToolHandler, onEvent: cfg.OnEvent, toolSlots: make(chan struct{}, 4), events: make(chan Event, 64), seen: make(map[string]bool), used: make(map[string]bool)}
	cmd := exec.CommandContext(life, cfg.NodePath, cfg.EntryPath)
	cmd.Dir = cfg.WorkDir
	// Do not inherit credentials or Node preload/settings from a developer shell.
	cmd.Env = []string{}
	for _, key := range []string{"SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR"} {
		if value, ok := os.LookupEnv(key); ok {
			cmd.Env = append(cmd.Env, key+"="+value)
		}
	}
	// os/exec drains stdout before Wait returns. stderr goes to the null device:
	// untrusted diagnostics are neither RPC messages nor safe application logs.
	stdout := &frameWriter{worker: s}
	cmd.Stdout = stdout
	cmd.WaitDelay = time.Second
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, err
	}
	process, err := prepareProcess(cmd)
	if err != nil {
		cancel()
		_ = stdin.Close()
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		process.close()
		cancel()
		_ = stdin.Close()
		return nil, err
	}
	if err = process.attach(cmd); err != nil {
		process.close()
		cancel()
		_ = cmd.Wait()
		return nil, err
	}
	go s.eventLoop()
	go s.writeLoop(stdin)
	go func() {
		s.waitErr = cmd.Wait()
		process.close()
		if len(stdout.partial) != 0 { // EOF inside a frame
			s.stop(ErrProtocol)
		}
		s.stop(ErrExited)
		close(s.done)
	}()
	ctx, end := context.WithTimeout(ctx, 5*time.Second)
	defer end()
	var raw json.RawMessage
	if err := s.call(ctx, "worker.hello", map[string]int{"version": 1}, &raw); err != nil {
		_ = s.Close()
		return nil, fmt.Errorf("worker hello: %w", err)
	}
	if !decodeHello(raw, &s.hello) || filepath.Clean(s.hello.RuntimePaths.Node) != filepath.Clean(cfg.NodePath) {
		_ = s.Close()
		return nil, fmt.Errorf("worker hello: %w", ErrProtocol)
	}
	return s, nil
}

// Hello returns negotiated metadata, not authorization to start any workflow.
func (s *Supervisor) Hello() HelloResult {
	h := s.hello
	h.Capabilities = slices.Clone(h.Capabilities)
	return h
}

func (s *Supervisor) Done() <-chan struct{} { return s.done }

// Keep transport private: only typed host methods may choose RPC methods.
func (s *Supervisor) call(ctx context.Context, method string, params any, result *json.RawMessage) error {
	return s.callID(ctx, "go-"+rand.Text(), method, params, result)
}
func (s *Supervisor) callID(ctx context.Context, id, method string, params any, result *json.RawMessage) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !validID(id) {
		return ErrProtocol
	}
	line, err := json.Marshal(map[string]any{"v": 1, "kind": "request", "id": id, "method": method, "params": params})
	if err != nil || len(line) > MaxLineBytes {
		return ErrProtocol
	}
	ch := make(chan reply, 1)
	s.mu.Lock()
	if s.stopped != nil {
		err = s.stopped
	} else if s.used[id] || len(s.used) >= 4096 {
		err = ErrProtocol
	} else {
		s.used[id] = true
		s.pending[id] = ch
	}
	s.mu.Unlock()
	if err != nil {
		return err
	}
	defer func() { s.mu.Lock(); delete(s.pending, id); s.mu.Unlock() }()
	select {
	case s.outbound <- line:
	case <-ctx.Done():
		return ctx.Err()
	case r := <-ch:
		return r.err
	}
	select {
	case r := <-ch:
		if r.err != nil {
			return r.err
		}
		if result != nil {
			*result = r.result
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// One writer prevents interleaving. A full OS pipe cannot block the calling
// goroutine from observing a deadline and terminating the worker.
func (s *Supervisor) writeLoop(stdin io.Writer) {
	for {
		select {
		case line := <-s.outbound:
			if _, err := stdin.Write(append(line, '\n')); err != nil {
				s.stop(ErrExited)
				return
			}
		case <-s.done:
			return
		}
	}
}

func (s *Supervisor) stop(cause error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped != nil {
		return
	}
	s.stopped = cause
	for id, ch := range s.pending {
		ch <- reply{err: cause}
		delete(s.pending, id)
	}
	s.cancel()
}

// Shutdown requires both an affirmative reply and a clean exit. Force close on
// rejection, timeout or cancellation, even if the worker already acknowledged.
func (s *Supervisor) Shutdown(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	defer s.Close()
	var raw json.RawMessage
	if err := s.call(ctx, "worker.shutdown", map[string]int{"grace_ms": 1000}, &raw); err != nil {
		return err
	}
	ack, ok := object(raw)
	if !ok || len(ack) != 1 || string(ack["accepted"]) != "true" {
		return ErrProtocol
	}
	select {
	case <-s.done:
		if s.stopped != ErrExited {
			return s.stopped
		}
		if s.waitErr != nil {
			return fmt.Errorf("%w: %w", ErrExited, s.waitErr)
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Close is idempotent. Windows workers are launched suspended, enrolled in a
// kill-on-close Job Object before resuming, and reaped with their descendants.
func (s *Supervisor) Close() error {
	s.stop(ErrClosed)
	<-s.done
	return nil
}
