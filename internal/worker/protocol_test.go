package worker

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

func TestInvalidHello(t *testing.T) {
	for _, raw := range []string{
		`{"version":1,"capabilities":null,"runtime_paths":{"node":"node"}}`,
		`{"version":1,"capabilities":[null],"runtime_paths":{"node":"node"}}`,
		`{"version":1,"capabilities":[],"runtime_paths":{"Node":"node"}}`,
		`{"version":2,"version":1,"capabilities":[],"runtime_paths":{"node":"node"}}`,
	} {
		if decodeHello([]byte(raw), &HelloResult{}) {
			t.Fatal("invalid hello accepted")
		}
	}
}

func TestFrameBounds(t *testing.T) {
	const valid = `{"v":1,"kind":"response","id":"go-1","ok":true,"result":{"label":"测试"}}`
	full := valid + strings.Repeat(" ", MaxLineBytes-len(valid))
	w := frameWriter{worker: &Supervisor{cancel: func() {}}}
	data := []byte(full + "\r\n" + valid + "\n")
	// Split a multi-byte code point and the CRLF delimiter across pipe reads.
	start := 0
	for _, end := range []int{bytes.Index(data, []byte("测")) + 1, MaxLineBytes + 1, len(data)} {
		if _, err := w.Write(data[start:end]); err != nil {
			t.Fatal(err)
		}
		start = end
	}
	if len(w.partial) != 0 {
		t.Fatal("leftover bytes")
	}
	for _, line := range []string{
		full + " ", strings.Repeat("中", MaxLineBytes/3+1), "\xff", "{", valid + valid,
		`{"v":1,"kind":"response","id":"x","ok":true,"result":{},"extra":1}`,
		`{"v":1,"kind":"response","id":"x","id":"y","ok":true,"result":{}}`,
		`{"v":1,"kind":"response","id":"x","ok":false,"error":{}}`,
		`{"v":1,"kind":"request","id":"x","method":"plan.submit","params":[]}`,
	} {
		w := frameWriter{worker: &Supervisor{cancel: func() {}}}
		if _, err := w.Write([]byte(line + "\n")); !errors.Is(err, ErrProtocol) {
			t.Fatalf("accepted malformed frame (%d bytes)", len(line))
		}
	}
}
