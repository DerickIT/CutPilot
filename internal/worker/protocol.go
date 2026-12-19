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
		if err != nil || !ok || fields[name] != nil || len(fields) >= 16 {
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
	if !ok || len(f) != 5 || string(f["v"]) != "1" || json.Unmarshal(f["kind"], &kind) != nil {
		return false
	}
	if kind == "event" {
		return s.receiveEvent(f)
	}
	if json.Unmarshal(f["id"], &id) != nil || !validID(id) {
		return false
	}
	switch kind {
	case "request":
		var method string
		if json.Unmarshal(f["method"], &method) != nil || method == "" || len(f["params"]) == 0 || f["params"][0] != '{' {
			return false
		}
		return s.receiveTool(id, method, f["params"])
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
			// The next frame may already be a tool request, before the goroutine
			// waiting for StartPlanning wakes. Apply the ACK on the reader.
			if job := s.job; job != nil && job.kind == "planning" && id == job.attempt && r.err == nil {
				ack, ok := object(r.result)
				job.accepted = ok && len(ack) == 1 && string(ack["accepted"]) == "true"
				if !job.accepted {
					r.err = ErrProtocol
				}
			}
			delete(s.pending, id)
			ch <- r
		}
		s.mu.Unlock()
		return true // stale/duplicate responses cannot satisfy another request
	default:
		return false // no event capability negotiated by this transport yet
	}
}
