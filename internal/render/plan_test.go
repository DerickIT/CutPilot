package render

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"example.com/cutpilot/internal/domain"
)

func TestBuildPlanUsesRippleMappingForSubtitles(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "课程.mp4")
	if err := os.WriteFile(source, []byte("placeholder"), 0o600); err != nil {
		t.Fatal(err)
	}
	state := domain.NewState()
	state.Assets["lesson"] = domain.Asset{ID: "lesson", Role: "main", DurationUS: 60_000_000, SourcePath: source}
	clips, err := domain.RippleDelete([]domain.Clip{{ID: "main", AssetID: "lesson", Source: domain.Range{Start: 0, End: 60_000_000}}}, domain.Range{Start: 25_000_000, End: 33_000_000})
	if err != nil {
		t.Fatal(err)
	}
	state.Clips = clips
	state.Words = []domain.Word{{ID: "after", Source: domain.Range{Start: 40_000_000, End: 41_000_000}, Text: "后面"}}
	subtitles := filepath.Join(dir, "cache", "captions.srt")
	plan, err := BuildPlan(state, subtitles)
	if err != nil {
		t.Fatal(err)
	}
	if plan.Duration != 52_000_000 || len(plan.Cues) != 1 || plan.Cues[0].Start != 32_000_000 {
		t.Fatalf("plan = %#v", plan)
	}
	data, err := os.ReadFile(subtitles)
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	if !strings.Contains(text, "00:00:32,000 --> 00:00:33,000") || !strings.Contains(text, "后面") {
		t.Fatalf("srt = %q", text)
	}
}

func TestBuildPlanOmitsDeletedAndBoundaryCues(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "source.mp4")
	if err := os.WriteFile(source, []byte("placeholder"), 0o600); err != nil {
		t.Fatal(err)
	}
	state := domain.NewState()
	state.Assets["lesson"] = domain.Asset{ID: "lesson", Role: "main", DurationUS: 10_000_000, SourcePath: source}
	clips, err := domain.RippleDelete([]domain.Clip{{ID: "main", AssetID: "lesson", Source: domain.Range{Start: 0, End: 10_000_000}}}, domain.Range{Start: 4_000_000, End: 6_000_000})
	if err != nil {
		t.Fatal(err)
	}
	state.Clips = clips
	state.Words = []domain.Word{
		{ID: "before", Source: domain.Range{Start: 3_000_000, End: 4_000_000}, Text: "删除前"},
		{ID: "deleted", Source: domain.Range{Start: 4_000_000, End: 6_000_000}, Text: "已删除"},
		{ID: "after", Source: domain.Range{Start: 6_000_000, End: 7_000_000}, Text: "删除后"},
	}
	plan, err := BuildPlan(state, filepath.Join(dir, "captions.srt"))
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.Cues) != 2 || plan.Cues[0].Start != 3_000_000 || plan.Cues[0].End != 4_000_000 || plan.Cues[1].Start != 4_000_000 || plan.Cues[1].End != 5_000_000 {
		t.Fatalf("cues = %#v", plan.Cues)
	}
}

func TestBuildPlanAllowsNoRemainingSubtitles(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "source.mp4")
	if err := os.WriteFile(source, []byte("placeholder"), 0o600); err != nil {
		t.Fatal(err)
	}
	state := domain.NewState()
	state.Assets["lesson"] = domain.Asset{ID: "lesson", Role: "main", DurationUS: 2_000_000, SourcePath: source}
	state.Clips = []domain.Clip{{ID: "main", AssetID: "lesson", Source: domain.Range{Start: 0, End: 2_000_000}}}
	state.Words = []domain.Word{{ID: "deleted", Source: domain.Range{Start: 2_000_000, End: 2_000_001}, Text: "不可见"}}
	plan, err := BuildPlan(state, filepath.Join(dir, "empty.srt"))
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.Cues) != 0 {
		t.Fatalf("cues = %#v", plan.Cues)
	}
}
