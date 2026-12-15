// Package audio contains IO-free validators for the isolated D1-T2 experiment.
// A FrameReport is not a production timebase proof or an upload authorization.
package audio

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"regexp"
	"strconv"
)

var ErrTimebase = errors.New("media_timebase_unsupported")
var ErrWAV = errors.New("audio_extraction_failed")

const MaxSamples int64 = 9600000
const MaxProbeBytes = 16 << 20
const MaxWAVBytes = 160 << 20

// FrameReport deliberately has no IdentityZero field: decoded frame evidence
// alone does not establish container edits, codec delay or player semantics.
type FrameReport struct {
	AudioIndex  int
	VideoIndex  int
	SampleCount int64
	VideoFrames int
}

type probe struct {
	Streams []json.RawMessage `json:"streams"`
	Frames  []json.RawMessage `json:"frames"`
}

var rational = regexp.MustCompile(`^[1-9][0-9]{0,9}/[1-9][0-9]{0,9}$`)
var integer = regexp.MustCompile(`^-?(0|[1-9][0-9]*)$`)

// scanJSON bounds nesting and rejects duplicate keys, including escaped keys.
func scanJSON(d *json.Decoder, depth int) error {
	if depth > 8 {
		return ErrTimebase
	}
	v, err := d.Token()
	if err != nil {
		return ErrTimebase
	}
	delim, ok := v.(json.Delim)
	if !ok {
		return nil
	}
	switch delim {
	case '{':
		seen := make(map[string]bool)
		for d.More() {
			v, err := d.Token()
			if err != nil {
				return ErrTimebase
			}
			k, ok := v.(string)
			if !ok || seen[k] {
				return ErrTimebase
			}
			seen[k] = true
			if err := scanJSON(d, depth+1); err != nil {
				return err
			}
		}
	case '[':
		for d.More() {
			if err := scanJSON(d, depth+1); err != nil {
				return err
			}
		}
	default:
		return ErrTimebase
	}
	close, err := d.Token()
	if err != nil {
		return ErrTimebase
	}
	if delim == '{' && close != json.Delim('}') || delim == '[' && close != json.Delim(']') {
		return ErrTimebase
	}
	return nil
}

func parseProbe(body []byte) (probe, error) {
	if len(body) == 0 || len(body) > MaxProbeBytes {
		return probe{}, ErrTimebase
	}
	d := json.NewDecoder(bytes.NewReader(body))
	d.UseNumber()
	if err := scanJSON(d, 0); err != nil {
		return probe{}, err
	}
	if _, err := d.Token(); err != io.EOF {
		return probe{}, ErrTimebase
	}
	// Struct decoding matches field names case-insensitively. Check the exact
	// projected keys first so Streams/Frames cannot bypass the whitelist.
	if _, err := fields(body, "streams", "frames"); err != nil {
		return probe{}, err
	}
	var p probe
	if json.Unmarshal(body, &p) != nil || len(p.Streams) != 1 || len(p.Frames) == 0 {
		return probe{}, ErrTimebase
	}
	return p, nil
}

func fields(raw json.RawMessage, names ...string) (map[string]json.RawMessage, error) {
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil || len(m) != len(names) {
		return nil, ErrTimebase
	}
	for _, name := range names {
		v, ok := m[name]
		if !ok || bytes.Equal(v, []byte("null")) {
			return nil, ErrTimebase
		}
	}
	return m, nil
}
func str(m map[string]json.RawMessage, k string) string {
	var s string
	if json.Unmarshal(m[k], &s) != nil {
		return ""
	}
	return s
}
func num(m map[string]json.RawMessage, k string) (int64, error) {
	s := string(m[k])
	if len(s) > 19 || !integer.MatchString(s) {
		return 0, ErrTimebase
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return 0, ErrTimebase
	}
	return n, nil
}
func ratio(s string) (*big.Rat, error) {
	if !rational.MatchString(s) {
		return nil, ErrTimebase
	}
	r, ok := new(big.Rat).SetString(s)
	if !ok || r.Sign() <= 0 {
		return nil, ErrTimebase
	}
	return r, nil
}
func framePTS(raw json.RawMessage, audio bool, index int64) (int64, int64, error) {
	names := []string{"media_type", "stream_index", "pts", "best_effort_timestamp"}
	kind := "video"
	if audio {
		names = append(names, "nb_samples")
		kind = "audio"
	}
	// Retain the side-data type in the projection. Only the known video SEI
	// annotation is allowed; empty projections must not conceal skip/padding.
	var projected map[string]json.RawMessage
	if json.Unmarshal(raw, &projected) != nil {
		return 0, 0, ErrTimebase
	}
	if side, ok := projected["side_data_list"]; ok {
		var entries []map[string]json.RawMessage
		if json.Unmarshal(side, &entries) != nil || entries == nil || len(entries) > 16 {
			return 0, 0, ErrTimebase
		}
		for _, entry := range entries {
			if audio || len(entry) != 1 || str(entry, "side_data_type") != "H.26[45] User Data Unregistered SEI message" {
				return 0, 0, ErrTimebase
			}
		}
		delete(projected, "side_data_list")
		raw, _ = json.Marshal(projected)
	}
	m, err := fields(raw, names...)
	if err != nil {
		return 0, 0, err
	}
	idx, e1 := num(m, "stream_index")
	pts, e2 := num(m, "pts")
	best, e3 := num(m, "best_effort_timestamp")
	if e1 != nil || e2 != nil || e3 != nil || idx != index || pts < 0 || pts != best || str(m, "media_type") != kind {
		return 0, 0, ErrTimebase
	}
	samples := int64(0)
	if audio {
		samples, err = num(m, "nb_samples")
		if err != nil || samples <= 0 || samples > MaxSamples {
			return 0, 0, ErrTimebase
		}
	}
	return pts, samples, nil
}

// ValidateFrames checks whole decoded audio/video frame sequences using exact
// rational clocks. It never substitutes best-effort timestamps for missing PTS.
func ValidateFrames(audioJSON, videoJSON []byte, sourceDurationUS int64) (FrameReport, error) {
	if sourceDurationUS <= 0 || sourceDurationUS > 600000000 {
		return FrameReport{}, ErrTimebase
	}
	a, err := parseProbe(audioJSON)
	if err != nil {
		return FrameReport{}, err
	}
	v, err := parseProbe(videoJSON)
	if err != nil {
		return FrameReport{}, err
	}
	if len(a.Frames) > int(MaxSamples) || len(v.Frames) > 18000 {
		return FrameReport{}, ErrTimebase
	}
	am, err := fields(a.Streams[0], "index", "codec_type", "codec_name", "time_base", "sample_rate", "channels")
	if err != nil {
		return FrameReport{}, err
	}
	vm, err := fields(v.Streams[0], "index", "codec_type", "codec_name", "time_base", "avg_frame_rate", "has_b_frames")
	if err != nil {
		return FrameReport{}, err
	}
	ai, e1 := num(am, "index")
	vi, e2 := num(vm, "index")
	channels, e3 := num(am, "channels")
	bf, e4 := num(vm, "has_b_frames")
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil || ai < 0 || vi < 0 || ai == vi || ai > 9007199254740991 || vi > 9007199254740991 || channels != 1 || bf != 0 || str(am, "codec_type") != "audio" || str(am, "codec_name") != "pcm_s16le" || str(am, "sample_rate") != "16000" || str(vm, "codec_type") != "video" || str(vm, "codec_name") != "h264" {
		return FrameReport{}, ErrTimebase
	}
	at, err := ratio(str(am, "time_base"))
	if err != nil {
		return FrameReport{}, err
	}
	vt, err := ratio(str(vm, "time_base"))
	if err != nil {
		return FrameReport{}, err
	}
	fps, err := ratio(str(vm, "avg_frame_rate"))
	if err != nil || fps.Cmp(big.NewRat(30, 1)) != 0 {
		return FrameReport{}, ErrTimebase
	}
	var total int64
	for _, raw := range a.Frames {
		pts, n, err := framePTS(raw, true, ai)
		if err != nil {
			return FrameReport{}, err
		}
		actual := new(big.Rat).Mul(big.NewRat(pts, 1), at)
		if actual.Cmp(big.NewRat(total, 16000)) != 0 || total > MaxSamples-n {
			return FrameReport{}, ErrTimebase
		}
		total += n
	}
	for i, raw := range v.Frames {
		pts, _, err := framePTS(raw, false, vi)
		if err != nil {
			return FrameReport{}, err
		}
		actual := new(big.Rat).Mul(big.NewRat(pts, 1), vt)
		if actual.Cmp(big.NewRat(int64(i), 30)) != 0 {
			return FrameReport{}, ErrTimebase
		}
	}
	audioDuration := big.NewRat(total, 16000)
	videoDuration := big.NewRat(int64(len(v.Frames)), 30)
	sourceDuration := big.NewRat(sourceDurationUS, 1000000)
	if audioDuration.Cmp(sourceDuration) > 0 || videoDuration.Cmp(sourceDuration) > 0 || audioDuration.Cmp(videoDuration) > 0 {
		return FrameReport{}, ErrTimebase
	}
	return FrameReport{int(ai), int(vi), total, len(v.Frames)}, nil
}
