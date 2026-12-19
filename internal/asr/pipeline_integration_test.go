//go:build integration

package asr

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"cutpilot/internal/consent"
	"cutpilot/internal/domain"
	"cutpilot/internal/media"
)

// Only the local MP4, FLAC, multipart and authorization store are real. This
// transport never opens a socket. The reply is not a recognition result.
func TestOfflineAudioPipeline(t *testing.T) {
	ctx := t.Context()
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Fatal(err)
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "不外发 源片.mp4")
	cmd := exec.CommandContext(ctx, ffmpeg, "-nostdin", "-n", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "30", "-c:v", "libx264", "-c:a", "aac", "-metadata", "title=LOCAL_TITLE", path)
	cmd.Dir, cmd.Env = dir, []string{}
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	info, err := media.Probe(ctx, ffprobe, path)
	if err != nil {
		t.Fatal(err)
	}
	p := domain.Project{ID: "prj_offline", Name: "私人项目", SourcePath: path, SourceHash: info.SHA256, Width: info.Width, Height: info.Height, DurationMS: info.DurationMS}
	scope := GroqScope(p)
	g, err := consent.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer g.Close()
	grant := func() consent.Permit {
		t.Helper()
		n, err := g.Present(scope)
		if err != nil || g.Accept(n.Token, scope) != nil {
			t.Fatal("grant")
		}
		permit, err := g.Check(scope)
		if err != nil {
			t.Fatal(err)
		}
		return permit
	}
	live := scope
	calls, keys := 0, 0
	job := GroqJob{FFmpeg: ffmpeg, FFprobe: ffprobe, WorkDir: t.TempDir(), Gate: g,
		Current: func(context.Context) (consent.Scope, error) { return live, nil },
		Key:     func(context.Context) (string, error) { keys++; return fakeKey, nil },
	}
	transport := offlineTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		defer r.Body.Close()
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		for _, private := range []string{dir, filepath.Base(path), p.ID, p.Name, p.SourceHash, "LOCAL_TITLE", fakeKey} {
			if bytes.Contains(body, []byte(private)) {
				t.Fatal("local metadata in multipart")
			}
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		if err := r.ParseMultipartForm(4 << 20); err != nil {
			t.Fatal(err)
		}
		if len(r.MultipartForm.File) != 1 || len(r.MultipartForm.File["file"]) != 1 || len(r.MultipartForm.Value) != 4 || r.FormValue("model") != scope.Model || r.URL.String() != scope.Endpoint {
			t.Fatal("unexpected multipart scope")
		}
		f, header, err := r.FormFile("file")
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		data, err := io.ReadAll(f)
		if err != nil || header.Filename != "audio.flac" || !isExtractedFLAC(data) {
			t.Fatal("unexpected attachment")
		}
		if files, err := os.ReadDir(job.WorkDir); err != nil || len(files) != 0 {
			t.Fatal("scratch audio still present")
		}
		t.Logf("offline multipart: audio.flac, %d bytes, sha256=%x", len(data), sha256.Sum256(data))
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"segments":[{"start":0.25,"end":1.5,"text":"离线样例"}]}`))}, nil
	})
	deny := func(permit consent.Permit) {
		t.Helper()
		if _, err := job.run(ctx, p, permit, transport); err != ErrGroqConsent || calls != 0 {
			t.Fatalf("err=%v sent=%d", err, calls)
		}
	}
	deny(consent.Permit{})
	permit := grant()
	live.Model = "changed"
	deny(permit)
	live = scope
	live.SourceHash = strings.Repeat("b", 64)
	deny(permit)
	live = scope
	if keys != 0 {
		t.Fatal("secret requested without valid consent")
	}
	// Revoke and re-grant after extraction but before the final transport check.
	key := job.Key
	job.Key = func(context.Context) (string, error) {
		if err := g.Revoke(scope); err != nil {
			t.Fatal(err)
		}
		grant()
		return fakeKey, nil
	}
	deny(permit)
	job.Key = key
	permit, err = g.Check(scope)
	if err != nil {
		t.Fatal(err)
	}
	tr, err := job.run(ctx, p, permit, transport)
	if err != nil || calls != 1 || keys != 1 || tr.SourceHash != p.SourceHash || len(tr.Segments) != 1 || tr.Segments[0].StartMS != 250 || tr.Segments[0].EndMS != 1500 {
		t.Fatalf("err=%v calls=%d keys=%d", err, calls, keys)
	}
	after, err := media.Probe(ctx, ffprobe, path)
	if err != nil || after.SHA256 != info.SHA256 {
		t.Fatal("source changed")
	}
	t.Logf("source unchanged=%s, denied requests=0, granted requests=%d, fixture segment=250..1500ms", info.SHA256, calls)
}

func TestRejectReplacedFLAC(t *testing.T) {
	dir := t.TempDir()
	data := silentFLAC()
	a := media.AudioArtifact{Path: filepath.Join(dir, "speech.flac"), Size: int64(len(data)), SHA256: fmt.Sprintf("%x", sha256.Sum256(data))}
	data[len(data)-1] ^= 1
	if err := os.WriteFile(a.Path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if got, err := readExtracted(dir, a); err != media.ErrAudioInvalid || got != nil {
		t.Fatal("changed attachment accepted")
	}
	if _, err := os.Stat(a.Path); err != nil {
		t.Fatal("unrecognized replacement removed")
	}
}
