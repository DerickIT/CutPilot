// Package a4 is an isolated synthetic-media rendering spike, not a production API.
package a4

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"example.com/cutpilot/internal/media"
)

const (
	Width                     = 1280
	Height                    = 720
	FPS                       = 30
	PreviewWidth              = 640
	PreviewHeight             = 360
	PreviewWindowUS     int64 = 5_000_000
	OutputAudioRate           = 48000
	OutputAudioChannels       = 2
	MaxCardTextBytes          = 256
	MaxCardLines              = 4
	MaxLineRunes              = 64
	MaxSourceDurationUS int64 = 3_600_000_000
	RenderTimeout             = 2 * time.Minute
	FixedFontPath             = "C:/Windows/Fonts/msyh.ttc"
	SyntheticDurationUS int64 = 8_000_000
)

type Range struct {
	StartUS int64 `json:"start_us"`
	EndUS   int64 `json:"end_us"`
}
type Segment struct {
	Source Range `json:"source"`
}
type Plan struct {
	SourcePath       string    `json:"source_path"`
	SourceDurationUS int64     `json:"source_duration_us"`
	Segments         []Segment `json:"segments"`
	CardText         string    `json:"card_text"`
	CardDisplay      Range     `json:"card_display"`
}
type Outputs struct {
	FullMP4, PreviewMP4                           string
	PlanDigest, FullPlanDigest, PreviewPlanDigest string
	PreviewWindow                                 Range
}
type Renderer struct {
	FFmpegPath, FFprobePath string
	Runner                  media.ProcessRunner
	fontPath                string
}

func (r Renderer) configured() error {
	if r.Runner == nil || strings.TrimSpace(r.FFmpegPath) == "" || strings.TrimSpace(r.FFprobePath) == "" {
		return errors.New("A4 renderer is not configured")
	}
	return nil
}
func (r Renderer) Render(ctx context.Context, w *Workspace, p Plan, preview Range) (out Outputs, err error) {
	if ctx == nil || w == nil {
		return Outputs{}, errors.New("A4 context and workspace are required")
	}
	ctx, cancel := context.WithTimeout(ctx, RenderTimeout)
	defer cancel()
	if err = ctx.Err(); err != nil {
		return
	}
	if err = r.configured(); err != nil {
		return
	}
	p.Segments = append([]Segment(nil), p.Segments...)
	duration, err := validatePlan(p)
	if err != nil {
		return
	}
	if err = validatePreview(preview, duration); err != nil {
		return
	}
	if err = w.checkSource(p.SourcePath); err != nil {
		return
	}
	font := r.fontPath
	if font == "" {
		font = FixedFontPath
	}
	st, e := os.Stat(font)
	if e != nil || !st.Mode().IsRegular() || st.Size() == 0 {
		return Outputs{}, errors.New("required fixed A4 font is unavailable")
	}
	source, err := r.strictProbe(ctx, p.SourcePath)
	if err != nil {
		return
	}
	if err = validateSource(source, p.SourceDurationUS); err != nil {
		return
	}
	dir, err := os.MkdirTemp(w.root, "render-")
	if err != nil {
		return Outputs{}, errors.New("cannot create render isolation directory")
	}
	defer func() {
		if err != nil {
			out = Outputs{}
			if cleanup := removeTree(dir); cleanup != nil {
				err = errors.Join(err, cleanup)
			}
		}
	}()
	srt, err := writeExclusive(dir, "card-*.srt", []byte(cardSRT(p)))
	if err != nil {
		return
	}
	digest, err := planDigest(p)
	if err != nil {
		return
	}
	fullStage, previewStage := filepath.Join(dir, "full-stage.mp4"), filepath.Join(dir, "preview-stage.mp4")
	if err = r.renderOne(ctx, p, srt, font, fullStage, Range{0, duration}, false, digest); err != nil {
		return
	}
	if err = r.validateOutput(ctx, fullStage, duration, Width, Height); err != nil {
		return
	}
	if err = r.renderOne(ctx, p, srt, font, previewStage, preview, true, digest); err != nil {
		return
	}
	if err = r.validateOutput(ctx, previewStage, preview.EndUS-preview.StartUS, PreviewWidth, PreviewHeight); err != nil {
		return
	}
	full, err := publishExclusive(fullStage, dir, "full-*.mp4")
	if err != nil {
		return
	}
	short, err := publishExclusive(previewStage, dir, "preview-*.mp4")
	if err != nil {
		return
	}
	if err = removeFiles(srt, fullStage, previewStage); err != nil {
		return
	}
	if err = ctx.Err(); err != nil {
		return
	}
	return Outputs{FullMP4: full, PreviewMP4: short, PlanDigest: digest, FullPlanDigest: digest, PreviewPlanDigest: digest, PreviewWindow: preview}, nil
}
func validatePlan(p Plan) (int64, error) {
	if strings.TrimSpace(p.SourcePath) == "" || p.SourceDurationUS <= 0 || p.SourceDurationUS > MaxSourceDurationUS {
		return 0, errors.New("invalid source reference or duration")
	}
	if len(p.Segments) < 1 || len(p.Segments) > 2 {
		return 0, errors.New("plan must contain one or two ordered segments")
	}
	var total int64
	for _, s := range p.Segments {
		if s.Source.StartUS < 0 || s.Source.EndUS <= s.Source.StartUS || s.Source.EndUS > p.SourceDurationUS {
			return 0, errors.New("invalid half-open source range")
		}
		if nearestTick(s.Source.EndUS, FPS) <= nearestTick(s.Source.StartUS, FPS) || nearestTick(s.Source.EndUS, OutputAudioRate) <= nearestTick(s.Source.StartUS, OutputAudioRate) {
			return 0, errors.New("source range is empty after frame/sample mapping")
		}
		total += s.Source.EndUS - s.Source.StartUS
	}
	if !safeText(p.CardText) {
		return 0, errors.New("invalid plain card text")
	}
	if p.CardDisplay.StartUS < 0 || p.CardDisplay.EndUS <= p.CardDisplay.StartUS || p.CardDisplay.EndUS > total || nearestTick(p.CardDisplay.StartUS, FPS) >= nearestTick(p.CardDisplay.EndUS, FPS) {
		return 0, errors.New("invalid half-open card interval")
	}
	return total, nil
}
func validatePreview(p Range, total int64) error {
	if p.StartUS < 0 || p.EndUS <= p.StartUS || p.EndUS > total || p.EndUS-p.StartUS > PreviewWindowUS || nearestTick(p.EndUS, FPS) <= nearestTick(p.StartUS, FPS) {
		return errors.New("invalid half-open preview window")
	}
	return nil
}
func safeText(s string) bool {
	if !utf8.ValidString(s) || len(s) > MaxCardTextBytes || strings.TrimSpace(s) == "" {
		return false
	}
	lines := strings.Split(s, "\n")
	if len(lines) > MaxCardLines {
		return false
	}
	for _, line := range lines {
		if utf8.RuneCountInString(line) > MaxLineRunes {
			return false
		}
		for _, c := range line {
			if c < 0x20 {
				return false
			}
		}
	}
	return true
}
func planDigest(p Plan) (string, error) {
	data, err := json.Marshal(struct {
		SchemaVersion int  `json:"schema_version"`
		Plan          Plan `json:"plan"`
	}{1, p})
	if err != nil {
		return "", errors.New("cannot serialize A4 plan")
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), nil
}

// nearestTick rounds to nearest output frame/sample; exact halfway ties round down.
func nearestTick(us, rate int64) int64 {
	whole, rem := us/1_000_000, us%1_000_000
	scaled := rem * rate
	q, r := scaled/1_000_000, scaled%1_000_000
	if r > 500_000 {
		q++
	}
	return whole*rate + q
}
func seconds(us int64) string { return fmt.Sprintf("%d.%06d", us/1_000_000, us%1_000_000) }

// cardSRT quantizes output timeline boundaries to milliseconds, rounding to the
// nearest millisecond with exact halfway ties down, matching the A4 frame policy.
func cardSRT(p Plan) string {
	start := nearestTick(p.CardDisplay.StartUS, 1000)
	end := nearestTick(p.CardDisplay.EndUS, 1000)
	return fmt.Sprintf("1\n%s --> %s\n%s\n\n", srtTimestamp(start), srtTimestamp(end), escapeSRTText(p.CardText))
}

func escapeSRTText(text string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "\\", "&#92;", "{", "&#123;", "}", "&#125;").Replace(text)
}

func srtTimestamp(ms int64) string {
	hours := ms / 3_600_000
	minutes := ms / 60_000 % 60
	seconds := ms / 1000 % 60
	millis := ms % 1000
	return fmt.Sprintf("%02d:%02d:%02d,%03d", hours, minutes, seconds, millis)
}

func filterPath(s string) string {
	s = filepath.ToSlash(s)
	esc := func(v, chars string) string {
		var b strings.Builder
		for _, c := range v {
			if strings.ContainsRune(chars, c) {
				b.WriteByte('\\')
			}
			b.WriteRune(c)
		}
		return b.String()
	}
	return esc(s, "\\':")
}
func filterGraph(p Plan, srt, font string, window Range, preview bool) string {
	var b strings.Builder
	for i, s := range p.Segments {
		fmt.Fprintf(&b, "[0:v:0]fps=30,trim=start_frame=%d:end_frame=%d,setpts=PTS-STARTPTS[v%d];[0:a:0]aresample=48000,atrim=start_sample=%d:end_sample=%d,asetpts=PTS-STARTPTS[a%d];", nearestTick(s.Source.StartUS, FPS), nearestTick(s.Source.EndUS, FPS), i, nearestTick(s.Source.StartUS, OutputAudioRate), nearestTick(s.Source.EndUS, OutputAudioRate), i)
	}
	for i := range p.Segments {
		fmt.Fprintf(&b, "[v%d][a%d]", i, i)
	}
	fmt.Fprintf(&b, "concat=n=%d:v=1:a=1[vcat][acat];[vcat]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,subtitles=filename='%s':fontsdir='%s':charenc=UTF-8:force_style='FontName=Microsoft YaHei,FontSize=18,PrimaryColour=&H00FFFFFF,BackColour=&HCC000000,BorderStyle=3,Outline=0,Shadow=0,MarginL=64,MarginR=64,MarginV=64,Alignment=2'", len(p.Segments), filterPath(srt), filterPath(filepath.Dir(font)))
	if preview {
		fmt.Fprintf(&b, ",trim=start_frame=%d:end_frame=%d,setpts=PTS-STARTPTS,scale=640:360", nearestTick(window.StartUS, FPS), nearestTick(window.EndUS, FPS))
	}
	b.WriteString("[vout];[acat]")
	if preview {
		fmt.Fprintf(&b, "atrim=start_sample=%d:end_sample=%d,asetpts=PTS-STARTPTS,", nearestTick(window.StartUS, OutputAudioRate), nearestTick(window.EndUS, OutputAudioRate))
	}
	b.WriteString("aformat=sample_rates=48000:channel_layouts=stereo[aout]")
	return b.String()
}
func (r Renderer) renderOne(ctx context.Context, p Plan, srt, font, output string, window Range, preview bool, digest string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file", "-i", p.SourcePath, "-filter_complex", filterGraph(p, srt, font, window, preview), "-map", "[vout]", "-map", "[aout]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-r", strconv.Itoa(FPS), "-fps_mode", "cfr", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-t", seconds(window.EndUS - window.StartUS), "-metadata", "comment=a4-plan-sha256:" + digest, "-movflags", "+faststart", "-f", "mp4", "-n", output}
	_, err := r.Runner.Run(ctx, r.FFmpegPath, args)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		return errors.New("A4 ffmpeg process failed")
	}
	st, e := os.Lstat(output)
	if e != nil || !st.Mode().IsRegular() || st.Size() == 0 {
		return errors.New("A4 output is missing or empty")
	}
	return nil
}
