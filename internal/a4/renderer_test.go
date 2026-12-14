package a4

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"example.com/cutpilot/internal/media"
)

type fakeRunner struct {
	t      *testing.T
	calls  [][]string
	bad    string
	cancel context.CancelFunc
	fail   string
	srt    []string
}

func (f *fakeRunner) Run(ctx context.Context, exe string, args []string) (media.ProcessResult, error) {
	f.calls = append(f.calls, append([]string{exe}, args...))
	if f.cancel != nil && strings.Contains(strings.Join(args, " "), "-filter_complex") {
		f.cancel()
		return media.ProcessResult{}, ctx.Err()
	}
	joined := strings.Join(args, " ")
	if exe == "ffmpeg" && strings.Contains(joined, "subtitles=") {
		for i := 0; i < len(args); i++ {
			if args[i] == "-filter_complex" && i+1 < len(args) {
				if !strings.Contains(args[i+1], "subtitles=") || strings.Contains(args[i+1], "drawtext") {
					f.t.Errorf("unexpected filtergraph %q", args[i+1])
				}
			}
		}
		for i := 0; i+1 < len(args); i++ {
			if args[i] == "-i" {
				root := filepath.Dir(filepath.Dir(args[i+1]))
				matches, err := filepath.Glob(filepath.Join(root, "render-*", "card-*.srt"))
				if err != nil || len(matches) == 0 {
					f.t.Errorf("generated SRT not found under %s", root)
				} else {
					data, readErr := os.ReadFile(matches[0])
					if readErr != nil {
						f.t.Errorf("read generated SRT: %v", readErr)
					} else {
						f.srt = append(f.srt, string(data))
					}
				}
				break
			}
		}
	}
	if f.fail != "" && strings.Contains(joined, "-filter_complex") {
		return media.ProcessResult{}, errors.New("fake fail")
	}
	if exe == "ffprobe" {
		path := args[len(args)-1]
		isSource := strings.Contains(path, "synthetic-")
		preview := strings.Contains(path, "preview-stage")
		w, h := Width, Height
		d := "8.000000"
		if preview {
			w, h = PreviewWidth, PreviewHeight
			d = "2.000000"
		}
		if isSource {
			w, h = Width, Height
		}
		codecV, codecA, pix, rate, sample, ch := "h264", "aac", "yuv420p", "30/1", "48000", 2
		if f.bad == "extra" {
		}
		if f.bad == "codec" && !isSource {
			codecV = "mpeg4"
		}
		if f.bad == "fps" && !isSource {
			rate = "25/1"
		}
		if f.bad == "audio" && !isSource {
			sample = "44100"
		}
		if f.bad == "channels" && !isSource {
			ch = 1
		}
		if f.bad == "pix" && !isSource {
			pix = "yuv444p"
		}
		if f.bad == "duration" && !isSource {
			d = "1.000000"
		}
		extra := ""
		if f.bad == "extra" && !isSource {
			extra = `,{"index":2,"codec_type":"subtitle","codec_name":"subrip"}`
		}
		body := `{"streams":[{"codec_type":"video","codec_name":"` + codecV + `","width":` + itoa(w) + `,"height":` + itoa(h) + `,"pix_fmt":"` + pix + `","avg_frame_rate":"` + rate + `","r_frame_rate":"` + rate + `","duration":"` + d + `"},{"codec_type":"audio","codec_name":"` + codecA + `","sample_rate":"` + sample + `","channels":` + itoa(ch) + `,"duration":"` + d + `"}` + extra + `],"format":{"format_name":"mov,mp4","duration":"` + d + `"}}`
		return media.ProcessResult{Stdout: []byte(body)}, nil
	}
	if strings.Contains(strings.Join(args, " "), "testsrc2=") {
		if e := os.WriteFile(args[len(args)-1], []byte("synthetic"), 0600); e != nil {
			return media.ProcessResult{}, e
		}
		return media.ProcessResult{}, nil
	}
	if e := os.WriteFile(args[len(args)-1], []byte("rendered"), 0600); e != nil {
		f.t.Fatal(e)
	}
	return media.ProcessResult{}, nil
}
func itoa(v int) string {
	if v == 0 {
		return "0"
	}
	var b [20]byte
	i := len(b)
	for v > 0 {
		i--
		b[i] = byte('0' + v%10)
		v /= 10
	}
	return string(b[i:])
}
func setup(t *testing.T, bad string) (Renderer, *Workspace, *fakeRunner, string) {
	t.Helper()
	w, e := NewWorkspace()
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		if e := w.Close(); e != nil {
			t.Error(e)
		}
	})
	r := &fakeRunner{t: t, bad: bad}
	font := filepath.Join(w.Root(), "font.ttc")
	if e := os.WriteFile(font, []byte("font"), 0600); e != nil {
		t.Fatal(e)
	}
	rr := Renderer{FFmpegPath: "ffmpeg", FFprobePath: "ffprobe", Runner: r, fontPath: font}
	src, e := rr.GenerateSyntheticSource(context.Background(), w)
	if e != nil {
		t.Fatal(e)
	}
	return rr, w, r, src
}
func plan(src string) Plan {
	return Plan{SourcePath: src, SourceDurationUS: SyntheticDurationUS, Segments: []Segment{{Source: Range{0, SyntheticDurationUS}}}, CardText: "中文卡片", CardDisplay: Range{1_000_000, 3_000_000}}
}
func TestRenderIsolatedWorkspaceAndTwoProfiles(t *testing.T) {
	r, w, runner, src := setup(t, "")
	out, e := r.Render(context.Background(), w, plan(src), Range{2_000_000, 4_000_000})
	if e != nil {
		t.Fatal(e)
	}
	if !within(w.Root(), out.FullMP4) || !within(w.Root(), out.PreviewMP4) {
		t.Fatal("outputs escaped workspace")
	}
	if out.PlanDigest == "" || out.FullPlanDigest != out.PreviewPlanDigest || out.PreviewWindow != (Range{2_000_000, 4_000_000}) {
		t.Fatalf("outputs=%+v", out)
	}
	renders := 0
	for _, c := range runner.calls {
		if c[0] == "ffmpeg" && strings.Contains(strings.Join(c, " "), "-filter_complex") {
			renders++
			if !strings.Contains(strings.Join(c, " "), "-n") {
				t.Fatal("missing no-overwrite")
			}
		}
	}
	if renders != 2 {
		t.Fatalf("renders %d", renders)
	}
	wantSRT := "1\n00:00:01,000 --> 00:00:03,000\n中文卡片\n\n"
	for _, got := range runner.srt {
		if got != wantSRT {
			t.Errorf("generated SRT = %q, want %q", got, wantSRT)
		}
	}
	if len(runner.srt) != 2 {
		t.Fatalf("captured SRT files %d", len(runner.srt))
	}
}
func TestWorkspaceRejectsExternalOrChangedSource(t *testing.T) {
	r, w, _, src := setup(t, "")
	outside := filepath.Join(t.TempDir(), "user.mp4")
	if e := os.WriteFile(outside, []byte("x"), 0600); e != nil {
		t.Fatal(e)
	}
	p := plan(src)
	p.SourcePath = outside
	if _, e := r.Render(context.Background(), w, p, Range{0, 1_000_000}); e == nil {
		t.Fatal("accepted external input")
	}
	if e := os.WriteFile(src, []byte("changed"), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e := r.Render(context.Background(), w, plan(src), Range{0, 1_000_000}); e == nil {
		t.Fatal("accepted changed source")
	}
}
func TestRangeAndTextValidation(t *testing.T) {
	for _, bad := range []string{"", "  ", strings.Repeat("x", MaxCardTextBytes+1), strings.Repeat("界", MaxLineRunes+1), "a\nb\nc\nd\ne", "a\x00b"} {
		p := plan("x")
		p.CardText = bad
		if _, e := validatePlan(p); e == nil {
			t.Errorf("accepted text %q", bad)
		}
	}
	if !safeText("第一行\n第二行") {
		t.Fatal("ordinary multiline text rejected")
	}
	if e := validatePreview(Range{0, PreviewWindowUS + 1}, SyntheticDurationUS); e == nil {
		t.Fatal("accepted >5s preview")
	}
	if e := validatePreview(Range{0, 1}, SyntheticDurationUS); e == nil {
		t.Fatal("accepted empty frame window")
	}
}
func TestSRTMillisecondRoundingAndEscaping(t *testing.T) {
	p := Plan{CardText: `<script>{\N}&`, CardDisplay: Range{1_234_500, 2_345_501}}
	got := cardSRT(p)
	want := "1\n00:00:01,234 --> 00:00:02,346\n&lt;script&gt;&#123;&#92;N&#125;&amp;\n\n"
	if got != want {
		t.Fatalf("SRT = %q, want %q", got, want)
	}
	if strings.Contains(got, "\\N") {
		t.Fatal("SRT text retained libass newline override")
	}
	p.CardDisplay = Range{1_234_500, 2_345_500}
	if got := cardSRT(p); !strings.Contains(got, "00:00:01,234 --> 00:00:02,345") {
		t.Fatalf("half-millisecond ties should round down: %q", got)
	}
}

func TestNearestTickRoundsTiesDown(t *testing.T) {
	for _, tc := range []struct{ us, rate, want int64 }{{16_666, 30, 0}, {16_667, 30, 1}, {500, 1000, 0}, {501, 1000, 1}, {33_333, 30, 1}} {
		if got := nearestTick(tc.us, tc.rate); got != tc.want {
			t.Errorf("nearestTick(%d,%d)=%d want %d", tc.us, tc.rate, got, tc.want)
		}
	}
}
func TestStrictOutputValidationRejectsProfileViolations(t *testing.T) {
	for _, bad := range []string{"codec", "fps", "audio", "channels", "pix", "duration", "extra"} {
		t.Run(bad, func(t *testing.T) {
			r, w, _, src := setup(t, bad)
			if _, e := r.Render(context.Background(), w, plan(src), Range{0, 2_000_000}); e == nil {
				t.Fatal("invalid output accepted")
			}
		})
	}
}
func TestRenderFailureAndCancellationCleanup(t *testing.T) {
	for _, mode := range []string{"failure", "cancel"} {
		t.Run(mode, func(t *testing.T) {
			r, w, runner, src := setup(t, "")
			if mode == "failure" {
				runner.fail = "yes"
			} else {
				ctx, cancel := context.WithCancel(context.Background())
				runner.cancel = cancel
				defer cancel()
				if _, e := r.Render(ctx, w, plan(src), Range{0, 2_000_000}); e == nil {
					t.Fatal("expected cancel")
				}
				return
			}
			if _, e := r.Render(context.Background(), w, plan(src), Range{0, 2_000_000}); e == nil {
				t.Fatal("expected failure")
			}
			entries, e := os.ReadDir(w.Root())
			if e != nil {
				t.Fatal(e)
			}
			for _, x := range entries {
				if strings.HasPrefix(x.Name(), "render-") {
					t.Errorf("partial dir remains: %s", x.Name())
				}
			}
		})
	}
}
