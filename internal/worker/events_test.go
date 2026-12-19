package worker

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestAgentEventsValidateBeforeEnqueue(t *testing.T) {
	s := &Supervisor{job: &activeJob{kind: "planning", run: "r", attempt: "original", accepted: true, ctx: t.Context()},
		onEvent: func(Event) {}, events: make(chan Event, 1)}
	frame := func(name, data string) []byte {
		return []byte(`{"v":1,"kind":"event","run_id":"r","event":"` + name + `","payload":` + data + `}`)
	}
	for _, tc := range []struct{ name, data string }{
		{"agent.tool.started", `{"tool":"bash","call_id":"call_1"}`},
		{"agent.tool.started", `{"tool":"project.get","call_id":"call_1","args":{"key":"private"}}`},
		{"agent.tool.started", `{"tool":"project.get","tool":"plan.submit","call_id":"call_1"}`},
		{"agent.tool.started", `{"tool":"project.get","call_id":""}`},
		{"agent.tool.finished", `{"tool":"project.get","call_id":"call_1","ok":null}`},
		{"agent.tool.finished", `{"tool":"project.get","call_id":"call_1","OK":true}`},
		{"agent.usage", `{"input_tokens":1,"output_tokens":null,"total_tokens":1}`},
		{"agent.usage", `{"input_tokens":-1,"output_tokens":1,"total_tokens":0}`},
		{"agent.usage", `{"input_tokens":0.1,"output_tokens":1,"total_tokens":1}`},
		{"agent.usage", `{"input_tokens":0,"output_tokens":1,"total_tokens":9007199254740992}`},
		{"agent.usage", `{"input_tokens":1,"output_tokens":1,"total_tokens":2,"cost":null}`},
		{"agent.usage", `{"input_tokens":1,"output_tokens":1,"total_tokens":2,"cost":-1}`},
		{"agent.usage", `{"input_tokens":1,"output_tokens":1,"total_tokens":2,"cost":1e1000}`},
		{"agent.usage", `{"input_tokens":1,"output_tokens":1,"total_tokens":2,"text":"private"}`},
		{"agent.text", `{"text":"private"}`},
	} {
		e := Event{Name: tc.name, Payload: json.RawMessage(tc.data)}
		if data, ok := e.PublicAgentPayload(); ok || data != nil || s.receive(frame(tc.name, tc.data)) || len(s.events) != 0 {
			t.Fatalf("accepted invalid %s: %s", tc.name, tc.data)
		}
	}
	if !s.receive(frame("agent.tool.started", `{"tool":"project.get","call_id":"private-label"}`)) || len(s.events) != 1 {
		t.Fatal("valid tool notification not queued")
	}
	s.job = &activeJob{attempt: "new"}
	e := <-s.events
	data, ok := e.PublicAgentPayload()
	if !ok || string(data) != `{"tool":"project.get"}` || e.AttemptID != "original" {
		t.Fatal("notification leaked call ID or lost original attempt")
	}
	encoded, err := json.Marshal(e)
	if err != nil || strings.Contains(string(encoded), "original") {
		t.Fatal("host attempt leaked to wire")
	}
}
