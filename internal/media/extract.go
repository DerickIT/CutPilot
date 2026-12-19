package media

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"time"

	"cutpilot/internal/domain"
)

// AudioArtifact is a verified local FLAC. It does not grant upload consent.
type AudioArtifact struct {
	Path, SHA256     string
	Size, DurationMS int64
}

var (
	ErrAudioDir      = errors.New("音频提取需要独立的空白临时目录")
	ErrExtractAudio  = errors.New("音频提取失败，请检查 FFmpeg 和磁盘空间")
	ErrAudioInvalid  = errors.New("提取的音频格式或时长不符合预期")
	ErrAudioTooLarge = errors.New("提取的音频超过 4 MiB 限制")
)

// 60 s of 16-bit mono PCM at 16 kHz is under 2 MiB before compression.
const maxAudioBytes = 4 << 20

// ExtractAudio extracts only the AAC stream selected by Probe. The caller
// supplies trusted executables and a new, private, local working directory.
// No upload, publication, or change to the project is performed here.
func ExtractAudio(ctx context.Context, ffmpegPath, ffprobePath, workDir string, project domain.Project) (AudioArtifact, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	if err := ctx.Err(); err != nil {
		return AudioArtifact{}, err
	}
	if !localPath(ffmpegPath) || !localPath(workDir) {
		return AudioArtifact{}, ErrPath
	}
	root, err := openComposeDir(workDir)
	if err != nil {
		return AudioArtifact{}, ErrAudioDir
	}
	defer root.Close()
	source, err := Probe(ctx, ffprobePath, project.SourcePath)
	if err != nil {
		return AudioArtifact{}, err
	}
	if source.SHA256 != project.SourceHash || source.Width != project.Width || source.Height != project.Height || source.DurationMS != project.DurationMS {
		return AudioArtifact{}, ErrSourceChanged
	}
	input, err := os.Open(project.SourcePath)
	if err != nil {
		return AudioArtifact{}, ErrSource
	}
	defer input.Close()
	opened, err := input.Stat()
	if err != nil || !opened.Mode().IsRegular() || opened.Size() <= 0 || opened.Size() > maxSourceBytes {
		return AudioArtifact{}, ErrSourceChanged
	}
	const name = "speech.flac"
	out, err := root.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return AudioArtifact{}, ErrAudioDir
	}
	keep := false
	defer func() {
		if !keep {
			root.Remove(name)
		}
	}()
	defer out.Close()
	if err := encodeFLAC(ctx, ffmpegPath, workDir, source, input, out); err != nil {
		return AudioArtifact{}, err
	}
	artifact, err := verifyFLAC(ctx, ffprobePath, out, source.DurationMS)
	if err != nil {
		return AudioArtifact{}, err
	}
	after, err := Probe(ctx, ffprobePath, project.SourcePath)
	if err != nil {
		return AudioArtifact{}, err
	}
	current, err := os.Stat(project.SourcePath)
	if err != nil || !sameSource(opened, current) || after.SHA256 != source.SHA256 {
		return AudioArtifact{}, ErrSourceChanged
	}
	if err := out.Sync(); err != nil {
		return AudioArtifact{}, ErrExtractAudio
	}
	if err := ctx.Err(); err != nil {
		return AudioArtifact{}, err
	}
	artifact.Path = filepath.Join(workDir, name)
	keep = true
	return artifact, nil
}

func encodeFLAC(ctx context.Context, path, dir string, source Info, input, out *os.File) error {
	// Both descriptors are seekable. FFmpeg cannot choose another destination,
	// and can finalize FLAC STREAMINFO (duration and checksum) by seeking back.
	cmd := exec.CommandContext(ctx, path,
		"-nostdin", "-n", "-v", "error", "-xerror", "-nostats",
		"-protocol_whitelist", "fd", "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-i", "fd:",
		"-map", fmt.Sprintf("0:%d", source.AudioStream), "-vn", "-sn", "-dn",
		"-map_metadata", "-1", "-map_metadata:s:a:0", "-1", "-map_chapters", "-1",
		"-af", "aresample=16000:async=1:first_pts=0", "-ac", "1", "-ar", "16000", "-sample_fmt", "s16",
		"-t", fmt.Sprintf("%dms", source.DurationMS), "-fs", strconv.Itoa(maxAudioBytes),
		"-c:a", "flac", "-f", "flac", "-fd", "1", "fd:")
	cmd.Dir, cmd.Env = dir, []string{}
	cmd.Stdin, cmd.Stdout = input, out
	var diagnostics boundedOutput
	cmd.Stderr = &diagnostics
	cmd.WaitDelay = time.Second
	err := runMediaCommand(ctx, cmd)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil || diagnostics.overflow || diagnostics.buf.Len() != 0 {
		return ErrExtractAudio
	}
	return nil
}

func verifyFLAC(ctx context.Context, path string, file *os.File, expectedMS int64) (AudioArtifact, error) {
	stat, err := file.Stat()
	if err != nil || !stat.Mode().IsRegular() || stat.Size() <= 0 {
		return AudioArtifact{}, ErrAudioInvalid
	}
	if stat.Size() > maxAudioBytes {
		return AudioArtifact{}, ErrAudioTooLarge
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return AudioArtifact{}, ErrAudioInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "-v", "error", "-protocol_whitelist", "fd", "-format_whitelist", "flac",
		"-show_entries", "stream=codec_name,codec_type,sample_rate,channels,duration:format=format_name", "-of", "json", "-i", "fd:")
	cmd.Dir, cmd.Env, cmd.Stdin = filepath.Dir(path), []string{}, file
	data, err := runProbe(ctx, cmd)
	if err != nil {
		return AudioArtifact{}, err
	}
	var doc struct {
		Streams []probeStream
		Format  struct {
			Name string `json:"format_name"`
		}
	}
	if json.Unmarshal(data, &doc) != nil || doc.Format.Name != "flac" || len(doc.Streams) != 1 {
		return AudioArtifact{}, ErrAudioInvalid
	}
	stream := doc.Streams[0]
	seconds, err := strconv.ParseFloat(stream.Duration, 64)
	if err != nil || !positiveFinite(seconds) || stream.CodecType != "audio" || stream.CodecName != "flac" || stream.SampleRate != "16000" || stream.Channels != 1 || math.Abs(seconds*1000-float64(expectedMS)) > 250 {
		return AudioArtifact{}, ErrAudioInvalid
	}
	hash := sha256.New()
	n, err := io.Copy(hash, io.NewSectionReader(file, 0, stat.Size()))
	if err != nil || n != stat.Size() {
		return AudioArtifact{}, ErrAudioInvalid
	}
	return AudioArtifact{Size: n, SHA256: hex.EncodeToString(hash.Sum(nil)), DurationMS: int64(math.Round(seconds * 1000))}, nil
}
