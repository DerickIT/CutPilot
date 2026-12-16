package kanvis

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func sampleProject() map[string]any {
	var value map[string]any
	_ = json.Unmarshal([]byte(`{"projectId":"p1","revision":0,"updatedAt":"now","status":"planned","metadata":{"title":"Test","description":""},"settings":{"durationMs":1000},"scenes":[{"id":"s1","name":"Scene","durationMs":1000,"elements":[{"id":"t1","type":"text","text":"old"}]}],"captions":[{"id":"c1","sceneId":"s1","startMs":0,"endMs":500,"text":"old"}],"tracks":[{"id":"tc","kind":"caption","itemIds":["c1"]}],"assets":[],"audio":[],"jobs":[],"history":[],"redoStack":[]}`), &value)
	return value
}

func TestApplyProjectEditAndRejectUnsupportedAtomically(t *testing.T) {
	input := projectEdit{BaseRevision: 0, Operations: []map[string]json.RawMessage{{"type": json.RawMessage(`"caption.update"`), "captionId": json.RawMessage(`"c1"`), "text": json.RawMessage(`"new"`)}}}
	project, err := applyProjectEdit(sampleProject(), input)
	if err != nil {
		t.Fatal(err)
	}
	if project["revision"].(uint64) != 1 {
		t.Fatalf("revision: %v", project["revision"])
	}
	if project["captions"].([]any)[0].(map[string]any)["text"] != "new" {
		t.Fatal("caption was not updated")
	}
	input.Operations = append(input.Operations, map[string]json.RawMessage{"type": json.RawMessage(`"asset.replace"`)})
	if _, err := applyProjectEdit(sampleProject(), input); err == nil {
		t.Fatal("unsupported operation should fail before persistence")
	}
}

func rawOperation(fields string) map[string]json.RawMessage {
	var operation map[string]json.RawMessage
	if err := json.Unmarshal([]byte(fields), &operation); err != nil {
		panic(err)
	}
	return operation
}

func TestCaptionSplitMergeMaintainsTrackOrder(t *testing.T) {
	project, err := applyProjectEdit(sampleProject(), projectEdit{BaseRevision: 0, Operations: []map[string]json.RawMessage{
		rawOperation(`{"type":"caption.split","captionId":"c1","rightCaptionId":"c2","splitMs":250}`),
	}})
	if err != nil {
		t.Fatal(err)
	}
	captions := project["captions"].([]any)
	if len(captions) != 2 || captions[1].(map[string]any)["id"] != "c2" {
		t.Fatalf("unexpected split captions: %#v", captions)
	}
	ids := project["tracks"].([]any)[0].(map[string]any)["itemIds"].([]any)
	if len(ids) != 2 || ids[1] != "c2" {
		t.Fatalf("unexpected split track: %#v", ids)
	}
	merged, err := applyProjectEdit(project, projectEdit{BaseRevision: 1, Operations: []map[string]json.RawMessage{
		rawOperation(`{"type":"caption.merge","captionId":"c1","rightCaptionId":"c2"}`),
	}})
	if err != nil {
		t.Fatal(err)
	}
	if len(merged["captions"].([]any)) != 1 || len(merged["tracks"].([]any)[0].(map[string]any)["itemIds"].([]any)) != 1 {
		t.Fatal("merge did not remove right caption and track reference")
	}
}

func TestInvalidEditDoesNotReturnMutatedProject(t *testing.T) {
	cases := []map[string]json.RawMessage{
		rawOperation(`{"type":"element.updateTransform","elementId":"t1","patch":{"opacity":9}}`),
		rawOperation(`{"type":"scene.setDuration","sceneId":"s1","durationMs":1}`),
		rawOperation(`{"type":"caption.restore","captionId":"other","caption":{"id":"c1"},"index":0}`),
	}
	for _, operation := range cases {
		if _, err := applyProjectEdit(sampleProject(), projectEdit{BaseRevision: 0, Operations: []map[string]json.RawMessage{operation}}); err == nil {
			t.Fatalf("expected rejection: %s", operation["type"])
		}
	}
}

func TestCaptionSplitThenMergeUpdatesTracks(t *testing.T) {
	project, err := applyProjectEdit(sampleProject(), projectEdit{BaseRevision: 0, Operations: []map[string]json.RawMessage{
		rawOperation(`{"type":"caption.split","captionId":"c1","rightCaptionId":"c2","splitMs":250}`),
	}})
	if err != nil {
		t.Fatal(err)
	}
	captions := project["captions"].([]any)
	if len(captions) != 2 || captions[1].(map[string]any)["id"] != "c2" {
		t.Fatalf("split captions: %#v", captions)
	}
	trackIDs := project["tracks"].([]any)[0].(map[string]any)["itemIds"].([]any)
	if len(trackIDs) != 2 || trackIDs[1] != "c2" {
		t.Fatalf("split track: %#v", trackIDs)
	}

	project, err = applyProjectEdit(project, projectEdit{BaseRevision: 1, Operations: []map[string]json.RawMessage{
		rawOperation(`{"type":"caption.merge","captionId":"c1","rightCaptionId":"c2"}`),
	}})
	if err != nil {
		t.Fatal(err)
	}
	if len(project["captions"].([]any)) != 1 {
		t.Fatal("merge did not remove right caption")
	}
	trackIDs = project["tracks"].([]any)[0].(map[string]any)["itemIds"].([]any)
	if len(trackIDs) != 1 || trackIDs[0] != "c1" {
		t.Fatalf("merge track: %#v", trackIDs)
	}
}

func TestGoOperationRejectsValuesOutsideCoreSchema(t *testing.T) {
	invalid := []string{
		`{"type":"element.updateTransform","elementId":"t1","patch":{"opacity":9}}`,
		`{"type":"scene.setDuration","sceneId":"s1","durationMs":249.5}`,
		`{"type":"caption.restore","captionId":"other","caption":{"id":"c1"},"index":0}`,
	}
	for _, encoded := range invalid {
		if _, err := applyProjectEdit(sampleProject(), projectEdit{BaseRevision: 0, Operations: []map[string]json.RawMessage{rawOperation(encoded)}}); err == nil {
			t.Errorf("operation should have been rejected: %s", encoded)
		}
	}
}

func TestAtomicWriteFileReplacesOnlyTarget(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "visualhyper.project.json")
	if err := os.WriteFile(target, []byte("before"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := atomicWriteFile(root, "visualhyper.project.json", []byte("after")); err != nil {
		t.Fatal(err)
	}
	actual, err := os.ReadFile(target)
	if err != nil {
		t.Fatal(err)
	}
	if string(actual) != "after" {
		t.Fatalf("content = %q", actual)
	}
}
