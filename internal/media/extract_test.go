package media

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"cutpilot/internal/domain"
)

func TestExtractAudio(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Fatal(err)
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	run := func(args ...string) []byte {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, ffmpeg, append([]string{"-v", "error", "-nostdin", "-n"}, args...)...)
		cmd.Dir = dir
		var stderr bytes.Buffer
		cmd.Stderr = &stderr
		out, err := cmd.Output()
		if err != nil {
			t.Fatalf("ffmpeg: %s %v", &stderr, err)
		}
		return out
	}
	// A non-AAC audio stream precedes the selected stereo AAC stream. Mapping
	// the first audio track instead of Probe's index would extract 220 Hz.
	source := filepath.Join(dir, "提取 输入 & (1).mp4")
	run("-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000",
		"-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000", "-t", "30", "-map", "0:v", "-map", "1:a", "-map", "2:a",
		"-c:v", "libx264", "-preset", "ultrafast", "-c:a:0", "alac", "-c:a:1", "aac", "-ac:a:1", "2", "-metadata", "title=PRIVATE_SOURCE_TITLE", source)
	info, err := Probe(t.Context(), ffprobe, source)
	if err != nil || info.AudioStream != 2 {
		t.Fatalf("fixture source=%+v err=%v", info, err)
	}
	project := domain.Project{SourcePath: source, SourceHash: info.SHA256, DurationMS: info.DurationMS, Width: info.Width, Height: info.Height}
	t.Run("selected_track", func(t *testing.T) {
		work := filepath.Join(t.TempDir(), "私有 目录 & (1)")
		if err := os.Mkdir(work, 0700); err != nil {
			t.Fatal(err)
		}
		artifact, err := ExtractAudio(t.Context(), ffmpeg, ffprobe, work, project)
		if err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(artifact.Path)
		if err != nil || filepath.Dir(artifact.Path) != work || artifact.Size != int64(len(data)) || artifact.Size > maxAudioBytes || artifact.DurationMS != 30000 || !bytes.HasPrefix(data, []byte("fLaC")) || bytes.Contains(data, []byte("PRIVATE_SOURCE_TITLE")) {
			t.Fatalf("artifact=%+v err=%v", artifact, err)
		}
		if fileHash(t, artifact.Path) != artifact.SHA256 || fileHash(t, source) != project.SourceHash {
			t.Fatal("hash mismatch or changed source")
		}
		pcm := run("-ss", "1", "-i", artifact.Path, "-t", "1", "-f", "s16le", "pipe:1")
		if len(pcm) != 16000*2 {
			t.Fatalf("expected 16000 mono samples, got %d bytes", len(pcm))
		}
		crossings := 0
		for i := 2; i < len(pcm); i += 2 {
			if int16(binary.LittleEndian.Uint16(pcm[i-2:])) <= 0 && int16(binary.LittleEndian.Uint16(pcm[i:])) > 0 {
				crossings++
			}
		}
		if crossings < 878 || crossings > 882 {
			t.Fatalf("wrong audio stream: %d Hz", crossings)
		}
		t.Logf("AAC stream=%d -> FLAC 16000 Hz mono, measured=%d Hz, duration_ms=%d size=%d sha256=%s source_unchanged=%s", info.AudioStream, crossings, artifact.DurationMS, artifact.Size, artifact.SHA256, project.SourceHash)
		if _, err := ExtractAudio(t.Context(), ffmpeg, ffprobe, work, project); !errors.Is(err, ErrAudioDir) || fileHash(t, artifact.Path) != artifact.SHA256 {
			t.Fatalf("expected unchanged artifact and rejection, got %v", err)
		}
	})
	t.Run("changed_source", func(t *testing.T) {
		work := t.TempDir()
		other := filepath.Join(dir, "新视频.mp4")
		run("-i", source, "-map", "0:v", "-map", "0:a:1", "-c", "copy", other)
		changed := project
		changed.SourcePath = other
		if _, err := ExtractAudio(t.Context(), ffmpeg, ffprobe, work, changed); !errors.Is(err, ErrSourceChanged) {
			t.Fatalf("unexpected error: %v", err)
		}
		assertEmptyAudioDir(t, work)
	})
	t.Run("failed_start", func(t *testing.T) {
		work := t.TempDir()
		if _, err := ExtractAudio(t.Context(), filepath.Join(dir, "missing.exe"), ffprobe, work, project); !errors.Is(err, ErrExtractAudio) {
			t.Fatalf("unexpected error: %v", err)
		}
		assertEmptyAudioDir(t, work)
	})
	t.Run("cancel_after_creation", func(t *testing.T) {
		work := t.TempDir()
		ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
		defer cancel()
		done := make(chan error, 1)
		go func() {
			_, err := ExtractAudio(ctx, ffmpeg, ffprobe, work, project)
			done <- err
		}()
		ticker := time.NewTicker(time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case err := <-done:
				if !errors.Is(err, context.Canceled) {
					t.Fatalf("expected cancellation, got %v", err)
				}
				assertEmptyAudioDir(t, work)
				return
			case <-ticker.C:
				if _, err := os.Stat(filepath.Join(work, "speech.flac")); err == nil {
					cancel()
				}
			}
		}
	})
}

func TestExtractAudioLimits(t *testing.T) {
	dir := t.TempDir()
	if _, err := ExtractAudio(t.Context(), "ffmpeg", "ffprobe", dir, domain.Project{}); !errors.Is(err, ErrPath) {
		t.Fatalf("relative executable path accepted: %v", err)
	}
	file, err := os.CreateTemp(dir, "large-*.flac")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if err := file.Truncate(maxAudioBytes + 1); err != nil {
		t.Fatal(err)
	}
	if _, err := verifyFLAC(t.Context(), "", file, 30000); !errors.Is(err, ErrAudioTooLarge) {
		t.Fatalf("expected size limit, got %v", err)
	}
}

func assertEmptyAudioDir(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 0 {
		t.Fatalf("unexpected temporary files=%v err=%v", entries, err)
	}
}
