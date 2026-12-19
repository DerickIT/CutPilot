// Package validation validates untrusted JSON without network or file loading.
package validation

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"sync"
	"unicode/utf8"

	"cutpilot/docs/contracts"
	jsonschema "github.com/santhosh-tekuri/jsonschema/v6"
)

var ErrInvalid = errors.New("E_SCHEMA_INVALID")
var once sync.Once
var schemas map[string]*jsonschema.Schema
var initErr error

type denyLoader struct{}

func (denyLoader) Load(string) (any, error) { return nil, ErrInvalid }

func initialize() {
	schemas = make(map[string]*jsonschema.Schema)
	c := jsonschema.NewCompiler()
	c.DefaultDraft(jsonschema.Draft2020)
	c.UseLoader(denyLoader{})
	entries, err := contracts.Schemas.ReadDir(".")
	if err != nil {
		initErr = ErrInvalid
		return
	}
	ids := make(map[string]string)
	for _, e := range entries {
		data, err := contracts.Schemas.ReadFile(e.Name())
		if err != nil {
			initErr = err
			return
		}
		var id struct {
			ID string `json:"$id"`
		}
		if json.Unmarshal(data, &id) != nil {
			initErr = ErrInvalid
			return
		}
		if id.ID == "" {
			id.ID = "https://cutpilot.local/schemas/" + e.Name()
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
		if err != nil {
			initErr = err
			return
		}
		if err := c.AddResource(id.ID, doc); err != nil {
			initErr = err
			return
		}
		ids[e.Name()] = id.ID
	}
	for name, id := range ids {
		s, err := c.Compile(id)
		if err != nil {
			initErr = err
			return
		}
		schemas[name] = s
	}
}

// Check rejects duplicate object keys before the schema library sees a value.
// Typed domain validation must still follow this raw structural validation.
func Check(name string, data []byte) error {
	if len(data) > 1<<20 || !utf8.Valid(data) {
		return ErrInvalid
	}
	once.Do(initialize)
	if initErr != nil || schemas[name] == nil {
		return ErrInvalid
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if scan(dec, 0) != nil {
		return ErrInvalid
	}
	if _, err := dec.Token(); err != io.EOF {
		return ErrInvalid
	}
	value, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	if err != nil || schemas[name].Validate(value) != nil {
		return ErrInvalid
	}
	return nil
}

func scan(dec *json.Decoder, depth int) error {
	if depth > 64 {
		return ErrInvalid
	}
	tok, err := dec.Token()
	if err != nil {
		return ErrInvalid
	}
	delim, ok := tok.(json.Delim)
	if !ok {
		return nil
	}
	switch delim {
	case '{':
		keys := map[string]bool{}
		for dec.More() {
			key, err := dec.Token()
			if err != nil {
				return ErrInvalid
			}
			s, ok := key.(string)
			if !ok || keys[s] {
				return ErrInvalid
			}
			keys[s] = true
			if scan(dec, depth+1) != nil {
				return ErrInvalid
			}
		}
		end, err := dec.Token()
		if err != nil || end != json.Delim('}') {
			return ErrInvalid
		}
	case '[':
		for dec.More() {
			if scan(dec, depth+1) != nil {
				return ErrInvalid
			}
		}
		end, err := dec.Token()
		if err != nil || end != json.Delim(']') {
			return ErrInvalid
		}
	default:
		return ErrInvalid
	}
	return nil
}
