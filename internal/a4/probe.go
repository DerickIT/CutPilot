package a4

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"strconv"
	"strings"
)

const maxProbeBytes = 1024 * 1024

type strictMetadata struct {
	Streams []strictStream `json:"streams"`
	Format  struct {
		Name     string            `json:"format_name"`
		Duration string            `json:"duration"`
		Tags     map[string]string `json:"tags"`
	} `json:"format"`
	durationUS int64
}
type strictStream struct {
	Type         string `json:"codec_type"`
	Codec        string `json:"codec_name"`
	Width        int    `json:"width"`
	Height       int    `json:"height"`
	PixFmt       string `json:"pix_fmt"`
	AvgFrameRate string `json:"avg_frame_rate"`
	RFrameRate   string `json:"r_frame_rate"`
	SampleRate   string `json:"sample_rate"`
	Channels     int    `json:"channels"`
	Duration     string `json:"duration"`
}

func (r Renderer) strictProbe(ctx context.Context, path string) (strictMetadata, error) {
	result, runErr := r.Runner.Run(ctx, r.FFprobePath, []string{"-v", "error", "-protocol_whitelist", "file", "-show_streams", "-show_format", "-of", "json", "-i", path})
	if ctx.Err() != nil {
		return strictMetadata{}, ctx.Err()
	}
	if runErr != nil {
		return strictMetadata{}, errors.New("A4 probe process failed")
	}
	if result.StdoutTruncated || len(result.Stdout) == 0 || len(result.Stdout) > maxProbeBytes {
		return strictMetadata{}, errors.New("A4 probe output exceeds bounds or is empty")
	}
	var got strictMetadata
	dec := json.NewDecoder(bytes.NewReader(result.Stdout))
	if dec.Decode(&got) != nil {
		return strictMetadata{}, errors.New("invalid A4 probe JSON")
	}
	var extra any
	if dec.Decode(&extra) != io.EOF {
		return strictMetadata{}, errors.New("trailing A4 probe data")
	}
	duration, err := durationUS(got.Format.Duration)
	if err != nil {
		return strictMetadata{}, err
	}
	got.durationUS = duration
	if got.Format.Name == "" || len(got.Streams) != 2 {
		return strictMetadata{}, errors.New("A4 media requires exactly two streams")
	}
	v, a := 0, 0
	for _, s := range got.Streams {
		switch s.Type {
		case "video":
			v++
		case "audio":
			a++
		default:
			return strictMetadata{}, errors.New("A4 media contains an unsupported stream")
		}
	}
	if v != 1 || a != 1 {
		return strictMetadata{}, errors.New("A4 media requires one video and one audio stream")
	}
	return got, nil
}
func durationUS(s string) (int64, error) {
	// ffprobe decimal/rational values must be finite and bounded before parsing.
	if len(s) == 0 || len(s) > 32 {
		return 0, errors.New("invalid A4 duration")
	}
	for _, c := range s {
		if (c < '0' || c > '9') && c != '.' {
			return 0, errors.New("invalid A4 duration")
		}
	}
	r, ok := new(big.Rat).SetString(s)
	if !ok || r.Sign() <= 0 {
		return 0, errors.New("invalid A4 duration")
	}
	r.Mul(r, big.NewRat(1_000_000, 1))
	q := new(big.Int).Quo(r.Num(), r.Denom())
	if !q.IsInt64() || q.Int64() > 2*MaxSourceDurationUS {
		return 0, errors.New("A4 duration is out of bounds")
	}
	return q.Int64(), nil
}
func frameRate30(s string) bool {
	parts := strings.Split(s, "/")
	if len(parts) != 2 {
		return false
	}
	n, e1 := strconv.ParseInt(parts[0], 10, 32)
	d, e2 := strconv.ParseInt(parts[1], 10, 32)
	return e1 == nil && e2 == nil && d > 0 && n == FPS*d
}
func validateSource(m strictMetadata, duration int64) error {
	if abs(m.durationUS-duration) > 1_000_000/FPS {
		return errors.New("synthetic source duration mismatch")
	}
	for _, s := range m.Streams {
		if s.Type == "video" && (!frameRate30(s.AvgFrameRate) || !frameRate30(s.RFrameRate)) {
			return errors.New("A4 source must be CFR 30fps")
		}
		if s.Type == "audio" && (s.SampleRate != "48000" || s.Channels != 2) {
			return errors.New("A4 source audio must be 48k stereo")
		}
	}
	return nil
}
func (r Renderer) validateOutput(ctx context.Context, path string, expected int64, width, height int) error {
	got, err := r.strictProbe(ctx, path)
	if err != nil {
		return err
	}
	mp4 := false
	for _, f := range strings.Split(got.Format.Name, ",") {
		mp4 = mp4 || f == "mp4"
	}
	if !mp4 {
		return errors.New("A4 output is not an MP4 container")
	}
	if abs(got.durationUS-expected) > 1_000_000/FPS {
		return errors.New("A4 output duration exceeds one-frame tolerance")
	}
	for _, s := range got.Streams {
		if s.Type == "video" && (s.Codec != "h264" || s.Width != width || s.Height != height || s.PixFmt != "yuv420p" || !frameRate30(s.AvgFrameRate) || !frameRate30(s.RFrameRate)) {
			return errors.New("A4 video output profile mismatch")
		}
		if s.Type == "audio" && (s.Codec != "aac" || s.SampleRate != "48000" || s.Channels != 2) {
			return errors.New("A4 audio output profile mismatch")
		}
		if s.Duration != "" {
			d, err := durationUS(s.Duration)
			if err != nil || abs(d-expected) > 1_000_000/FPS {
				return errors.New("A4 output stream duration exceeds one-frame tolerance")
			}
		} else {
			return errors.New("A4 output stream duration is missing")
		}
	}
	return nil
}
func abs(n int64) int64 {
	if n < 0 {
		return -n
	}
	return n
}
