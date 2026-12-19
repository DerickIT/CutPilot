package media

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// Real, local-only fixtures; no downloaded media, network or project files.
func TestProbeIntegration(t *testing.T) {
	probe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Fatal(err)
	}
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	generate := func(name string, args ...string) string {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
		defer cancel()
		path := filepath.Join(dir, name)
		args = append([]string{"-nostdin", "-v", "error", "-n"}, args...)
		cmd := exec.CommandContext(ctx, ffmpeg, append(args, path)...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("ffmpeg: %v: %s", err, out)
		}
		return path
	}
	source := generate("口播 视频 & (1).mp4", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000", "-t", "30",
		"-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac")
	rotated := generate("竖屏 90.dat", "-display_rotation:v:0", "90", "-i", source, "-c", "copy", "-f", "mp4")
	for _, tc := range []struct {
		name, path              string
		width, height, rotation int
	}{
		{"landscape_readonly", source, 320, 180, 0},
		{"rotated_wrong_extension", rotated, 180, 320, 90},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := os.Chmod(tc.path, 0444); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := os.Chmod(tc.path, 0600); err != nil {
					t.Error(err)
				}
			})
			before := fileHash(t, tc.path)
			info, err := Probe(t.Context(), probe, tc.path)
			if err != nil {
				t.Fatal(err)
			}
			after := fileHash(t, tc.path)
			t.Logf("H.264/AAC %dx%d rotation=%d fps=%g duration_ms=%d sha256_before=%s sha256_after=%s", info.Width, info.Height, info.Rotation, info.FPS, info.DurationMS, before, after)
			if before != after || before != info.SHA256 || info.Width != tc.width || info.Height != tc.height ||
				info.Rotation != tc.rotation || info.DurationMS != 30000 || info.FPS != 30 || info.BitRate <= 0 ||
				info.VideoStream != 0 || info.AudioStream != 1 || len(info.Warnings) != 0 {
				t.Fatalf("wrong metadata or changed file: %+v", info)
			}
		})
	}
	for _, tc := range []struct {
		name string
		want error
		args []string
	}{
		{"silent", ErrNoAudio, []string{"-an", "-c", "copy"}},
		{"renamed_mov", ErrNotMP4, []string{"-c", "copy", "-f", "mov"}},
		{"renamed_mkv", ErrInvalidMedia, []string{"-c", "copy", "-f", "matroska"}},
		{"short", ErrDuration, []string{"-t", "2", "-c", "copy"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := generate(tc.name+".mp4", append([]string{"-i", source}, tc.args...)...)
			if _, err := Probe(t.Context(), probe, path); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}

func fileHash(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("%x", sha256.Sum256(data))
}
