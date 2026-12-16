package kanvis

import (
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

type emptyFS struct{}

func (emptyFS) Open(string) (fs.File, error) { return nil, os.ErrNotExist }

func TestNewServerRejectsArbitraryDirectory(t *testing.T) {
	dir := t.TempDir()
	if _, err := NewServer(emptyFS{}, dir); err == nil {
		t.Fatal("expected marker validation")
	}
}

func TestNewServerRequiresReadableProjectDocument(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "visualhyper.artifact.json"), []byte(`{"artifactId":"fixture"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := NewServer(emptyFS{}, dir); err == nil {
		t.Fatal("artifact-only project must not be presented as an empty editable project")
	}
}

func TestNewServerAcceptsExistingProjectDocument(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "visualhyper.project.json"), []byte(`{"projectId":"p1","revision":0,"scenes":[],"metadata":{"title":"Project"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	server, err := NewServer(emptyFS{}, dir)
	if err != nil {
		t.Fatal(err)
	}
	if server.projectDir != dir {
		t.Fatalf("project dir = %q", server.projectDir)
	}
}
