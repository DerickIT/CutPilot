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

func TestOverlayGraphBoundaries(t *testing.T) {
	o := Overlay{Path: `fake;[0]movie=bad`, Scene: domain.Scene{StartMS: 2001, DurationMS: 301, Props: domain.SceneProps{Title: "untrusted"}}}
	other := Overlay{Scene: domain.Scene{StartMS: 4000, DurationMS: 5000}}
	graph := composeGraph(2, 1920, 1080, []Overlay{o, other}, true)
	for _, want := range []string{"[0:2]fps=30", "[1:v:0]settb=1/30,setpts=N+61", "gte(n,61)*lt(n,70)", "[2:v:0]settb=1/30,setpts=N+120", "gte(n,120)*lt(n,270)", "repeatlast=0", ",ass=filename=captions.ass[v]"} {
		if !strings.Contains(graph, want) {
			t.Fatalf("missing %s in %s", want, graph)
		}
	}
	if strings.Contains(graph, "untrusted") || strings.Contains(graph, "movie=") || strings.Contains(composeGraph(0, 1080, 1920, []Overlay{o}, false), "captions") {
		t.Fatal("scene data or unwanted subtitles entered filter graph")
	}
}

func TestOverlayValidation(t *testing.T) {
	const stream = `{"streams":[{"codec_type":"video","codec_name":"prores","profile":"4444","pix_fmt":"yuva444p12le","width":1920,"height":1080,"start_pts":0,"duration":"5.000000","nb_frames":"150","nb_read_packets":"150","avg_frame_rate":"30/1","r_frame_rate":"30/1"}]}`
	if !validOverlayMetadata([]byte(stream), 1920, 1080, 150) {
		t.Fatal("rejected ProRes 4444")
	}
	for _, pair := range [][2]string{{"prores", "h264"}, {`"4444"`, `"422"`}, {"yuva444p12le", "yuv444p12le"}, {"1920", "1080"}, {"5.000000", "4.950000"}, {"30/1", "29/1"}, {`"nb_frames":"150"`, `"nb_frames":"149"`}, {`"nb_read_packets":"150"`, `"nb_read_packets":"149"`}, {`"start_pts":0`, `"start_pts":1`}, {`}]}`, `},{"codec_type":"audio"}]}`}} {
		if validOverlayMetadata([]byte(strings.Replace(stream, pair[0], pair[1], 1)), 1920, 1080, 150) {
			t.Fatal("accepted", pair)
		}
	}
	for _, value := range []byte{0, 127, 255} {
		if validChapterAlpha(bytes.Repeat([]byte{value}, 320*180)) {
			t.Fatal("uniform alpha", value)
		}
	}
	for _, path := range []string{"relative.mov", "http://invalid.local/a.mov", filepath.Join(t.TempDir(), "x.mp4"), t.TempDir() + string(filepath.Separator) + ".." + string(filepath.Separator) + "bad.mov"} {
		if _, _, err := openOverlay(path); !errors.Is(err, ErrPath) {
			t.Fatalf("unexpected path accepted: %s: %v", path, err)
		}
	}
}

// The default fixture is generated locally. For a real Remotion acceptance run,
// CUTPILOT_TEST_OVERLAY_DIR points to a developer-created directory containing
// render-landscape.mov and render-portrait.mov. Never overwrite earlier runs.
func TestComposeOverlays(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Fatal(err)
	}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	realDir := os.Getenv("CUTPILOT_TEST_OVERLAY_DIR")
	if realDir != "" {
		dir, err = os.MkdirTemp(filepath.Clean(realDir), "render-compose-")
		if err != nil {
			t.Fatal(err)
		}
	}
	run := func(args ...string) []byte {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
		defer cancel()
		cmd := exec.CommandContext(ctx, ffmpeg, append([]string{"-nostdin", "-v", "error", "-n"}, args...)...)
		cmd.Dir = dir
		var diagnostics bytes.Buffer
		cmd.Stderr = &diagnostics
		out, err := cmd.Output()
		if err != nil {
			t.Fatalf("ffmpeg %v: %v %s", args, err, &diagnostics)
		}
		return out
	}
	audio := func(path string) []byte {
		return run("-i", path, "-map", "0:a:0", "-c:a", "copy", "-f", "hash", "-hash", "sha256", "pipe:1")
	}
	orientations := []string{"landscape"}
	if realDir != "" {
		orientations = append(orientations, "portrait")
	}
	for _, orientation := range orientations {
		width, height := 1920, 1080
		if orientation == "portrait" {
			width, height = height, width
		}
		source := filepath.Join(dir, orientation+"-合成原片.mp4")
		run("-f", "lavfi", "-i", fmt.Sprintf("color=c=0x606060:s=%dx%d:r=30", width/3, height/3),
			"-f", "lavfi", "-i", "sine=frequency=523:sample_rate=48000", "-t", "30", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", source)
		info, err := Probe(t.Context(), ffprobe, source)
		if err != nil {
			t.Fatal(err)
		}
		p := domain.Project{SourcePath: source, SourceHash: info.SHA256, Width: info.Width, Height: info.Height, DurationMS: info.DurationMS}
		scene := domain.Scene{ID: "scene_chapter", TemplateID: domain.ChapterTitle, StartMS: 2001, DurationMS: 301, Props: domain.SceneProps{Title: "章节标题"}}
		path := filepath.Join(dir, "章节 [1] & (old);.mov")
		var ass []byte
		if realDir == "" {
			// 10 frames, only 9 timestamps in [2001,2302); last frame must not leak.
			run("-f", "lavfi", "-i", "color=c=black@0.0:s=1920x1080:r=30,format=rgba,drawbox=x=120:y=180:w=680:h=140:color=black@0.6:t=fill:replace=1,drawbox=x=200:y=200:w=120:h=80:color=white:t=fill:replace=1,format=yuva444p10le",
				"-frames:v", "10", "-c:v", "prores_ks", "-profile:v", "4", "-pix_fmt", "yuva444p10le", path)
		} else {
			path = filepath.Join(realDir, "render-"+orientation+".mov")
			scene.DurationMS = 5000
			ass, err = captions.GenerateASS(p, domain.Transcript{SchemaVersion: 1, SourceHash: info.SHA256, Segments: []domain.TranscriptSegment{{StartMS: 2600, EndMS: 5600, Text: "演示字幕：保留原声，并看清标题。"}}})
			if err != nil {
				t.Fatal(err)
			}
		}
		o := Overlay{Path: path, Scene: scene}
		work := filepath.Join(dir, orientation)
		if err := os.Mkdir(work, 0700); err != nil {
			t.Fatal(err)
		}
		bad := o
		bad.Scene.DurationMS += 100
		if got, err := ComposeOverlays(t.Context(), ffmpeg, ffprobe, work, p, ass, []Overlay{bad}, nil); !errors.Is(err, ErrOverlay) || got != "" {
			t.Fatalf("invalid frame count accepted: %q, %v", got, err)
		}
		var progress []int64
		result, err := ComposeOverlays(t.Context(), ffmpeg, ffprobe, work, p, ass, []Overlay{o}, func(ms int64) { progress = append(progress, ms) })
		if err != nil {
			t.Fatal(err)
		}
		if files, err := os.ReadDir(work); err != nil || len(files) != 1 {
			t.Fatalf("temporary inputs remain: %v, %v", files, err)
		}
		output, err := Probe(t.Context(), ffprobe, result)
		if err != nil || !validOutput(output, width, height, 30000) {
			t.Fatalf("output: %+v %v", output, err)
		}
		payload := audio(result)
		if !bytes.Equal(payload, audio(source)) || !bytes.HasPrefix(payload, []byte("SHA256=")) || fileHash(t, source) != p.SourceHash {
			t.Fatal("source or AAC changed")
		}
		if len(progress) == 0 || !slices.IsSorted(progress) || progress[len(progress)-1] < 29900 {
			t.Fatalf("progress: %v", progress)
		}
		frames := []int{60, 61, 69, 70}
		if realDir != "" {
			frames = []int{60, 105, 150, 211}
		}
		filter := fmt.Sprintf("select='eq(n,%d)+eq(n,%d)+eq(n,%d)+eq(n,%d)'", frames[0], frames[1], frames[2], frames[3])
		pixels := run("-i", result, "-vf", filter, "-fps_mode", "passthrough", "-frames:v", "4", "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1")
		size := width * height
		if len(pixels) != 4*size {
			t.Fatal("missing output frames")
		}
		var title, caption int
		for i := 0; i < size; i++ {
			if pixels[i] > 180 || pixels[3*size+i] > 180 {
				t.Fatal("unexpected overlay outside scene")
			}
			if pixels[size+i] > 200 && pixels[2*size+i] > 200 {
				if i < size*7/10 {
					title++
				} else if i >= size*3/4 {
					caption++
				}
			}
		}
		if title < 100 || (ass != nil) != (caption >= 100) {
			t.Fatalf("title=%d caption=%d", title, caption)
		}
		if realDir != "" {
			run("-ss", "3.5", "-i", result, "-frames:v", "1", "-vf", "scale=720:-2", filepath.Join(dir, orientation+".png"))
		}
		t.Logf("%s output=%s video=%dx%d duration_ms=%d fps=%g frames=%d source_sha256_unchanged=%s output_sha256=%s identical_AAC=%s frames_checked=%v title_pixels=%d caption_pixels=%d progress_ms=%v", orientation, result, width, height, output.DurationMS, output.FPS, output.VideoFrames, p.SourceHash, output.SHA256, bytes.TrimSpace(payload), frames, title, caption, progress)
	}
}
