// Package media probes local source files without modifying them.
package media

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Info describes the selected streams. Width and Height are display dimensions
// after rotation. Stream numbers are absolute ffmpeg stream indices.
type Info struct {
	Width, Height               int
	DurationMS, AudioDurationMS int64
	VideoFrames                 int64
	SHA256                      string
	VideoStream, AudioStream    int
	Rotation                    int
	FPS                         float64
	BitRate                     int64
	Warnings                    []string
}

var (
	ErrPath          = errors.New("请选择本地文件并使用绝对路径")
	ErrSource        = errors.New("无法读取源视频，请检查文件及访问权限")
	ErrSourceChanged = errors.New("探测期间源视频已改变，请重新导入")
	ErrProbe         = errors.New("无法运行 ffprobe，请检查本地运行环境")
	ErrInvalidMedia  = errors.New("无法识别视频，请检查文件是否损坏或非 MP4 格式")
	ErrOutputLimit   = errors.New("ffprobe 输出超过限制")
)

const (
	maxSourceBytes = 4 << 30
	maxProbeOutput = 256 << 10
)

// Probe expects a trusted, application-supplied ffprobe executable and a
// user-selected source. Both paths must be absolute. No PATH lookup or shell.
func Probe(ctx context.Context, ffprobePath, sourcePath string) (Info, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return Info{}, err
	}
	if !localPath(ffprobePath) || !localPath(sourcePath) {
		return Info{}, ErrPath
	}
	before, err := os.Stat(sourcePath)
	if err != nil || !before.Mode().IsRegular() || before.Size() <= 0 {
		return Info{}, ErrSource
	}
	if before.Size() > maxSourceBytes {
		return Info{}, errors.New("Alpha 暂不支持超过 4 GiB 的视频")
	}
	file, err := os.Open(sourcePath)
	if err != nil {
		return Info{}, ErrSource
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !sameSource(before, opened) {
		return Info{}, ErrSourceChanged
	}

	data, err := probeJSON(ctx, ffprobePath, file)
	if err != nil {
		return Info{}, err
	}
	info, err := parseProbe(data)
	if err != nil {
		return Info{}, err
	}
	// fd: may have moved the shared file offset. ReadAt via SectionReader
	// also bounds the work if another program is appending to the file.
	hash := sha256.New()
	reader := io.NewSectionReader(file, 0, before.Size())
	buf := make([]byte, 256<<10)
	for remaining := reader.Size(); remaining > 0; {
		if err := ctx.Err(); err != nil {
			return Info{}, err
		}
		n, err := io.ReadFull(reader, buf[:min(remaining, int64(len(buf)))])
		if err != nil {
			return Info{}, ErrSource
		}
		hash.Write(buf[:n])
		remaining -= int64(n)
	}
	after, err := os.Stat(sourcePath)
	if err != nil || !sameSource(before, after) {
		return Info{}, ErrSourceChanged
	}
	info.SHA256 = hex.EncodeToString(hash.Sum(nil))
	return info, nil
}

func sameSource(a, b os.FileInfo) bool {
	return os.SameFile(a, b) && a.Size() == b.Size() && a.ModTime().Equal(b.ModTime())
}

func localPath(path string) bool {
	volume := filepath.VolumeName(path)
	// No UNC shares, Win32 device namespaces or alternate data streams.
	return filepath.IsAbs(path) && len(volume) <= 2 && !strings.Contains(path[len(volume):], ":")
}

func probeJSON(ctx context.Context, path string, file *os.File) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	// Pass the already-open regular file as seekable stdin. No filename,
	// network protocol, playlist demuxer or external MOV track is needed.
	cmd := exec.CommandContext(ctx, path,
		"-v", "error", "-protocol_whitelist", "fd", "-f", "mov",
		"-enable_drefs", "0", "-use_absolute_path", "0",
		"-show_entries", "stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,color_transfer,duration,nb_frames,sample_rate,channels:"+
			"stream_disposition=attached_pic:stream_tags=rotate:stream_side_data=rotation:"+
			"format=format_name,duration,bit_rate:format_tags=major_brand",
		"-of", "json", "-i", "fd:")
	cmd.Dir = filepath.Dir(path)
	cmd.Env = []string{} // Do not inherit FFREPORT or application credentials.
	cmd.Stdin = file
	return runProbe(ctx, cmd)
}

func runProbe(ctx context.Context, cmd *exec.Cmd) ([]byte, error) {
	var output, diagnostics boundedOutput
	cmd.Stdout, cmd.Stderr = &output, &diagnostics
	cmd.WaitDelay = time.Second
	err := runMediaCommand(ctx, cmd)
	switch {
	case ctx.Err() != nil:
		return nil, ctx.Err()
	case output.overflow || diagnostics.overflow:
		return nil, ErrOutputLimit
	case cmd.ProcessState == nil:
		return nil, ErrProbe
	case err != nil || diagnostics.buf.Len() > 0:
		// Never expose stderr: media metadata is untrusted and may contain PII.
		return nil, ErrInvalidMedia
	}
	return output.buf.Bytes(), nil
}

type boundedOutput struct {
	buf      bytes.Buffer
	overflow bool
}

func (out *boundedOutput) Write(p []byte) (int, error) {
	if len(p) > maxProbeOutput-out.buf.Len() {
		out.overflow = true
		return 0, ErrOutputLimit
	}
	return out.buf.Write(p)
}
