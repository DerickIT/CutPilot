package media

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestImportSourceHashesAndProbesUnicodePath(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "课程-你好.mp4")
	if err := os.WriteFile(path, []byte("sample-media"), 0o600); err != nil {
		t.Fatal(err)
	}
	var gotPath string
	runner := fakeRunner{run: func(_ context.Context, _ string, args []string) (ProcessResult, error) {
		gotPath = args[len(args)-1]
		return ProcessResult{Stdout: []byte(validProbeJSON)}, nil
	}}
	probe, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: runner})
	if err != nil {
		t.Fatal(err)
	}
	result, err := ImportSource(context.Background(), probe, path)
	if err != nil {
		t.Fatal(err)
	}
	absolute, _ := filepath.Abs(path)
	if gotPath != absolute || result.Asset.SourcePath != absolute || len(result.Asset.Digest) != 64 || result.Asset.DurationUS != 10_000_000 {
		t.Fatalf("imported = %#v, path=%q", result, gotPath)
	}
	if result.Clip.AssetID != result.Asset.ID || result.Clip.Source.End != result.Asset.DurationUS {
		t.Fatalf("clip = %#v", result.Clip)
	}
	if !reflect.DeepEqual(result.Probe.Streams[0].CodecName, "h264") {
		t.Fatalf("probe = %#v", result.Probe)
	}
}

func TestImportSourceRejectsDirectoryAndMissingFile(t *testing.T) {
	probe, err := NewProbeService(ProbeConfig{ExecutablePath: "ffprobe", Runner: fakeRunner{run: func(context.Context, string, []string) (ProcessResult, error) {
		t.Fatal("probe must not run for invalid source")
		return ProcessResult{}, nil
	}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ImportSource(context.Background(), probe, t.TempDir()); err == nil {
		t.Fatal("accepted directory as media")
	}
	if _, err := ImportSource(context.Background(), probe, filepath.Join(t.TempDir(), "missing.mp4")); err == nil {
		t.Fatal("accepted missing media")
	}
}
