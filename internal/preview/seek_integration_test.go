//go:build integration

package preview

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"cutpilot/internal/domain"
	"cutpilot/internal/media"
)

func TestSeekRealMP4(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Fatal(err)
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "本地源视频.mp4")
	cmd := exec.CommandContext(t.Context(), ffmpeg, "-nostdin", "-v", "error", "-n", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=30", "-f", "lavfi", "-i", "sine=frequency=880", "-t", "30", "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart", path)
	cmd.Dir, cmd.Env = dir, []string{}
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	info, err := media.Probe(t.Context(), ffprobe, path)
	if err != nil {
		t.Fatal(err)
	}
	h := New()
	defer h.Revoke()
	u, err := h.Register(t.Context(), domain.Project{ID: "prj_seek", SourcePath: path, SourceHash: info.SHA256})
	if err != nil {
		t.Fatal(err)
	}
	// Seek forward first, then read the prefix. Reassemble only response bytes.
	split := blockSize + 17
	end := request(h, "GET", origin+u, "Range", fmt.Sprintf("bytes=%d-", split))
	start := request(h, "GET", origin+u, "Range", fmt.Sprintf("bytes=0-%d", split-1))
	if end.Code != 206 || start.Code != 206 || start.Body.Len() != split {
		t.Fatal("seek failure", start.Code, end.Code)
	}
	data := append(start.Body.Bytes(), end.Body.Bytes()...)
	if fmt.Sprintf("%x", sha256.Sum256(data)) != info.SHA256 {
		t.Fatal("MP4 mismatch")
	}
	decode := exec.CommandContext(t.Context(), ffmpeg, "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "pipe", "-f", "mov", "-i", "pipe:0", "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-")
	decode.Dir, decode.Env, decode.Stdin = dir, []string{}, bytes.NewReader(data)
	if err := decode.Run(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
	t.Logf("206 + 206: %d bytes, %d frames, %dms, decoded H.264/AAC, sha256=%s", len(data), info.VideoFrames, info.DurationMS, info.SHA256)
}
