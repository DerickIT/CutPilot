package app

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"cutpilot/internal/media"
	"cutpilot/internal/project"
)

func TestNativeSelectionIsSingleUse(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	path := filepath.Join(dir, "private", "中文 1.mp4")
	l, err := project.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	s := NewProjectService(l, "", func() (string, error) { return path, nil })
	info := media.Info{SHA256: strings.Repeat("a", 64), Width: 1920, Height: 1080, DurationMS: 30000, Warnings: []string{"HDR"}}
	s.probe = func(_ context.Context, source string) (media.Info, error) {
		if source != path {
			t.Error(source)
		}
		return info, nil
	}
	var saves atomic.Int32
	s.save = func(_ context.Context, source, name string, got media.Info) (project.Summary, error) {
		if source != path || name != "项目" || got.SHA256 != info.SHA256 {
			t.Error("wrong project")
		}
		saves.Add(1)
		return project.Summary{}, nil
	}
	selected, err := s.PickVideo(ctx)
	if err != nil || selected == nil || selected.Token == "" || selected.Filename != "中文 1.mp4" || len(selected.Warnings) != 1 {
		t.Fatal(selected, err)
	}
	b, err := json.Marshal(selected)
	if err != nil || strings.Contains(string(b), "private") || strings.Contains(string(b), info.SHA256) {
		t.Fatalf("selection leaked source: %s", b)
	}
	if _, err := s.CreateFromVideo(ctx, path, "项目"); err != errSelection {
		t.Fatal(err)
	}
	if _, err := s.CreateFromVideo(ctx, selected.Token, " "); err != project.ErrName {
		t.Fatal(err)
	}
	results := make(chan error, 12)
	for range cap(results) {
		go func() { _, err := s.CreateFromVideo(ctx, selected.Token, "项目"); results <- err }()
	}
	wins := 0
	for range cap(results) {
		if err := <-results; err == nil {
			wins++
		} else if err != errBusy && err != errSelection {
			t.Fatal(err)
		}
	}
	if wins != 1 || saves.Load() != 1 {
		t.Fatal(wins, saves.Load())
	}
	old, err := s.PickVideo(ctx)
	if err != nil {
		t.Fatal(err)
	}
	current, err := s.PickVideo(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateFromVideo(ctx, old.Token, "项目"); err != errSelection {
		t.Fatal(err)
	}
	info.SHA256 = strings.Repeat("b", 64)
	if _, err := s.CreateFromVideo(ctx, current.Token, "项目"); !errors.Is(err, media.ErrSourceChanged) {
		t.Fatal(err)
	}
	expired, err := s.PickVideo(ctx)
	if err != nil {
		t.Fatal(err)
	}
	s.selection.expires = time.Now()
	if _, err := s.CreateFromVideo(ctx, expired.Token, "项目"); err != errSelection || saves.Load() != 1 {
		t.Fatal(err)
	}
}

func TestUnavailableRuntime(t *testing.T) {
	l, err := project.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := NewProjectService(l, "", func() (string, error) { return "", nil })
	if p, err := s.PickVideo(t.Context()); err != nil || p != nil {
		t.Fatal(p, err)
	}
	if !sqliteRegistered() {
		if _, err := s.List(t.Context()); err != errDatabase {
			t.Fatal(err)
		}
		if _, err := s.save(t.Context(), "", "", media.Info{}); err != errDatabase {
			t.Fatal(err)
		}
	}
	for _, item := range NewSettingsService("ffprobe", "ffmpeg").RuntimeStatus(t.Context()) {
		if item.Available && item.Name != "SQLite" {
			t.Fatal(item)
		}
	}
}
