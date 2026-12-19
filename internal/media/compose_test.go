package media

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"cutpilot/internal/captions"
	"cutpilot/internal/domain"
)

func TestRejectUnsyncedOrTruncatedExport(t *testing.T) {
	out := Info{Width: 1920, Height: 1080, DurationMS: 30000, AudioDurationMS: 30000, VideoFrames: 900, FPS: 30}
	valid := func() bool { return validOutput(out, 1920, 1080, 30000) }
	if !valid() {
		t.Fatal("rejected aligned audio")
	}
	for _, ms := range []int64{0, 29000, 30035} {
		out.AudioDurationMS = ms
		if valid() {
			t.Fatal("accepted audio duration", ms)
		}
	}
	out.AudioDurationMS = 30000
	out.VideoFrames--
	if valid() {
		t.Fatal("accepted missing frame")
	}
}

func TestComposeProgress(t *testing.T) {
	var got []int64
	r := strings.NewReader("out_time_us=N/A\nout_time_us=-42\nout_time_ms=5000000\nout_time_us=1234567\r\nout_time_us=1234000\nout_time_us=1\nout_time_us=30000888\nprogress=end\n")
	if err := readProgress(r, 30000, func(ms int64) { got = append(got, ms) }); err != nil || !slices.Equal(got, []int64{1234, 30000}) {
		t.Fatalf("progress=%v, err=%v", got, err)
	}
}

func TestComposeCaptions(t *testing.T) {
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
	audio := func(path string) []byte {
		return run("-i", path, "-map", "0:a:0", "-c:a", "copy", "-f", "hash", "-hash", "sha256", "pipe:1")
	}
	// The white left band becomes a bottom band after a +90° rotation.
	original := filepath.Join(dir, "原始 视频 (4比3).mp4")
	run("-f", "lavfi", "-i", "color=c=0x404040:s=320x240:r=24,drawbox=x=0:y=0:w=32:h=240:color=white:t=fill",
		"-f", "lavfi", "-i", "sine=frequency=740:sample_rate=48000", "-t", "30", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", original)
	rotated := filepath.Join(dir, "竖屏 & 旋转.mp4")
	run("-display_rotation:v:0", "90", "-i", original, "-c", "copy", rotated)
	projectASS := func(path string) (domain.Project, []byte) {
		t.Helper()
		info, err := Probe(t.Context(), ffprobe, path)
		if err != nil {
			t.Fatal(err)
		}
		p := domain.Project{SourceHash: info.SHA256, SourcePath: path, Width: info.Width, Height: info.Height, DurationMS: info.DurationMS}
		track, err := captions.GenerateASS(p, domain.Transcript{SchemaVersion: 1, SourceHash: info.SHA256, Segments: []domain.TranscriptSegment{{StartMS: 1000, EndMS: 3500, Text: "中文字幕 123"}}})
		if err != nil {
			t.Fatal(err)
		}
		return p, track
	}
	t.Run("reject_nonempty_directory", func(t *testing.T) {
		p, track := projectASS(original)
		before := fileHash(t, original)
		if result, err := ComposeCaptions(t.Context(), ffmpeg, ffprobe, dir, p, track, nil); !errors.Is(err, ErrComposeDir) || result != "" || before != fileHash(t, original) {
			t.Fatalf("nonempty directory: result=%q err=%v", result, err)
		}
	})
	t.Run("reject_stale_source", func(t *testing.T) {
		p, track := projectASS(original)
		p.SourceHash = strings.Repeat("0", 64)
		if result, err := ComposeCaptions(t.Context(), ffmpeg, ffprobe, t.TempDir(), p, track, nil); !errors.Is(err, ErrSourceChanged) || result != "" {
			t.Fatalf("stale project: result=%q err=%v", result, err)
		}
	})
	t.Run("cancel_during_encode", func(t *testing.T) {
		p, track := projectASS(original)
		work := t.TempDir()
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		path, err := ComposeCaptions(ctx, ffmpeg, ffprobe, work, p, track, func(ms int64) { cancel() })
		if !errors.Is(err, context.Canceled) || path != "" {
			t.Fatalf("expected cancellation: path=%q err=%v", path, err)
		}
		if entries, err := os.ReadDir(work); err != nil || len(entries) != 0 {
			t.Fatalf("cancel cleanup: %v, err=%v", entries, err)
		}
	})
	for _, tc := range []struct {
		name, source string
		w, h         int
	}{
		{"landscape", original, 1920, 1080}, {"portrait", rotated, 1080, 1920},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, track := projectASS(tc.source)
			work := filepath.Join(t.TempDir(), "合成 缓存 & (1)")
			if err := os.Mkdir(work, 0700); err != nil {
				t.Fatal(err)
			}
			var progress []int64
			path, err := ComposeCaptions(t.Context(), ffmpeg, ffprobe, work, p, track, func(ms int64) { progress = append(progress, ms) })
			if err != nil {
				t.Fatal(err)
			}
			entries, err := os.ReadDir(work)
			if err != nil || len(entries) != 1 || path != filepath.Join(work, entries[0].Name()) || fileHash(t, tc.source) != p.SourceHash {
				t.Fatalf("unexpected outputs or source change: %v, %v", entries, err)
			}
			info, err := Probe(t.Context(), ffprobe, path)
			if err != nil || info.Width != tc.w || info.Height != tc.h || info.DurationMS != 30000 || info.FPS != 30 || info.Rotation != 0 {
				t.Fatalf("bad output: %+v, %v", info, err)
			}
			if len(progress) == 0 || !slices.IsSorted(progress) || progress[len(progress)-1] < 29900 || progress[len(progress)-1] > 30000 {
				t.Fatalf("bad media times: %v", progress)
			}
			aac := audio(path)
			if !bytes.HasPrefix(aac, []byte("SHA256=")) || !bytes.Equal(aac, audio(tc.source)) {
				t.Fatalf("AAC payload changed: %s", aac)
			}
			frame := func(sec int) []byte {
				data := run("-ss", fmt.Sprint(sec), "-i", path, "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1")
				if len(data) != tc.w*tc.h {
					t.Fatalf("bad frame size: %d", len(data))
				}
				return data
			}
			before, during, after := frame(0), frame(2), frame(5)
			// Check both the letterbox/pillarbox and the asymmetric source marker.
			bar, marker := tc.h/2*tc.w+100, tc.h/2*tc.w+300
			if tc.h > tc.w {
				bar, marker = 100*tc.w+tc.w/2, (tc.h-300)*tc.w+tc.w/2
			}
			if before[bar] > 10 || before[marker] < 220 || before[tc.h/2*tc.w+tc.w/2] < 40 {
				t.Fatalf("missing source, wrong aspect ratio or rotation: bar=%d marker=%d", before[bar], before[marker])
			}
			lit := 0
			for i := tc.w * tc.h * 3 / 4; i < len(during); i++ {
				if during[i] > 200 && before[i] < 100 && after[i] < 100 {
					lit++
				}
			}
			if lit < 100 {
				t.Fatalf("no visible caption: %d changed pixels", lit)
			}
			t.Logf("%dx%d @%g duration_ms=%d source_sha256_unchanged=%s output_sha256=%s identical_AAC=%s subtitle_pixels=%d progress_ms=%v", info.Width, info.Height, info.FPS, info.DurationMS, p.SourceHash, info.SHA256, bytes.TrimSpace(aac), lit, progress)
		})
	}
}
