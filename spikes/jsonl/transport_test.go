package jsonl

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

const limit = 1 << 20 // UTF-8 bytes, excluding the LF delimiter.

type envelope struct {
	V      int             `json:"v"`
	Kind   string          `json:"kind"`
	ID     string          `json:"id,omitempty"`
	Method string          `json:"method,omitempty"`
	Params json.RawMessage `json:"params,omitempty"`
	OK     *bool           `json:"ok,omitempty"`
	Result json.RawMessage `json:"result,omitempty"`
}

// Probe only: a production decoder must validate the complete shared Schema too.
func parse(line []byte) (envelope, error) {
	var m envelope
	if len(line) > limit {
		return m, fmt.Errorf("message too large")
	}
	if !utf8.Valid(line) {
		return m, fmt.Errorf("invalid UTF-8")
	}
	if err := json.Unmarshal(line, &m); err != nil {
		return m, err
	}
	if m.V != 1 {
		return m, fmt.Errorf("unsupported version")
	}
	if m.ID == "" {
		return m, fmt.Errorf("missing id")
	}
	switch m.Kind {
	case "request":
		if m.Method == "" || len(m.Params) == 0 || m.Params[0] != '{' {
			return m, fmt.Errorf("invalid request")
		}
	case "response":
		if m.OK == nil {
			return m, fmt.Errorf("missing ok")
		}
	default:
		return m, fmt.Errorf("unsupported kind in probe")
	}
	return m, nil
}

func TestParserBounds(t *testing.T) {
	valid := `{"v":1,"kind":"request","id":"1","method":"probe.echo","params":{}}`
	for _, text := range []string{valid, valid + strings.Repeat(" ", limit-len(valid))} {
		if _, err := parse([]byte(text)); err != nil {
			t.Fatal(err)
		}
	}
	for _, text := range []string{valid + strings.Repeat(" ", limit-len(valid)+1), `{`, strings.Replace(valid, `"v":1`, `"v":2`, 1), strings.Replace(valid, `"id":"1"`, `"id":""`, 1)} {
		if _, err := parse([]byte(text)); err == nil {
			t.Fatal("accepted invalid message")
		}
	}
	if _, err := parse([]byte(strings.Replace(valid, "probe.echo", "\xff", 1))); err == nil {
		t.Fatal("invalid UTF-8 accepted")
	}
	// Keep the JSON valid so only the encoded byte length can fail the check.
	if _, err := parse([]byte(strings.Replace(valid, "probe.echo", strings.Repeat("中", limit/3+1), 1))); err == nil {
		t.Fatal("oversized UTF-8 accepted")
	}
}

func node(t *testing.T) string {
	t.Helper()
	p, err := exec.LookPath("node")
	if err != nil {
		t.Fatal("Node required for foundation gate: ", err)
	}
	return p
}

func TestBidirectionalJSONLUnicodePath(t *testing.T) {
	script, err := filepath.Abs("worker.mjs")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), "中文 路径")
	if err = os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, node(t), script)
	cmd.Dir = dir
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if cmd.ProcessState == nil {
			_ = cmd.Process.Kill()
			_ = cmd.Wait()
		}
	}()
	send := func(s string) {
		t.Helper()
		if _, e := io.WriteString(in, s+"\n"); e != nil {
			t.Fatal(e)
		}
	}
	scan := bufio.NewScanner(out)
	scan.Buffer(make([]byte, 4096), limit+2)
	read := func() envelope {
		t.Helper()
		if !scan.Scan() {
			t.Fatalf("read: %v", scan.Err())
		}
		m, e := parse(scan.Bytes())
		if e != nil {
			t.Fatal(e)
		}
		return m
	}
	send(`{"v":1,"kind":"request","id":"go-1","method":"probe.start","params":{"text":"中文双向回环"}}`)
	request := read()
	var params struct {
		Text string `json:"text"`
	}
	if request.Kind != "request" || request.ID != "node-1" || request.Method != "probe.echo" ||
		json.Unmarshal(request.Params, &params) != nil || params.Text != "中文双向回环" {
		t.Fatalf("wrong reverse request: %+v params=%s", request, request.Params)
	}
	send(`{"v":1,"kind":"response","id":"node-1","ok":true,"result":` + string(request.Params) + `}`)
	response := read()
	var result struct {
		Echo string `json:"echo"`
		CWD  string `json:"cwd"`
	}
	if err = json.Unmarshal(response.Result, &result); err != nil {
		t.Fatal(err)
	}
	if response.Kind != "response" || !*response.OK || response.ID != "go-1" || result.Echo != "中文双向回环" || filepath.Clean(result.CWD) != filepath.Clean(dir) {
		t.Fatalf("wrong result: %+v", result)
	}
	send(`{"v":1,"kind":"request","id":"go-2","method":"worker.shutdown","params":{}}`)
	ack := read()
	var shutdown struct {
		Accepted bool `json:"accepted"`
	}
	if ack.Kind != "response" || !*ack.OK || ack.ID != "go-2" || json.Unmarshal(ack.Result, &shutdown) != nil || !shutdown.Accepted {
		t.Fatal("shutdown ack missing")
	}
	_ = in.Close()
	if err = cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(stderr.String(), "probe started") {
		t.Fatal("stderr log missing")
	}
	t.Log("Go -> Node -> Go request -> Node response -> Go; UTF-8 path and stderr isolation verified")
}

func TestContextKillsDirectNodeProcess(t *testing.T) {
	script, err := filepath.Abs("worker.mjs")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 400*time.Millisecond)
	defer cancel()
	cmd := exec.CommandContext(ctx, node(t), script)
	cmd.Stdin = strings.NewReader("{\"v\":1,\"kind\":\"request\",\"id\":\"hang\",\"method\":\"probe.hang\",\"params\":{}}\n")
	start := time.Now()
	err = cmd.Run()
	if err == nil || ctx.Err() != context.DeadlineExceeded {
		t.Fatalf("not timed out: %v %v", err, ctx.Err())
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("cancel too slow")
	}
	t.Log("Direct child cancellation verified; this does NOT prove Windows descendant process-tree cancellation")
}
