package worker

import (
	"bytes"
	"encoding/json"
	"unicode/utf8"
)

// MaxLineBytes counts encoded JSON bytes, excluding the LF or CRLF delimiter.
const MaxLineBytes = 1 << 20

// frameWriter receives arbitrarily split pipe reads, not individual messages.
// Never return a raw decoder error: it may quote private worker output.
type frameWriter struct {
	worker  *Supervisor
	partial []byte
}

func (w *frameWriter) Write(p []byte) (int, error) {
	n := len(p)
	for len(p) > 0 {
		part, rest, complete := bytes.Cut(p, []byte{'\n'})
		if len(w.partial)+len(part) > MaxLineBytes+1 {
			return w.invalid()
		}
		w.partial = append(w.partial, part...)
		line := bytes.TrimSuffix(w.partial, []byte{'\r'})
		if len(line) > MaxLineBytes {
			return w.invalid()
		}
		if !complete {
			break
		}
		if !utf8.Valid(line) || !w.worker.receive(line) {
			return w.invalid()
		}
		w.partial = w.partial[:0]
		p = rest
	}
	return n, nil
}

func (w *frameWriter) invalid() (int, error) {
	w.worker.stop(ErrProtocol)
	return 0, ErrProtocol
}

// Unlike decoding into a struct, exact keys reject case aliases. Duplicate
// envelope keys are ambiguous across languages and also fail the channel.
func object(raw []byte) (map[string]json.RawMessage, bool) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return nil, false
	}
	fields := make(map[string]json.RawMessage)
	for dec.More() {
		key, err := dec.Token()
		name, ok := key.(string)
		if err != nil || !ok || fields[name] != nil || len(fields) >= 5 {
			return nil, false
		}
		var value json.RawMessage
		if dec.Decode(&value) != nil {
			return nil, false
		}
		fields[name] = value
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim('}') || len(bytes.TrimSpace(raw[dec.InputOffset():])) > 0 {
		return nil, false
	}
	return fields, true
}

func decodeHello(raw []byte, h *HelloResult) bool {
	f, ok := object(raw)
	if !ok || len(f) != 3 || string(f["version"]) != "1" || json.Unmarshal(f["capabilities"], &h.Capabilities) != nil || h.Capabilities == nil {
		return false
	}
	for _, name := range h.Capabilities {
		if name == "" {
			return false
		}
	}
	paths, ok := object(f["runtime_paths"])
	if !ok || json.Unmarshal(paths["node"], &h.RuntimePaths.Node) != nil || h.RuntimePaths.Node == "" {
		return false
	}
	h.Version = 1
	return true
}

func (s *Supervisor) receive(line []byte) bool {
	f, ok := object(line)
	var id, kind string
	if !ok || len(f) != 5 || string(f["v"]) != "1" || json.Unmarshal(f["kind"], &kind) != nil || json.Unmarshal(f["id"], &id) != nil || id == "" {
		return false
	}
	switch kind {
	case "request":
		var method string
		if json.Unmarshal(f["method"], &method) != nil || method == "" || len(f["params"]) == 0 || f["params"][0] != '{' {
			return false
		}
		// Until a run-bound ACL exists, no reverse request can invoke Go.
		denied, _ := json.Marshal(map[string]any{"v": 1, "kind": "response", "id": id, "ok": false, "error": map[string]any{"code": "E_AUTH", "message": "Worker tools unavailable", "retryable": false}})
		if len(denied) > MaxLineBytes {
			return false
		}
		select {
		case s.outbound <- denied:
			return true
		default:
			return false // peer not draining: do not deadlock the reader
		}
	case "response":
		r := reply{result: f["result"]}
		switch string(f["ok"]) {
		case "true":
			if r.result == nil {
				return false
			}
		case "false":
			var detail struct {
				Code      *string `json:"code"`
				Message   *string `json:"message"`
				Retryable *bool   `json:"retryable"`
			}
			if json.Unmarshal(f["error"], &detail) != nil || detail.Code == nil || detail.Message == nil || detail.Retryable == nil {
				return false
			}
			r.err = ErrRejected // never propagate untrusted diagnostic text
		default:
			return false
		}
		s.mu.Lock()
		if ch := s.pending[id]; ch != nil {
			delete(s.pending, id)
			ch <- r
		}
		s.mu.Unlock()
		return true // stale/duplicate responses cannot satisfy another request
	default:
		return false // no event capability negotiated by this transport yet
	}
}
