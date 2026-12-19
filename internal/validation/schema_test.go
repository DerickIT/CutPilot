package validation

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestEmbeddedSchemas(t *testing.T) {
	once.Do(initialize)
	if initErr != nil {
		t.Fatal(initErr)
	}
	if len(schemas) != 6 {
		t.Fatal("incomplete schema set", len(schemas))
	}
	var fixture map[string]json.RawMessage
	data, err := os.ReadFile("../../docs/contracts/examples/plan-review.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	for key, name := range map[string]string{"submit": "plan-submit.schema.json", "transcript": "transcript.schema.json", "select": "review-command.schema.json", "confirm": "review-command.schema.json"} {
		if err := Check(name, fixture[key]); err != nil {
			t.Fatalf("%s: %v", key, err)
		}
	}
	for _, bad := range []string{
		`{"run_id":"r","request_id":"x","revision":1,"action":"confirm","extra":true}`,
		`{"run_id":"r","request_id":"x","revision":1,"action":"confirm","revision":2}`,
		`{"run_id":"r","request_id":"x","revision":1,"Action":"confirm"}`,
		`{"run_id":"r","request_id":"x","revision":1,"action":"confirm","instruction":null}`,
		`{"run_id":"r","request_id":"x","revision":null,"action":"confirm"}`,
		`{"run_id":"r","request_id":"x","revision":1,"action":"confirm"} {}`,
		strings.Repeat("[", 66) + strings.Repeat("]", 66), strings.Repeat(" ", 1<<20+1), string([]byte{0xff}),
	} {
		if Check("review-command.schema.json", []byte(bad)) != ErrInvalid {
			t.Fatal("accepted invalid command")
		}
	}
	if Check("not-a-schema", []byte(`{}`)) != ErrInvalid {
		t.Fatal("unknown schema")
	}
}
