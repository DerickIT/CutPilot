// Package media provides isolated adapters for local media tools.
package media

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
)

const (
	defaultMaxStderrBytes = 64 * 1024
	defaultMaxStdoutBytes = 16 * 1024 * 1024
)

// ErrorCode classifies failures from probing without exposing process details to callers.
type ErrorCode string

const (
	ErrorInvalidInput  ErrorCode = "invalid_input"
	ErrorMissingSource ErrorCode = "missing_source"
	ErrorExecutable    ErrorCode = "executable"
	ErrorCancelled     ErrorCode = "cancelled"
	ErrorProcess       ErrorCode = "process"
	ErrorInvalidOutput ErrorCode = "invalid_output"
)

var (
	ErrInvalidInput  = errors.New("invalid probe input")
	ErrMissingSource = errors.New("media source is missing")
	ErrExecutable    = errors.New("ffprobe executable failed")
	ErrCancelled     = errors.New("probe cancelled")
	ErrProcess       = errors.New("ffprobe process failed")
	ErrInvalidOutput = errors.New("invalid ffprobe output")
)

// ProbeError is a typed probe failure. Stderr is already bounded and redacted.
type ProbeError struct {
	Code      ErrorCode
	Err       error
	Stderr    string
	Truncated bool
}

func (e *ProbeError) Error() string {
	if e == nil {
		return "<nil>"
	}
	if e.Stderr == "" {
		return string(e.Code) + ": " + e.Err.Error()
	}
	return string(e.Code) + ": " + e.Err.Error() + ": " + e.Stderr
}

func (e *ProbeError) Unwrap() error { return e.Err }

// ProcessResult is the output collected by a ProcessRunner.
type ProcessResult struct {
	Stdout          []byte
	Stderr          []byte
	StdoutTruncated bool
	StderrTruncated bool
}

// ProcessRunner starts one process with an argument vector. Implementations must
// honor ctx cancellation and must not invoke a shell.
type ProcessRunner interface {
	Run(ctx context.Context, executable string, args []string) (ProcessResult, error)
}

// ExecRunner invokes an executable directly. Its output limits also protect the
// adapter when ffprobe receives a damaged or unexpectedly verbose input.
type ExecRunner struct {
	MaxStdoutBytes int
	MaxStderrBytes int
}

func (r ExecRunner) Run(ctx context.Context, executable string, args []string) (ProcessResult, error) {
	cmd := exec.CommandContext(ctx, executable, args...)
	var stdout, stderr boundedBuffer
	stdout.limit = limitOrDefault(r.MaxStdoutBytes, defaultMaxStdoutBytes)
	stderr.limit = limitOrDefault(r.MaxStderrBytes, defaultMaxStderrBytes)
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	return ProcessResult{Stdout: stdout.Bytes(), Stderr: stderr.Bytes(), StdoutTruncated: stdout.truncated, StderrTruncated: stderr.truncated}, err
}

// ProbeConfig configures a ProbeService. ExecutablePath is required unless a
// request supplies one. A custom Runner is useful for tests and process policy.
type ProbeConfig struct {
	ExecutablePath string
	Runner         ProcessRunner
	MaxStderrBytes int
	MaxStdoutBytes int
}

// ProbeRequest identifies one source file. ExecutablePath overrides the service
// default when non-empty, which supports bundled per-installation tool paths.
type ProbeRequest struct {
	ExecutablePath string
	MediaPath      string
}

// ProbeService runs ffprobe and decodes only the stable metadata needed by the
// import pipeline. It does not normalize source timestamps.
type ProbeService struct {
	runner          ProcessRunner
	executablePath  string
	maxStderrBytes  int
	maxStdoutBytes  int
	checkSourcePath bool
}

// NewProbeService validates configuration and creates a probe service.
func NewProbeService(cfg ProbeConfig) (*ProbeService, error) {
	executable := cfg.ExecutablePath
	if strings.TrimSpace(executable) == "" && cfg.Runner == nil {
		return nil, &ProbeError{Code: ErrorInvalidInput, Err: fmt.Errorf("%w: executable path is empty", ErrInvalidInput)}
	}
	maxStderr := limitOrDefault(cfg.MaxStderrBytes, defaultMaxStderrBytes)
	maxStdout := limitOrDefault(cfg.MaxStdoutBytes, defaultMaxStdoutBytes)
	runner := cfg.Runner
	checkSource := false
	if runner == nil {
		runner = ExecRunner{MaxStdoutBytes: maxStdout, MaxStderrBytes: maxStderr}
		checkSource = true
	}
	return &ProbeService{
		runner: runner, executablePath: executable,
		maxStderrBytes: maxStderr, maxStdoutBytes: maxStdout,
		checkSourcePath: checkSource,
	}, nil
}

// Probe invokes ffprobe with the legacy detailed argument vector and validates its machine output.
func (s *ProbeService) Probe(ctx context.Context, req ProbeRequest) (ProbeResult, error) {
	return s.probe(ctx, req, true)
}

// ProbeBasic invokes ffprobe with the bounded C1 argument vector. It returns only
// stream and format metadata; packet data is neither requested nor projected.
func (s *ProbeService) ProbeBasic(ctx context.Context, req ProbeRequest) (ProbeResult, error) {
	result, err := s.probe(ctx, req, false)
	if err != nil {
		return ProbeResult{}, err
	}
	if err := validateBasicProbeResult(result); err != nil {
		return ProbeResult{}, &ProbeError{Code: ErrorInvalidOutput, Err: fmt.Errorf("%w: %v", ErrInvalidOutput, err), Stderr: result.Stderr, Truncated: result.StderrTruncated}
	}
	return result, nil
}

// ProbeForAsset validates metadata for one imported asset kind. Unlike the
// recording-alignment probe, video-only and audio-only assets are both valid.
func (s *ProbeService) ProbeForAsset(ctx context.Context, req ProbeRequest, kind string) (ProbeResult, error) {
	result, err := s.probe(ctx, req, false)
	if err != nil {
		return ProbeResult{}, err
	}
	if result.DurationUS <= 0 || result.Format.FormatName == "" {
		return ProbeResult{}, &ProbeError{Code: ErrorInvalidOutput, Err: fmt.Errorf("%w: duration and format are required", ErrInvalidOutput), Stderr: result.Stderr, Truncated: result.StderrTruncated}
	}
	found := false
	for _, stream := range result.Streams {
		switch kind {
		case "video":
			found = found || (stream.CodecType == "video" && stream.CodecName != "" && stream.Width > 0 && stream.Height > 0)
		case "audio":
			found = found || (stream.CodecType == "audio" && stream.CodecName != "")
		default:
			return ProbeResult{}, invalidInput("unsupported asset kind")
		}
	}
	if !found {
		return ProbeResult{}, &ProbeError{Code: ErrorInvalidOutput, Err: fmt.Errorf("%w: required %s stream is missing", ErrInvalidOutput, kind), Stderr: result.Stderr, Truncated: result.StderrTruncated}
	}
	return result, nil
}

func (s *ProbeService) probe(ctx context.Context, req ProbeRequest, includePackets bool) (ProbeResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return ProbeResult{}, cancelledError(err)
	}
	if s == nil || s.runner == nil {
		return ProbeResult{}, invalidInput("probe service is nil")
	}
	mediaPath := req.MediaPath
	if mediaPath == "" {
		return ProbeResult{}, invalidInput("media path is empty")
	}
	executable := req.ExecutablePath
	if strings.TrimSpace(executable) == "" {
		executable = s.executablePath
	}
	if executable == "" {
		return ProbeResult{}, invalidInput("executable path is empty")
	}
	if s.checkSourcePath {
		info, err := os.Stat(mediaPath)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return ProbeResult{}, &ProbeError{Code: ErrorMissingSource, Err: fmt.Errorf("%w: source is unavailable", ErrMissingSource)}
			}
			return ProbeResult{}, &ProbeError{Code: ErrorInvalidInput, Err: fmt.Errorf("%w: source is unavailable", ErrInvalidInput)}
		}
		if info.IsDir() {
			return ProbeResult{}, &ProbeError{Code: ErrorInvalidInput, Err: fmt.Errorf("%w: media path is a directory", ErrInvalidInput)}
		}
	}

	args := []string{"-v", "error", "-show_streams", "-show_format"}
	if includePackets {
		args = append(args, "-show_packets")
	}
	args = append(args, "-of", "json", "-i", mediaPath)
	result, err := s.runner.Run(ctx, executable, args)
	stderr, truncated := sanitizeStderr(result.Stderr, mediaPath, executable, s.maxStderrBytes)
	truncated = truncated || result.StderrTruncated
	if ctxErr := ctx.Err(); ctxErr != nil {
		return ProbeResult{}, &ProbeError{Code: ErrorCancelled, Err: fmt.Errorf("%w: %v", ErrCancelled, ctxErr), Stderr: stderr, Truncated: truncated}
	}
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return ProbeResult{}, &ProbeError{Code: ErrorCancelled, Err: fmt.Errorf("%w: %v", ErrCancelled, err), Stderr: stderr, Truncated: truncated}
		}
		code, base := classifyProcessError(err, stderr)
		return ProbeResult{}, &ProbeError{Code: code, Err: base, Stderr: stderr, Truncated: truncated}
	}
	if result.StdoutTruncated || len(result.Stdout) == 0 || len(result.Stdout) > s.maxStdoutBytes {
		return ProbeResult{}, &ProbeError{Code: ErrorInvalidOutput, Err: fmt.Errorf("%w: stdout is empty or exceeds limit", ErrInvalidOutput), Stderr: stderr, Truncated: truncated}
	}
	var parsed ProbeResult
	if includePackets {
		parsed, err = decodeProbe(result.Stdout)
	} else {
		parsed, err = decodeBasicProbe(result.Stdout)
	}
	if err != nil {
		return ProbeResult{}, &ProbeError{Code: ErrorInvalidOutput, Err: fmt.Errorf("%w: %v", ErrInvalidOutput, err), Stderr: stderr, Truncated: truncated}
	}
	parsed.Stderr = stderr
	parsed.StderrTruncated = truncated
	return parsed, nil
}

func validateBasicProbeResult(result ProbeResult) error {
	if result.DurationUS <= 0 || result.Format.FormatName == "" {
		return errors.New("duration and format are required")
	}
	hasVideo, hasAudio := false, false
	for _, stream := range result.Streams {
		switch stream.CodecType {
		case "video":
			hasVideo = true
			if stream.CodecName == "" || stream.Width <= 0 || stream.Height <= 0 {
				return errors.New("video stream has invalid codec or dimensions")
			}
		case "audio":
			hasAudio = true
			if stream.CodecName == "" {
				return errors.New("audio stream has no codec")
			}
		}
	}
	if !hasVideo || !hasAudio {
		return errors.New("both video and audio streams are required")
	}
	return nil
}

func classifyProcessError(err error, stderr string) (ErrorCode, error) {
	if errors.Is(err, os.ErrNotExist) {
		return ErrorExecutable, ErrExecutable
	}
	lowerErr := strings.ToLower(err.Error())
	if strings.Contains(lowerErr, "executable not found") || strings.Contains(lowerErr, "executable file not found") {
		return ErrorExecutable, ErrExecutable
	}
	lower := strings.ToLower(stderr + " " + lowerErr)
	if strings.Contains(lower, "no such file") || strings.Contains(lower, "does not exist") || strings.Contains(lower, "cannot find the path") {
		return ErrorMissingSource, ErrMissingSource
	}
	return ErrorProcess, ErrProcess
}

func invalidInput(detail string) error {
	return &ProbeError{Code: ErrorInvalidInput, Err: fmt.Errorf("%w: %s", ErrInvalidInput, detail)}
}

func cancelledError(err error) error {
	return &ProbeError{Code: ErrorCancelled, Err: fmt.Errorf("%w: %v", ErrCancelled, err)}
}

func limitOrDefault(value, fallback int) int {
	if value <= 0 {
		return fallback
	}
	return value
}

type boundedBuffer struct {
	data      []byte
	limit     int
	truncated bool
}

func (b *boundedBuffer) Write(p []byte) (int, error) {
	if b.limit <= 0 {
		return len(p), nil
	}
	if len(p) > b.limit {
		b.truncated = true
		b.data = append(b.data[:0], p[len(p)-b.limit:]...)
		return len(p), nil
	}
	if len(b.data)+len(p) > b.limit {
		b.truncated = true
		drop := len(b.data) + len(p) - b.limit
		copy(b.data, b.data[drop:])
		b.data = b.data[:len(b.data)-drop]
	}
	b.data = append(b.data, p...)
	return len(p), nil
}

func (b *boundedBuffer) Bytes() []byte { return append([]byte(nil), b.data...) }

var secretPattern = regexp.MustCompile(`(?i)(password|passwd|token|secret|api[_-]?key)(\s*[:=]\s*)([^\s,;]+)`)

func sanitizeStderr(stderr []byte, mediaPath, executable string, max int) (string, bool) {
	max = limitOrDefault(max, defaultMaxStderrBytes)
	text := string(stderr)
	for _, path := range []string{mediaPath, executable} {
		if path != "" {
			text = strings.ReplaceAll(text, path, "[REDACTED_PATH]")
		}
	}
	text = secretPattern.ReplaceAllString(text, `${1}${2}[REDACTED]`)
	redacted := []byte(text)
	truncated := len(redacted) > max
	if truncated {
		redacted = redacted[len(redacted)-max:]
	}
	return string(redacted), truncated
}

// Rational is an unnormalized ffprobe time base. Keeping numerator and
// denominator as reported retains source metadata exactly.
type Rational struct {
	Num int64
	Den int64
}

// Timestamp is a source timestamp with both exact ffprobe text and a convenient
// integer microsecond conversion. Raw is authoritative when sub-microsecond
// precision matters.
type Timestamp struct {
	Microseconds int64
	Raw          string
}

// PacketTimestamp retains packet PTS/DTS order, including negative and
// discontinuous values. Missing fields are represented by their Has* flags.
type PacketTimestamp struct {
	StreamIndex     int
	PTS             int64
	HasPTS          bool
	DTS             int64
	HasDTS          bool
	Duration        int64
	HasDuration     bool
	PTSTime         Timestamp
	HasPTSTime      bool
	DTSTime         Timestamp
	HasDTSTime      bool
	DurationTime    Timestamp
	HasDurationTime bool
}

type StreamMetadata struct {
	Index        int
	CodecType    string
	CodecName    string
	Width        int
	Height       int
	TimeBase     Rational
	HasTimeBase  bool
	Duration     Timestamp
	HasDuration  bool
	StartTime    Timestamp
	HasStartTime bool
	Rotation     int
	HasRotation  bool
}

type FormatMetadata struct {
	Duration     Timestamp
	HasDuration  bool
	StartTime    Timestamp
	HasStartTime bool
	FormatName   string
}

type ProbeResult struct {
	DurationUS      int64
	Format          FormatMetadata
	Streams         []StreamMetadata
	Packets         []PacketTimestamp
	Stderr          string
	StderrTruncated bool
}

type rawProbe struct {
	Streams []rawStream `json:"streams"`
	Format  rawFormat   `json:"format"`
	Packets []rawPacket `json:"packets"`
}

type rawStream struct {
	Index        int               `json:"index"`
	CodecType    string            `json:"codec_type"`
	CodecName    string            `json:"codec_name"`
	Width        int               `json:"width"`
	Height       int               `json:"height"`
	TimeBase     string            `json:"time_base"`
	Duration     json.RawMessage   `json:"duration"`
	StartTime    json.RawMessage   `json:"start_time"`
	Tags         map[string]string `json:"tags"`
	SideDataList []rawSideData     `json:"side_data_list"`
}

type rawSideData struct {
	Type     string          `json:"side_data_type"`
	Rotation json.RawMessage `json:"rotation"`
}

type rawFormat struct {
	Duration   json.RawMessage `json:"duration"`
	StartTime  json.RawMessage `json:"start_time"`
	FormatName string          `json:"format_name"`
}

type rawPacket struct {
	StreamIndex  int             `json:"stream_index"`
	PTS          json.RawMessage `json:"pts"`
	DTS          json.RawMessage `json:"dts"`
	Duration     json.RawMessage `json:"duration"`
	PTSTime      json.RawMessage `json:"pts_time"`
	DTSTime      json.RawMessage `json:"dts_time"`
	DurationTime json.RawMessage `json:"duration_time"`
}

func decodeBasicProbe(data []byte) (ProbeResult, error) {
	var raw rawProbe
	dec := json.NewDecoder(bytes.NewReader(data))
	if err := dec.Decode(&raw); err != nil {
		return ProbeResult{}, err
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		if err == nil {
			return ProbeResult{}, errors.New("trailing JSON data")
		}
		return ProbeResult{}, fmt.Errorf("trailing data: %w", err)
	}
	if len(raw.Streams) == 0 || raw.Format.FormatName == "" {
		return ProbeResult{}, errors.New("streams and format are required")
	}
	format := FormatMetadata{FormatName: raw.Format.FormatName}
	var err error
	if format.Duration, format.HasDuration, err = parseTimestampField(raw.Format.Duration, "format.duration"); err != nil {
		return ProbeResult{}, err
	}
	if !format.HasDuration || format.Duration.Microseconds <= 0 {
		return ProbeResult{}, errors.New("format.duration must be positive")
	}
	if format.StartTime, format.HasStartTime, err = parseTimestampField(raw.Format.StartTime, "format.start_time"); err != nil {
		return ProbeResult{}, err
	}
	result := ProbeResult{DurationUS: format.Duration.Microseconds, Format: format, Streams: make([]StreamMetadata, 0, len(raw.Streams))}
	for i, stream := range raw.Streams {
		if stream.CodecType != "video" && stream.CodecType != "audio" {
			continue
		}
		if stream.CodecName == "" {
			return ProbeResult{}, fmt.Errorf("stream %d codec is required", i)
		}
		meta := StreamMetadata{Index: stream.Index, CodecType: stream.CodecType, CodecName: stream.CodecName, Width: stream.Width, Height: stream.Height}
		if stream.CodecType == "video" && (stream.Width <= 0 || stream.Height <= 0) {
			return ProbeResult{}, fmt.Errorf("video stream %d dimensions are invalid", i)
		}
		if stream.TimeBase != "" {
			meta.TimeBase, err = parseRational(stream.TimeBase)
			if err != nil {
				return ProbeResult{}, fmt.Errorf("stream %d time_base: %w", i, err)
			}
			meta.HasTimeBase = true
		}
		if stream.Duration != nil {
			if meta.Duration, meta.HasDuration, err = parseTimestampField(stream.Duration, fmt.Sprintf("stream %d duration", i)); err != nil {
				return ProbeResult{}, err
			}
		}
		if stream.StartTime != nil {
			if meta.StartTime, meta.HasStartTime, err = parseTimestampField(stream.StartTime, fmt.Sprintf("stream %d start_time", i)); err != nil {
				return ProbeResult{}, err
			}
		}
		if rotation, ok, parseErr := streamRotation(stream); parseErr != nil {
			return ProbeResult{}, fmt.Errorf("stream %d rotation: %w", i, parseErr)
		} else if ok {
			meta.Rotation, meta.HasRotation = rotation, true
		}
		result.Streams = append(result.Streams, meta)
	}
	return result, nil
}

func decodeProbe(data []byte) (ProbeResult, error) {
	var raw rawProbe
	dec := json.NewDecoder(bytes.NewReader(data))
	if err := dec.Decode(&raw); err != nil {
		return ProbeResult{}, err
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		if err == nil {
			return ProbeResult{}, errors.New("trailing JSON data")
		}
		return ProbeResult{}, fmt.Errorf("trailing data: %w", err)
	}
	if len(raw.Streams) == 0 {
		return ProbeResult{}, errors.New("no streams")
	}
	hasVideo := false
	for _, stream := range raw.Streams {
		if stream.CodecType == "video" {
			hasVideo = true
			break
		}
	}
	if !hasVideo {
		return ProbeResult{}, errors.New("no video stream")
	}
	format := FormatMetadata{FormatName: raw.Format.FormatName}
	var err error
	if format.Duration, format.HasDuration, err = parseTimestampField(raw.Format.Duration, "format.duration"); err != nil {
		return ProbeResult{}, err
	}
	if !format.HasDuration || format.Duration.Microseconds <= 0 {
		return ProbeResult{}, errors.New("format.duration must be positive")
	}
	if format.StartTime, format.HasStartTime, err = parseTimestampField(raw.Format.StartTime, "format.start_time"); err != nil {
		return ProbeResult{}, err
	}
	result := ProbeResult{DurationUS: format.Duration.Microseconds, Format: format}
	result.Streams = make([]StreamMetadata, 0, len(raw.Streams))
	for i, stream := range raw.Streams {
		meta := StreamMetadata{Index: stream.Index, CodecType: stream.CodecType, CodecName: stream.CodecName, Width: stream.Width, Height: stream.Height}
		if meta.Index == 0 && i != 0 {
			meta.Index = i
		}
		if stream.TimeBase != "" {
			meta.TimeBase, err = parseRational(stream.TimeBase)
			if err != nil {
				return ProbeResult{}, fmt.Errorf("stream %d time_base: %w", i, err)
			}
			meta.HasTimeBase = true
		}
		if !meta.HasTimeBase {
			return ProbeResult{}, fmt.Errorf("stream %d has no time_base", i)
		}
		if meta.Duration, meta.HasDuration, err = parseTimestampField(stream.Duration, fmt.Sprintf("stream %d duration", i)); err != nil {
			return ProbeResult{}, err
		}
		if meta.StartTime, meta.HasStartTime, err = parseTimestampField(stream.StartTime, fmt.Sprintf("stream %d start_time", i)); err != nil {
			return ProbeResult{}, err
		}
		if rotation, ok, parseErr := streamRotation(stream); parseErr != nil {
			return ProbeResult{}, fmt.Errorf("stream %d rotation: %w", i, parseErr)
		} else if ok {
			meta.Rotation, meta.HasRotation = rotation, true
		}
		result.Streams = append(result.Streams, meta)
	}
	result.Packets, err = parsePackets(raw.Packets)
	if err != nil {
		return ProbeResult{}, err
	}
	return result, nil
}

func parseRational(value string) (Rational, error) {
	parts := strings.Split(value, "/")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return Rational{}, errors.New("invalid rational")
	}
	num, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return Rational{}, errors.New("invalid rational numerator")
	}
	den, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || den == 0 {
		return Rational{}, errors.New("invalid rational denominator")
	}
	return Rational{Num: num, Den: den}, nil
}

func streamRotation(stream rawStream) (int, bool, error) {
	if raw, ok := stream.Tags["rotate"]; ok {
		value, err := strconv.Atoi(strings.TrimSpace(raw))
		if err != nil {
			return 0, false, err
		}
		return value, true, nil
	}
	for _, side := range stream.SideDataList {
		if len(side.Rotation) > 0 {
			value, ok, err := parseIntegerField(side.Rotation)
			if err != nil {
				return 0, false, err
			}
			if ok {
				return int(value), true, nil
			}

		}
	}
	return 0, false, nil
}

func parseIntField(raw json.RawMessage) (int64, bool, error) {
	return parseIntegerField(raw)
}

func parsePackets(raw []rawPacket) ([]PacketTimestamp, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	packets := make([]PacketTimestamp, 0, len(raw))
	for i, packet := range raw {
		item := PacketTimestamp{StreamIndex: packet.StreamIndex}
		var err error
		if item.PTS, item.HasPTS, err = parseIntField(packet.PTS); err != nil {
			return nil, fmt.Errorf("packet %d pts: %w", i, err)
		}
		if item.DTS, item.HasDTS, err = parseIntField(packet.DTS); err != nil {
			return nil, fmt.Errorf("packet %d dts: %w", i, err)
		}
		if item.Duration, item.HasDuration, err = parseIntField(packet.Duration); err != nil {
			return nil, fmt.Errorf("packet %d duration: %w", i, err)
		}
		if item.PTSTime, item.HasPTSTime, err = parseTimestampField(packet.PTSTime, fmt.Sprintf("packet %d pts_time", i)); err != nil {
			return nil, err
		}
		if item.DTSTime, item.HasDTSTime, err = parseTimestampField(packet.DTSTime, fmt.Sprintf("packet %d dts_time", i)); err != nil {
			return nil, err
		}
		if item.DurationTime, item.HasDurationTime, err = parseTimestampField(packet.DurationTime, fmt.Sprintf("packet %d duration_time", i)); err != nil {
			return nil, err
		}
		packets = append(packets, item)
	}
	return packets, nil
}

func parseIntegerField(raw json.RawMessage) (int64, bool, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return 0, false, nil
	}
	var text string
	if raw[0] == '"' {
		if err := json.Unmarshal(raw, &text); err != nil {
			return 0, false, err
		}
	} else {
		text = string(raw)
	}
	value, err := strconv.ParseInt(strings.TrimSpace(text), 10, 64)
	if err != nil {
		return 0, false, err
	}
	return value, true, nil
}

func parseTimestampField(raw json.RawMessage, name string) (Timestamp, bool, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return Timestamp{}, false, nil
	}
	var text string
	if raw[0] == '"' {
		if err := json.Unmarshal(raw, &text); err != nil {
			return Timestamp{}, false, fmt.Errorf("%s: %w", name, err)
		}
	} else {
		text = string(raw)
	}
	microseconds, err := timestampToUS(text)
	if err != nil {
		return Timestamp{}, false, fmt.Errorf("%s: %w", name, err)
	}
	return Timestamp{Microseconds: microseconds, Raw: text}, true, nil
}

func timestampToUS(value string) (int64, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0, errors.New("empty timestamp")
	}
	sign := 1
	if value[0] == '-' || value[0] == '+' {
		if value[0] == '-' {
			sign = -1
		}
		value = value[1:]
	}
	if value == "" {
		return 0, errors.New("invalid timestamp")
	}
	exponent := 0
	if index := strings.IndexAny(value, "eE"); index >= 0 {
		parsed, err := strconv.Atoi(value[index+1:])
		if err != nil {
			return 0, errors.New("invalid timestamp exponent")
		}
		exponent = parsed
		value = value[:index]
	}
	parts := strings.Split(value, ".")
	if len(parts) > 2 || (parts[0] == "" && (len(parts) == 1 || parts[1] == "")) {
		return 0, errors.New("invalid timestamp")
	}
	whole, fraction := parts[0], ""
	if len(parts) == 2 {
		fraction = parts[1]
	}
	if whole == "" {
		whole = "0"
	}
	if !allDigits(whole) || !allDigits(fraction) {
		return 0, errors.New("invalid timestamp")
	}
	digits := whole + fraction
	numerator := new(big.Int)
	if _, ok := numerator.SetString(digits, 10); !ok {
		return 0, errors.New("invalid timestamp")
	}
	power := exponent - len(fraction) + 6
	denominator := big.NewInt(1)
	if power >= 0 {
		numerator.Mul(numerator, new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(power)), nil))
	} else {
		denominator.Exp(big.NewInt(10), big.NewInt(int64(-power)), nil)
	}
	if sign < 0 {
		numerator.Neg(numerator)
	}
	quotient := new(big.Int).Quo(numerator, denominator)
	if !quotient.IsInt64() {
		return 0, errors.New("timestamp overflows int64 microseconds")
	}
	return quotient.Int64(), nil
}

func allDigits(value string) bool {
	for _, char := range value {
		if char < '0' || char > '9' {
			return false
		}
	}
	return true
}
