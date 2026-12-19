package media

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"cutpilot/internal/domain"
)

// Overlay binds an approved scene to a local artifact resolved by the Go host.
// The path is never supplied by the model or interpolated into filter syntax.
type Overlay struct {
	Path  string
	Scene domain.Scene
}

var ErrOverlay = errors.New("章节动效无效，请重新渲染并检查透明通道、帧数及画幅")

func outputSize(p domain.Project) (int, int) {
	if p.Width < p.Height {
		return 1080, 1920
	}
	return 1920, 1080
}

// The first 30 fps timestamp in [start_ms, end_ms) is ceil(start_ms*30/1000).
// Use frame numbers throughout to avoid floating-point boundary disagreements
// between enable and framesync, especially at non-frame-aligned cut points.
func frameAt(ms int64) int64 { return (ms*30 + 999) / 1000 }

func composeGraph(video, width, height int, overlays []Overlay, captions bool) string {
	var graph strings.Builder
	// FFmpeg autorotates before the graph. Pad, don't crop; use square pixels.
	fmt.Fprintf(&graph, "[0:%d]fps=30:start_time=0,scale=%d:%d:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1:flags=lanczos,pad=%d:%d:(ow-iw)/2:(oh-ih)/2", video, width, height, width, height)
	for i, o := range overlays {
		start, end := frameAt(o.Scene.StartMS), frameAt(o.Scene.StartMS+o.Scene.DurationMS)
		fmt.Fprintf(&graph, "[base%d];[%d:v:0]settb=1/30,setpts=N+%d[title%d];", i, i+1, start, i)
		fmt.Fprintf(&graph, "[base%d][title%d]overlay=0:0:eof_action=pass:repeatlast=0:enable='gte(n,%d)*lt(n,%d)'", i, i, start, end)
	}
	if captions {
		graph.WriteString(",ass=filename=captions.ass")
	}
	graph.WriteString("[v]")
	return graph.String()
}

func openOverlay(path string) (*os.File, os.FileInfo, error) {
	if !localPath(path) || !strings.EqualFold(filepath.Ext(path), ".mov") || filepath.Clean(path) != filepath.FromSlash(path) {
		return nil, nil, ErrPath
	}
	before, err := os.Lstat(path)
	if err != nil || !before.Mode().IsRegular() || before.Size() < 1 || before.Size() > maxSourceBytes {
		return nil, nil, ErrOverlay
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, nil, ErrOverlay
	}
	opened, err := file.Stat()
	if err != nil || !sameSource(before, opened) {
		file.Close()
		return nil, nil, ErrOverlay
	}
	return file, before, nil
}

// Snapshot into the private directory before validation: ffprobe, the alpha
// check and ffmpeg must consume the same bytes, even if a cache is replaced.
func stageOverlay(ctx context.Context, root *os.Root, name, path string) error {
	src, before, err := openOverlay(path)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return ErrComposeDir
	}
	keep := false
	defer func() {
		if !keep {
			dst.Close()
			root.Remove(name)
		}
	}()
	for left := before.Size(); left > 0; {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, err := io.CopyN(dst, src, min(left, 1<<20))
		if err != nil {
			return ErrCompose
		}
		left -= n
	}
	after, err := src.Stat()
	if err != nil || !sameSource(before, after) || dst.Close() != nil {
		return ErrOverlay
	}
	keep = true
	return nil
}

// VerifyOverlay validates the manifest-independent properties of a single
// chapter-title@1 MOV. Go must separately match the approved plan and hash.
func VerifyOverlay(ctx context.Context, ffmpeg, ffprobe string, p domain.Project, o Overlay) error {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return err
	}
	if !localPath(ffmpeg) || !localPath(ffprobe) {
		return ErrPath
	}
	s := o.Scene
	if p.Width <= 0 || p.Height <= 0 || p.Width == p.Height || p.DurationMS < 30000 || p.DurationMS > 60000 ||
		s.TemplateID != domain.ChapterTitle || s.StartMS < 0 || s.DurationMS < 300 || s.DurationMS > 15000 || s.StartMS > p.DurationMS-s.DurationMS {
		return ErrOverlay
	}
	file, before, err := openOverlay(o.Path)
	if err != nil {
		return err
	}
	defer file.Close()
	// Use seekable stdin for both checks, never a protocol from the filename.
	args := []string{"-v", "error", "-protocol_whitelist", "fd", "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"}
	probe := exec.CommandContext(ctx, ffprobe, append(args, "-count_packets", "-show_entries",
		"stream=codec_name,codec_type,profile,width,height,pix_fmt,avg_frame_rate,r_frame_rate,start_pts,duration,nb_frames,nb_read_packets:stream_tags=rotate:stream_side_data=rotation:stream_disposition=attached_pic",
		"-of", "json", "-i", "fd:")...)
	probe.Dir, probe.Env, probe.Stdin = filepath.Dir(ffprobe), []string{}, file
	data, err := runProbe(ctx, probe)
	if err != nil {
		return err
	}
	width, height := outputSize(p)
	frames := frameAt(s.DurationMS)
	if !validOverlayMetadata(data, width, height, frames) {
		return ErrOverlay
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return ErrOverlay
	}
	// The middle frame is a hold for every chapter duration. Sample its alpha
	// plane with nearest-neighbor scaling (no artificial translucent pixels).
	filter := fmt.Sprintf("select='eq(n,%d)',alphaextract,format=gray,scale=320:180:flags=neighbor", frames/2)
	decode := exec.CommandContext(ctx, ffmpeg, append(args, "-xerror", "-nostdin", "-i", "fd:", "-vf", filter,
		"-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1")...)
	decode.Dir, decode.Env, decode.Stdin = filepath.Dir(ffmpeg), []string{}, file
	alpha, err := runProbe(ctx, decode)
	if err != nil {
		return err
	}
	after, err := os.Lstat(o.Path)
	if err != nil || !sameSource(before, after) || !validChapterAlpha(alpha) {
		return ErrOverlay
	}
	return nil
}

func validOverlayMetadata(data []byte, width, height int, frames int64) bool {
	var doc struct {
		Streams []struct {
			probeStream
			Profile     string
			PixelFormat string `json:"pix_fmt"`
			Start       *int64 `json:"start_pts"`
			Packets     string `json:"nb_read_packets"`
		}
	}
	if json.Unmarshal(data, &doc) != nil || len(doc.Streams) != 1 {
		return false
	}
	v := doc.Streams[0]
	rotation, err := v.rotation()
	if err != nil || rotation != 0 {
		return false
	}
	seconds, err := strconv.ParseFloat(v.Duration, 64)
	count := strconv.FormatInt(frames, 10)
	return err == nil && math.Abs(seconds-float64(frames)/30) <= 1e-6 &&
		v.CodecType == "video" && v.CodecName == "prores" && v.Profile == "4444" && v.Disposition.AttachedPic == 0 &&
		(v.PixelFormat == "yuva444p10le" || v.PixelFormat == "yuva444p12le") && v.Width == width && v.Height == height &&
		v.Start != nil && *v.Start == 0 && v.Frames == count && v.Packets == count &&
		frameRate(v.AvgFrameRate) == 30 && frameRate(v.RFrameRate) == 30
}

func validChapterAlpha(alpha []byte) bool {
	if len(alpha) != 320*180 {
		return false
	}
	var clear, solid, partial int
	for _, value := range alpha {
		switch value {
		case 0:
			clear++
		case 255:
			solid++
		default:
			partial++
		}
	}
	return clear > len(alpha)/2 && solid > 0 && partial > 0
}
