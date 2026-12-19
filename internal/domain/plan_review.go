package domain

import (
	"errors"
	"strings"
	"unicode/utf8"
)

type ReviewAction string

const (
	ReviewSelect     ReviewAction = "select"
	ReviewRegenerate ReviewAction = "regenerate"
	ReviewConfirm    ReviewAction = "confirm"
)

// ReviewCommand is a Wails input, not a Worker tool. Nil means absent. An
// explicit [] and false must survive round-tripping and idempotency hashing.
type ReviewCommand struct {
	RunID           string       `json:"run_id"`
	RequestID       string       `json:"request_id"`
	Revision        int64        `json:"revision"`
	Action          ReviewAction `json:"action"`
	SceneIDs        []string     `json:"scene_ids,omitzero"`
	CaptionsEnabled *bool        `json:"captions_enabled,omitempty"`
	Instruction     *string      `json:"instruction,omitempty"`
}

// Validate checks command shape, not whether this revision is still current.
func (c ReviewCommand) Validate() error {
	if strings.TrimSpace(c.RunID) == "" || strings.TrimSpace(c.RequestID) == "" || c.Revision < 1 {
		return errors.New("invalid review identifiers or revision")
	}
	switch c.Action {
	case ReviewSelect:
		if c.SceneIDs == nil || len(c.SceneIDs) > maxScenes || c.CaptionsEnabled == nil || c.Instruction != nil {
			return errors.New("select requires only scene ids and caption choice")
		}
		if len(c.SceneIDs) == 0 && !*c.CaptionsEnabled {
			return errors.New("select at least one scene or captions")
		}
		seen := make(map[string]bool, len(c.SceneIDs))
		for _, id := range c.SceneIDs {
			if !sceneIDPattern.MatchString(id) || seen[id] {
				return errors.New("invalid or duplicate selected scene id")
			}
			seen[id] = true
		}
	case ReviewRegenerate:
		if c.SceneIDs != nil || c.CaptionsEnabled != nil || c.Instruction == nil || strings.TrimSpace(*c.Instruction) == "" ||
			!utf8.ValidString(*c.Instruction) || utf8.RuneCountInString(*c.Instruction) > 2000 {
			return errors.New("regenerate requires only a nonblank instruction of up to 2000 characters")
		}
	case ReviewConfirm:
		if c.SceneIDs != nil || c.CaptionsEnabled != nil || c.Instruction != nil {
			return errors.New("confirm must reference a revision without edits")
		}
	default:
		return errors.New("unknown review action")
	}
	return nil
}

// Select always derives a fresh plan from the full candidate, not the previous
// selection. It does not advance the run revision or approve the result.
func (p EditPlan) Select(cmd ReviewCommand, project Project, catalog TemplateCatalog) (EditPlan, error) {
	if cmd.Action != ReviewSelect {
		return EditPlan{}, errors.New("expected a select command")
	}
	if err := cmd.Validate(); err != nil {
		return EditPlan{}, err
	}
	if err := p.Validate(project, catalog); err != nil {
		return EditPlan{}, err
	}
	wanted := make(map[string]bool, len(cmd.SceneIDs))
	for _, id := range cmd.SceneIDs {
		wanted[id] = true
	}
	result := p
	result.Captions.Enabled = *cmd.CaptionsEnabled
	result.Scenes = make([]Scene, 0, len(wanted))
	for _, scene := range p.Scenes {
		if wanted[scene.ID] {
			result.Scenes = append(result.Scenes, scene)
		}
	}
	if len(result.Scenes) != len(wanted) {
		return EditPlan{}, errors.New("selection includes a scene outside the candidate")
	}
	if err := result.Validate(project, catalog); err != nil {
		return EditPlan{}, err
	}
	return result, nil
}
