package core

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"testing"
	"time"
	"unicode/utf8"
)

// This probe checks framing only, before any JSON Schema validation.
func TestJSONLFraming(t *testing.T) {
	const maxBytes = 1 << 20
	prefix := `{"v":1,"kind":"request","id":"go-1","method":"worker.hello","params":{"text":"中文`
	const suffix = `"}}`
	boundary := prefix + string(bytes.Repeat([]byte{'a'}, maxBytes-len(prefix)-len(suffix))) + suffix
	for _, tc := range []struct {
		name, input string
		want        bool
	}{
		{"limitLF", boundary + "\n", true},
		{"limitCRLF", boundary + "\r\n", true},
		{"oversized", boundary + " \n", false},
		{"truncated", boundary, false},
		{"malformed", "{\n", false},
		{"badUTF8", "{\"data\":\"\xff\"}\n", false},
		{"twoObjects", "{}{}\n", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := bufio.NewReaderSize(bytes.NewBufferString(tc.input), maxBytes+2)
			line, err := r.ReadSlice('\n')
			body := bytes.TrimSuffix(bytes.TrimSuffix(line, []byte("\n")), []byte("\r"))
			valid := err == nil && len(body) <= maxBytes && utf8.Valid(body) && json.Valid(body)
			if valid != tc.want {
				t.Fatalf("bytes=%d valid=%t read error=%v", len(body), valid, err)
			}
		})
	}
}

// Only the test binary's own child is started and cancelled. This does not
// exercise Windows Job Objects or establish that grandchildren are cleaned up.
func TestCommandContextDirectChild(t *testing.T) {
	if os.Getenv("GO_CORE_PROBE_CHILD") == "1" {
		fmt.Println("ready")
		time.Sleep(15 * time.Second)
		return
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "-test.run=^TestCommandContextDirectChild$")
	cmd.Env = append(os.Environ(), "GO_CORE_PROBE_CHILD=1")
	cmd.WaitDelay = time.Second
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	line, readErr := bufio.NewReader(stdout).ReadString('\n')
	cancel()
	waitErr := cmd.Wait()
	if readErr != nil || line != "ready\n" || ctx.Err() != context.Canceled || waitErr == nil || cmd.ProcessState == nil || cmd.ProcessState.Success() {
		t.Fatalf("ready=%q read=%v ctx=%v wait=%v state=%v", line, readErr, ctx.Err(), waitErr, cmd.ProcessState)
	}
}
