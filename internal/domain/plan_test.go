package domain

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"strings"
	"testing"
)

func planPtr[T any](v T) *T { return &v }

type planFixture struct {
	Transcript Transcript     `json:"transcript"`
	Submit     PlanSubmission `json:"submit"`
	Select     ReviewCommand  `json:"select"`
	Confirm    ReviewCommand  `json:"confirm"`
	Regenerate ReviewCommand  `json:"alternative_regenerate"`
	project    Project
	catalog    TemplateCatalog
}

func readPlanExample(t *testing.T, name string, dst any) []byte {
	t.Helper()
	data, err := os.ReadFile("../../docs/contracts/examples/" + name)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, dst); err != nil {
		t.Fatal(err)
	}
	return data
}

func guidedFixture(t *testing.T) planFixture {
	t.Helper()
	var f planFixture
	readPlanExample(t, "plan-review.json", &f)
	f.project = Project{ID: "prj_sample", SourceHash: strings.Repeat("0", 64), Width: 720, Height: 1280, DurationMS: 30000}
	f.catalog = TemplateCatalog{ChapterTitle: true}
	return f
}

func TestPlanExamples(t *testing.T) {
	f := guidedFixture(t)
	var standalone EditPlan
	sample := readPlanExample(t, "edit-plan.valid.json", &standalone)
	if err := standalone.Validate(f.project, f.catalog); err != nil {
		t.Fatal(err)
	}
	var raw map[string]json.RawMessage
	readPlanExample(t, "plan-review.json", &raw)
	for name, value := range map[string]any{
		"standalone": standalone, "transcript": f.Transcript, "submit": f.Submit,
		"select": f.Select, "confirm": f.Confirm, "alternative_regenerate": f.Regenerate,
	} {
		original := raw[name]
		if name == "standalone" {
			original = sample
		}
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		var before, after any
		if json.Unmarshal(original, &before) != nil || json.Unmarshal(encoded, &after) != nil || !reflect.DeepEqual(before, after) {
			t.Errorf("%s: JSON shape changed on round trip: %s", name, encoded)
		}
	}
	for _, cmd := range []ReviewCommand{f.Select, f.Confirm, f.Regenerate} {
		if err := cmd.Validate(); err != nil {
			t.Fatal(err)
		}
	}
	resolved, err := f.Submit.Validate(f.project, f.Transcript, f.catalog)
	if err != nil || len(resolved) != 1 || resolved[0].SceneEvidence != f.Submit.Evidence[0] || resolved[0].TranscriptSegment != f.Transcript.Segments[1] {
		t.Fatalf("wrong source linkage: %+v, %v", resolved, err)
	}
	effective, err := f.Submit.Plan.Select(f.Select, f.project, f.catalog)
	if err != nil || effective.Scenes == nil || len(effective.Scenes) != 0 || !effective.Captions.Enabled || !effective.Audio.PreserveOriginal {
		t.Fatalf("wrong captions-only plan: %+v, %v", effective, err)
	}
	f.Submit.Plan, f.Submit.Evidence = effective, []SceneEvidence{}
	resolved, err = f.Submit.Validate(f.project, f.Transcript, nil)
	if err != nil || resolved == nil || len(resolved) != 0 {
		t.Fatalf("captions only should need no template or quote: %+v, %v", resolved, err)
	}
	f.Submit.Evidence = nil
	if _, err := f.Submit.Validate(f.project, f.Transcript, nil); err == nil {
		t.Error("accepted missing evidence instead of []")
	}
}

func TestPlanInvalid(t *testing.T) {
	for name, mutate := range map[string]func(*EditPlan){
		"version":           func(p *EditPlan) { p.SchemaVersion++ },
		"revision":          func(p *EditPlan) { p.BaseRevision = -1 },
		"project":           func(p *EditPlan) { p.ProjectID = "elsewhere" },
		"wrong orientation": func(p *EditPlan) { p.Output = PlanOutput{1920, 1080, 30} },
		"square":            func(p *EditPlan) { p.Output.Height = 1080 },
		"fps":               func(p *EditPlan) { p.Output.FPS = 60 },
		"muted":             func(p *EditPlan) { p.Audio.PreserveOriginal = false },
		"bgm":               func(p *EditPlan) { p.Audio.BGMAssetID = planPtr("track") },
		"blank bgm":         func(p *EditPlan) { p.Audio.BGMAssetID = planPtr("") },
		"caption style":     func(p *EditPlan) { p.Captions.StyleID = "unknown" },
		"missing scenes":    func(p *EditPlan) { p.Scenes = nil },
		"no edits":          func(p *EditPlan) { p.Scenes = []Scene{}; p.Captions.Enabled = false },
		"duplicate scene":   func(p *EditPlan) { p.Scenes = append(p.Scenes, p.Scenes[0]) },
		"invalid id":        func(p *EditPlan) { p.Scenes[0].ID = "scene_../a" },
		"reserved template": func(p *EditPlan) { p.Scenes[0].TemplateID = "keyword-highlight@1" },
		"negative start":    func(p *EditPlan) { p.Scenes[0].StartMS = -1 },
		"short":             func(p *EditPlan) { p.Scenes[0].DurationMS = 299 },
		"long":              func(p *EditPlan) { p.Scenes[0].DurationMS = 15001 },
		"past source":       func(p *EditPlan) { p.Scenes[0].StartMS = 27501 },
		"overflow":          func(p *EditPlan) { p.Scenes[0].StartMS = math.MaxInt64 - 1 },
	} {
		t.Run(name, func(t *testing.T) {
			f := guidedFixture(t)
			f.catalog["keyword-highlight@1"] = true
			mutate(&f.Submit.Plan)
			if err := f.Submit.Plan.Validate(f.project, f.catalog); err == nil {
				t.Error("accepted invalid plan")
			}
		})
	}
}

func TestPlanSceneLimit(t *testing.T) {
	f := guidedFixture(t)
	p, cmd := f.Submit.Plan, f.Select
	p.Scenes = []Scene{}
	for _, suffix := range "123456789" {
		scene := f.Submit.Plan.Scenes[0]
		scene.ID = "scene_" + string(suffix)
		p.Scenes = append(p.Scenes, scene)
		cmd.SceneIDs = append(cmd.SceneIDs, scene.ID)
		if wantValid := len(p.Scenes) <= 8; (cmd.Validate() == nil) != wantValid || (p.Validate(f.project, f.catalog) == nil) != wantValid {
			t.Fatalf("unexpected result for %d scenes", len(p.Scenes))
		}
	}
}

func TestPlanCapabilitiesAndTitle(t *testing.T) {
	f := guidedFixture(t)
	p := f.Submit.Plan
	for _, catalog := range []TemplateCatalog{nil, {}, {ChapterTitle: false}} {
		if err := p.Validate(f.project, catalog); err == nil {
			t.Error("accepted unavailable template")
		}
	}
	f.project.Width = f.project.Height
	if err := p.Validate(f.project, f.catalog); err == nil {
		t.Error("accepted square source without supported output preset")
	}
	f.project.Width, f.project.Height = 1280, 720
	p.Output = PlanOutput{1920, 1080, 30}
	p.Scenes[0].Props.Title = strings.Repeat("章", 40)
	for _, duration := range []int64{300, 15000} {
		p.Scenes[0].StartMS, p.Scenes[0].DurationMS = f.project.DurationMS-duration, duration
		if err := p.Validate(f.project, f.catalog); err != nil {
			t.Fatal(err)
		}
	}
	for _, title := range []string{"", " \u3000", strings.Repeat("章", 41), "\xff", "方向\u202e", "多\n行", "<script>x</script>", "javascript:alert(1)", "fetch('x')", "${x}", `C:\x`, `..\x`, "../x", "/home/file", "https://example.org", "www.example.org", "data:text/plain,hi"} {
		p.Scenes[0].Props.Title = title
		if err := p.Validate(f.project, f.catalog); err == nil {
			t.Errorf("accepted unsafe title %q", title)
		}
	}
}
