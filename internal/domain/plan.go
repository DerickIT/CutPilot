package domain

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	ChapterTitle = "chapter-title@1"
	maxScenes    = 8
)

// TemplateCatalog contains only built-ins verified by Go for this output preset.
// Presence in the JSON schema alone does not make a template available.
type TemplateCatalog map[string]bool

type EditPlan struct {
	SchemaVersion int          `json:"schema_version"`
	ProjectID     string       `json:"project_id"`
	BaseRevision  int64        `json:"base_revision"`
	Output        PlanOutput   `json:"output"`
	Scenes        []Scene      `json:"scenes"`
	Captions      PlanCaptions `json:"captions"`
	Audio         PlanAudio    `json:"audio"`
}

type PlanOutput struct {
	Width  int `json:"width"`
	Height int `json:"height"`
	FPS    int `json:"fps"`
}

type Scene struct {
	ID         string     `json:"id"`
	TemplateID string     `json:"template_id"`
	StartMS    int64      `json:"start_ms"`
	DurationMS int64      `json:"duration_ms"`
	Props      SceneProps `json:"props"`
}

type SceneProps struct {
	Title string `json:"title"`
}

type PlanCaptions struct {
	Enabled bool   `json:"enabled"`
	StyleID string `json:"style_id"`
}

type PlanAudio struct {
	PreserveOriginal bool    `json:"preserve_original"`
	BGMAssetID       *string `json:"bgm_asset_id"`
}

var sceneIDPattern = regexp.MustCompile(`^scene_[a-zA-Z0-9_-]+$`)

// Validate checks domain invariants after schema validation. It does not grant
// permission to render or compare the plan's original base to a later review.
func (p EditPlan) Validate(project Project, catalog TemplateCatalog) error {
	if p.SchemaVersion != 1 || p.BaseRevision < 0 || strings.TrimSpace(p.ProjectID) == "" || p.ProjectID != project.ID {
		return errors.New("invalid plan version or project")
	}
	if project.DurationMS <= 0 || project.Width <= 0 || project.Height <= 0 || project.Width == project.Height {
		return errors.New("invalid source duration or unsupported aspect ratio")
	}
	preset := PlanOutput{Width: 1920, Height: 1080, FPS: 30}
	if project.Width < project.Height {
		preset.Width, preset.Height = preset.Height, preset.Width
	}
	if p.Output != preset {
		return errors.New("output must match the source orientation and 1080p30 preset")
	}
	if !p.Audio.PreserveOriginal || p.Audio.BGMAssetID != nil {
		return errors.New("only original audio is supported")
	}
	if p.Captions.StyleID != "basic-ass" {
		return errors.New("unsupported caption style")
	}
	if p.Scenes == nil || len(p.Scenes) > maxScenes || (len(p.Scenes) == 0 && !p.Captions.Enabled) {
		return errors.New("expected up to eight scenes and at least one scene or captions")
	}
	seen := make(map[string]bool, len(p.Scenes))
	for i, scene := range p.Scenes {
		switch {
		case !sceneIDPattern.MatchString(scene.ID) || seen[scene.ID]:
			return fmt.Errorf("scene %d: invalid or duplicate id", i)
		case scene.TemplateID != ChapterTitle || !catalog[scene.TemplateID]:
			return fmt.Errorf("scene %d: unavailable template", i)
		case scene.StartMS < 0 || scene.DurationMS < 300 || scene.DurationMS > 15000 || scene.StartMS > project.DurationMS-scene.DurationMS:
			// Compare by subtraction so an untrusted start cannot overflow the end time.
			return fmt.Errorf("scene %d: invalid time range", i)
		case !validTitle(scene.Props.Title):
			return fmt.Errorf("scene %d: invalid title", i)
		}
		seen[scene.ID] = true
	}
	return nil
}

func publicText(s string, maxRunes int) bool {
	if strings.TrimSpace(s) == "" || !utf8.ValidString(s) || utf8.RuneCountInString(s) > maxRunes {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp) || r == '<' || r == '>' {
			return false
		}
	}
	return true
}

// Titles are display text only. Keep paths, URL schemes and executable markup
// out of the one prop sent to the renderer; never interpret text as code.
var unsafeTitle = regexp.MustCompile(`(?i)([a-z][a-z0-9+.-]*:|www\.|\b(eval|alert|fetch|import|require|function)\s*\(|=>)`)

func validTitle(s string) bool {
	return publicText(s, 40) && !strings.ContainsAny(s, "/\\{}`") && !unsafeTitle.MatchString(s)
}
