package domain

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

type Transcript struct {
	SchemaVersion int                 `json:"schema_version"`
	SourceHash    string              `json:"source_hash"`
	Provider      string              `json:"provider"`
	Model         string              `json:"model"`
	Segments      []TranscriptSegment `json:"segments"`
	// Transcript v1 defines no word item shape. Only segments support evidence.
	Words []json.RawMessage `json:"words,omitzero"`
}

type TranscriptSegment struct {
	StartMS int64  `json:"start_ms"`
	EndMS   int64  `json:"end_ms"`
	Text    string `json:"text"`
}

func (t Transcript) Validate(project Project) error {
	if t.SchemaVersion != 1 || len(t.SourceHash) < 16 || t.SourceHash != project.SourceHash {
		return errors.New("invalid transcript version or source hash")
	}
	if len(t.Segments) == 0 {
		return errors.New("no speech segments for guided editing")
	}
	for i, segment := range t.Segments {
		if segment.StartMS < 0 || segment.EndMS <= segment.StartMS || segment.EndMS > project.DurationMS ||
			(i > 0 && segment.StartMS < t.Segments[i-1].StartMS) {
			return fmt.Errorf("segment %d: invalid or unordered time range", i)
		}
		if !utf8.ValidString(segment.Text) || strings.TrimSpace(segment.Text) == "" {
			return fmt.Errorf("segment %d: invalid transcript text", i)
		}
	}
	return nil
}

type PlanSubmission struct {
	RunID        string          `json:"run_id"`
	AttemptID    string          `json:"attempt_id"`
	ProposalID   string          `json:"proposal_id"`
	BaseRevision int64           `json:"base_revision"`
	Plan         EditPlan        `json:"plan"`
	Summary      string          `json:"summary"`
	Evidence     []SceneEvidence `json:"evidence"`
}

type SceneEvidence struct {
	SceneID      string `json:"scene_id"`
	SegmentIndex int    `json:"segment_index"`
	Reason       string `json:"reason"`
}

// ResolvedEvidence is for the review snapshot only, never accepted from the model.
type ResolvedEvidence struct {
	SceneEvidence
	TranscriptSegment
}

// Validate binds each scene to a source quote in candidate order. The caller
// checks live run, connection, attempt and revision against the workflow state.
func (s PlanSubmission) Validate(project Project, transcript Transcript, catalog TemplateCatalog) ([]ResolvedEvidence, error) {
	if strings.TrimSpace(s.RunID) == "" || strings.TrimSpace(s.AttemptID) == "" || strings.TrimSpace(s.ProposalID) == "" {
		return nil, errors.New("missing submission identifier")
	}
	if s.BaseRevision != s.Plan.BaseRevision {
		return nil, errors.New("inconsistent base revision")
	}
	if !publicText(s.Summary, 300) {
		return nil, errors.New("invalid public summary")
	}
	if err := s.Plan.Validate(project, catalog); err != nil {
		return nil, err
	}
	if err := transcript.Validate(project); err != nil {
		return nil, err
	}
	if s.Evidence == nil || len(s.Evidence) != len(s.Plan.Scenes) {
		return nil, errors.New("expected one evidence entry per scene")
	}
	byScene := make(map[string]SceneEvidence, len(s.Evidence))
	for i, item := range s.Evidence {
		if _, exists := byScene[item.SceneID]; exists || !publicText(item.Reason, 120) ||
			item.SegmentIndex < 0 || item.SegmentIndex >= len(transcript.Segments) {
			return nil, fmt.Errorf("evidence %d: duplicate scene or invalid reason or segment", i)
		}
		byScene[item.SceneID] = item
	}
	resolved := make([]ResolvedEvidence, len(s.Plan.Scenes))
	for i, scene := range s.Plan.Scenes {
		item, ok := byScene[scene.ID]
		if !ok {
			return nil, fmt.Errorf("scene %d: missing evidence", i)
		}
		segment := transcript.Segments[item.SegmentIndex]
		// Plan validation bounded the sum. Adjacent half-open intervals do not overlap.
		if scene.StartMS >= segment.EndMS || segment.StartMS >= scene.StartMS+scene.DurationMS {
			return nil, fmt.Errorf("scene %d: evidence outside scene", i)
		}
		resolved[i] = ResolvedEvidence{SceneEvidence: item, TranscriptSegment: segment}
	}
	return resolved, nil
}
