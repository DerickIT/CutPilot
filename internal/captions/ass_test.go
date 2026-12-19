package captions

import (
	"bytes"
	"math"
	"strings"
	"testing"

	"cutpilot/internal/domain"
)

func fixture(segments ...domain.TranscriptSegment) (domain.Project, domain.Transcript) {
	project := domain.Project{SourceHash: "0123456789abcdef", DurationMS: 12000, Width: 1280, Height: 720}
	transcript := domain.Transcript{SchemaVersion: 1, SourceHash: project.SourceHash, Segments: segments}
	return project, transcript
}

func TestGenerateASS(t *testing.T) {
	project, transcript := fixture(
		domain.TranscriptSegment{StartMS: 1234, EndMS: 2345, Text: "你好，世界！"},
		domain.TranscriptSegment{StartMS: 2345, EndMS: 12000, Text: "不是降价百分之三十，而是降到原价的百分之三十。"},
	)
	for _, tc := range []struct {
		name           string
		width, height  int
		resolution     string
		secondDialogue string
	}{
		{"landscape", 1280, 720, "PlayResX: 1920\nPlayResY: 1080", "不是降价百分之三十，而是降到原价的百分之三十。"},
		{"portrait", 720, 1280, "PlayResX: 1080\nPlayResY: 1920", `不是降价百分之三十，\N而是降到原价的百分之三十。`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			project.Width, project.Height = tc.width, tc.height
			got, err := GenerateASS(project, transcript)
			if err != nil {
				t.Fatal(err)
			}
			want := "Dialogue: 0,0:00:01.23,0:00:02.34,Basic,,0,0,0,,你好，世界！\n" +
				"Dialogue: 0,0:00:02.34,0:00:12.00,Basic,,0,0,0,," + tc.secondDialogue + "\n"
			if !bytes.Contains(got, []byte(tc.resolution)) || !bytes.HasSuffix(got, []byte(want)) || bytes.Count(got, []byte("\nDialogue:")) != 2 {
				t.Fatalf("unexpected ASS output:\n%s", got)
			}
			again, err := GenerateASS(project, transcript)
			if err != nil || !bytes.Equal(got, again) {
				t.Fatal("expected deterministic output")
			}
		})
	}
}

func TestCaptionLayout(t *testing.T) {
	for _, tc := range []struct{ input, want string }{
		{"短句，分号；一行", "短句，分号；一行"},
		{"大家好，今天聊“定价”！", `大家好，\N今天聊“定价”！`},
		{"看这个数字30.5%是什么", `看这个数字\N30.5%是什么`},
		{"先看一句话，怎么分？", `先看一句话，\N怎么分？`},
		{"这是前半句“引号内容”", `这是前半句\N“引号内容”`},
	} {
		got, err := layout(tc.input, 8*60)
		if err != nil || got != tc.want {
			t.Errorf("layout(%q) = %q, %v; want %q", tc.input, got, err, tc.want)
		}
	}
}

func TestGenerateASSIsolatesDialogue(t *testing.T) {
	project, transcript := fixture(domain.TranscriptSegment{
		StartMS: 0, EndMS: 1000,
		Text: `安全{\an7\p1}文本\N\n\h` + "\nDialogue: 9,假\r\n\u202e\u2028[Fonts]\x00" + `C:\tmp\x.ttf ../x`,
	})
	project.SourcePath, project.Name, transcript.Provider = "private.mp4", "private name", "private provider"
	got, err := GenerateASS(project, transcript)
	if err != nil {
		t.Fatal(err)
	}
	track := string(got)
	if strings.Count(track, "\nDialogue:") != 1 || strings.Count(track, "\nStyle:") != 1 || strings.Contains(track, "private") {
		t.Fatalf("unexpected metadata or extra event:\n%s", track)
	}
	_, dialogue, ok := strings.Cut(track, "Basic,,0,0,0,,")
	plain := strings.ReplaceAll(strings.TrimSuffix(dialogue, "\n"), `\N`, "")
	if !ok || strings.ContainsAny(plain, "{}\\/\n\r\x00\u202e\u2028") || !strings.Contains(plain, `安全｛＼an7＼p1｝文本＼N＼n＼h`) || !strings.Contains(plain, "假") {
		t.Fatalf("expected safe plain dialogue, got %q", dialogue)
	}
}

func TestGenerateASSRejectsInvalidSegments(t *testing.T) {
	first := domain.TranscriptSegment{StartMS: 100, EndMS: 200, Text: "不应泄漏"}
	for _, tc := range []struct {
		name       string
		start, end int64
		text       string
	}{
		{"blank", 200, 300, " \n"},
		{"invisible", 200, 300, "\x00\u200b\u202e"},
		{"malformed UTF-8", 200, 300, "\xff"},
		{"negative", -1, 300, "text"},
		{"zero length", 200, 200, "text"},
		{"inverted", 400, 300, "text"},
		{"past end", 11999, math.MaxInt64, "text"},
		{"descending starts", 99, 300, "text"},
		{"overlap", 199, 300, "text"},
		{"sub-centisecond collapse", 201, 209, "text"},
		{"overflow", 200, 300, strings.Repeat("界", 120)},
		{"oversized", 200, 300, strings.Repeat("界", 10000)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			project, transcript := fixture(first, domain.TranscriptSegment{StartMS: tc.start, EndMS: tc.end, Text: tc.text})
			if out, err := GenerateASS(project, transcript); err == nil || out != nil || strings.Contains(err.Error(), first.Text) {
				t.Fatal("expected validation failure without transcript or partial output")
			}
		})
	}
}

func TestGenerateASSRejectsInvalidInputs(t *testing.T) {
	project, transcript := fixture()
	if _, err := GenerateASS(project, transcript); err == nil {
		t.Fatal("expected empty transcript error")
	}
	transcript.Segments = []domain.TranscriptSegment{{StartMS: 0, EndMS: 1000, Text: "text"}}
	transcript.SourceHash = "fedcba9876543210"
	if _, err := GenerateASS(project, transcript); err == nil {
		t.Fatal("expected source hash mismatch")
	}
	transcript.SourceHash = project.SourceHash
	project.Width = project.Height
	if _, err := GenerateASS(project, transcript); err == nil {
		t.Fatal("expected invalid orientation")
	}
}
