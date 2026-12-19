package media

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"cutpilot/internal/domain"
)

var (
	ErrComposeDir = errors.New("合成需要独立的空白临时目录")
	ErrCompose    = errors.New("视频合成失败，请检查 FFmpeg、字幕、动效和磁盘空间")
	ErrVerify     = errors.New("视频合成结果不符合预期")
)

// ComposeCaptions creates a verified temporary MP4, never an export. The caller
// must gate the approved captions-only plan, supply GenerateASS bytes and a new
// private directory, and publish only after workflow verification. Progress is
// synchronous, in media milliseconds; the callback should return promptly.
func ComposeCaptions(ctx context.Context, ffmpegPath, ffprobePath, workDir string, project domain.Project, ass []byte, progress func(int64)) (string, error) {
	return ComposeOverlays(ctx, ffmpegPath, ffprobePath, workDir, project, ass, nil, progress)
}

// ComposeOverlays accepts only Go-resolved artifact paths for the approved
// scenes, in plan order. The caller owns a fresh, private workDir and publishes
// the returned temporary file after the workflow's own verification.
func ComposeOverlays(ctx context.Context, ffmpegPath, ffprobePath, workDir string, project domain.Project, ass []byte, overlays []Overlay, progress func(int64)) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if !localPath(ffmpegPath) || !localPath(workDir) {
		return "", ErrPath
	}
	root, err := openComposeDir(workDir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	width, height := outputSize(project)
	resolution := fmt.Sprintf("\nPlayResX: %d\nPlayResY: %d\n", width, height)
	if project.Width == project.Height || len(overlays) > 8 || (len(overlays) == 0 && ass == nil) ||
		(ass != nil && (!bytes.Contains(ass, []byte(resolution)) || !bytes.Contains(ass, []byte("\nDialogue: ")))) {
		return "", ErrCompose
	}
	source, err := Probe(ctx, ffprobePath, project.SourcePath)
	if err != nil {
		return "", err
	}
	if source.SHA256 != project.SourceHash || source.Width != project.Width || source.Height != project.Height || source.DurationMS != project.DurationMS {
		return "", ErrSourceChanged
	}

	var inputs []string
	for i, overlay := range overlays {
		name := fmt.Sprintf("overlay-%d.mov", i)
		if err := stageOverlay(ctx, root, name, overlay.Path); err != nil {
			return "", err
		}
		defer root.Remove(name)
		overlay.Path = filepath.Join(workDir, name)
		if err := VerifyOverlay(ctx, ffmpegPath, ffprobePath, project, overlay); err != nil {
			return "", err
		}
		inputs = append(inputs, name)
	}
	graph := composeGraph(source.VideoStream, width, height, overlays, ass != nil)
	for _, input := range []struct {
		name string
		data []byte
	}{{"captions.ass", ass}, {"graph.txt", []byte(graph)}} {
		if input.data == nil {
			continue
		}
		file, err := root.OpenFile(input.name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return "", ErrComposeDir
		}
		defer root.Remove(input.name)
		_, writeErr := file.Write(input.data)
		if closeErr := file.Close(); writeErr != nil || closeErr != nil {
			return "", ErrCompose
		}
	}
	// Give FFmpeg the exclusively created seekable handle, not an output
	// pathname which a check-then-open sequence could overwrite.
	const name = "captions.partial.mp4"
	out, err := root.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return "", ErrComposeDir
	}
	keep := false
	defer func() {
		if !keep {
			root.Remove(name)
		}
	}()
	err = encodeVideo(ctx, ffmpegPath, workDir, project.SourcePath, inputs, source, out, progress)
	closeErr := out.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", ErrCompose
	}
	result := filepath.Join(workDir, name)
	output, err := Probe(ctx, ffprobePath, result)
	if err != nil {
		return "", err
	}
	if !validOutput(output, width, height, source.DurationMS) {
		return "", ErrVerify
	}
	after, err := Probe(ctx, ffprobePath, project.SourcePath)
	if err != nil {
		return "", err
	}
	if after.SHA256 != source.SHA256 {
		return "", ErrSourceChanged
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	keep = true
	return result, nil
}

// At 30 fps the nearest millisecond introduces at most half a millisecond of rounding.
func validOutput(output Info, width, height int, durationMS int64) bool {
	if output.Width != width || output.Height != height || output.FPS != 30 || output.Rotation != 0 ||
		output.VideoFrames != (output.DurationMS*30+500)/1000 {
		return false
	}
	delta := output.DurationMS - durationMS
	av := output.AudioDurationMS - output.DurationMS
	return delta >= -34 && delta <= 34 && av >= -34 && av <= 34
}

func openComposeDir(path string) (*os.Root, error) {
	stat, err := os.Lstat(path)
	if err != nil || !stat.IsDir() || stat.Mode()&os.ModeSymlink != 0 {
		return nil, ErrComposeDir
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, ErrComposeDir
	}
	dir, err := root.Open(".")
	if err != nil {
		root.Close()
		return nil, ErrComposeDir
	}
	defer dir.Close()
	if _, err := dir.ReadDir(1); err != io.EOF {
		root.Close()
		return nil, ErrComposeDir
	}
	return root, nil
}

func encodeVideo(ctx context.Context, ffmpeg, dir, path string, inputs []string, source Info, out *os.File, progress func(int64)) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	args := []string{"-nostdin", "-n", "-v", "error", "-xerror", "-nostats", "-stats_period", "0.25", "-progress", "pipe:1"}
	for _, input := range append([]string{path}, inputs...) {
		args = append(args, "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-i", input)
	}
	args = append(args, "-/filter_complex", "graph.txt", "-map", "[v]", "-map", fmt.Sprintf("0:%d", source.AudioStream),
		"-map_metadata", "-1", "-map_chapters", "-1", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
		"-c:a", "copy", "-f", "mp4", "-fd", "0", "fd:")
	cmd := exec.CommandContext(ctx, ffmpeg, args...)
	cmd.Dir, cmd.Env, cmd.Stdin = dir, []string{}, out
	var diagnostics boundedOutput
	cmd.Stderr = &diagnostics
	cmd.WaitDelay = time.Second
	// Own this pipe so the supervisor can reap the root and its descendants
	// without waiting for progress EOF or closing the reader before it drains.
	stdout, writer, err := os.Pipe()
	if err != nil {
		return ErrCompose
	}
	defer stdout.Close()
	cmd.Stdout = writer
	done := make(chan error, 1)
	go func() {
		err := runMediaCommand(ctx, cmd)
		writer.Close()
		done <- err
	}()
	if err := readProgress(stdout, source.DurationMS, progress); err != nil {
		cancel()
		<-done
		return ErrCompose
	}
	err = <-done
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil || diagnostics.buf.Len() != 0 || diagnostics.overflow {
		return ErrCompose
	}
	return nil
}

func readProgress(r io.Reader, durationMS int64, progress func(int64)) error {
	scan := bufio.NewScanner(r)
	var last int64
	for scan.Scan() {
		value, ok := strings.CutPrefix(scan.Text(), "out_time_us=")
		if !ok || progress == nil {
			continue
		}
		us, err := strconv.ParseInt(value, 10, 64)
		if err != nil {
			continue // e.g. N/A before the first packet
		}
		if ms := min(durationMS, us/1000); ms > last {
			progress(ms)
			last = ms
		}
	}
	return scan.Err()
}
