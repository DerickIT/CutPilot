package alignment

import (
	"bytes"
	"encoding/json"
	"io"
	"strconv"
	"unicode/utf8"
)

// encoding/json replaces malformed UTF-8 and unpaired surrogate escapes.
// Reject those before decoding, rather than silently accepting changed text.
func validJSONUnicode(body []byte) bool {
	if !utf8.Valid(body) {
		return false
	}
	for i := 0; i < len(body); i++ {
		if body[i] != '"' {
			continue
		}
		i++
		for i < len(body) && body[i] != '"' {
			if body[i] != '\\' {
				i++
				continue
			}
			i++
			if i >= len(body) {
				return false
			}
			if body[i] != 'u' {
				i++
				continue
			}
			if i+4 >= len(body) {
				return false
			}
			n, err := strconv.ParseUint(string(body[i+1:i+5]), 16, 16)
			if err != nil {
				return false
			}
			i += 5
			if n >= 0xdc00 && n <= 0xdfff {
				return false
			}
			if n >= 0xd800 && n <= 0xdbff {
				if i+5 >= len(body) || body[i] != '\\' || body[i+1] != 'u' {
					return false
				}
				low, err := strconv.ParseUint(string(body[i+2:i+6]), 16, 16)
				if err != nil || low < 0xdc00 || low > 0xdfff {
					return false
				}
				i += 6
			}
		}
		if i >= len(body) {
			return false
		}
	}
	return true
}

// walkJSON detects duplicate keys including escape-equivalent keys and bounds
// recursion before schema decoding. No external response is logged on failure.
func walkJSON(d *json.Decoder, depth int) error {
	if depth > 16 {
		return ErrInvalidResponse
	}
	token, err := d.Token()
	if err != nil {
		return ErrInvalidResponse
	}
	delim, ok := token.(json.Delim)
	if !ok {
		return nil
	}
	switch delim {
	case '{':
		seen := map[string]bool{}
		for d.More() {
			key, err := d.Token()
			if err != nil {
				return ErrInvalidResponse
			}
			name, ok := key.(string)
			if !ok || seen[name] {
				return ErrInvalidResponse
			}
			seen[name] = true
			if err := walkJSON(d, depth+1); err != nil {
				return err
			}
		}
	case '[':
		for d.More() {
			if err := walkJSON(d, depth+1); err != nil {
				return err
			}
		}
	default:
		return ErrInvalidResponse
	}
	close, err := d.Token()
	if err != nil {
		return ErrInvalidResponse
	}
	if delim == '{' && close != json.Delim('}') || delim == '[' && close != json.Delim(']') {
		return ErrInvalidResponse
	}
	return nil
}

func checkJSON(body []byte) error {
	if len(body) > MaxResponseBytes {
		return ErrResponseTooLarge
	}
	if !validJSONUnicode(body) {
		return ErrInvalidResponse
	}
	d := json.NewDecoder(bytes.NewReader(body))
	d.UseNumber()
	if err := walkJSON(d, 0); err != nil {
		return err
	}
	if _, err := d.Token(); err != io.EOF {
		return ErrInvalidResponse
	}
	return nil
}

func object(raw json.RawMessage, fields ...string) (map[string]json.RawMessage, error) {
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil || m == nil || len(m) != len(fields) {
		return nil, ErrInvalidResponse
	}
	for _, f := range fields {
		if v, ok := m[f]; !ok || bytes.Equal(bytes.TrimSpace(v), []byte("null")) {
			return nil, ErrInvalidResponse
		}
	}
	return m, nil
}

func array(raw json.RawMessage, max int) ([]json.RawMessage, error) {
	var items []json.RawMessage
	if json.Unmarshal(raw, &items) != nil || items == nil || len(items) > max {
		return nil, ErrInvalidResponse
	}
	return items, nil
}
