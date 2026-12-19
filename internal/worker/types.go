package worker

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

var ErrBusy = errors.New("E_CONFLICT: worker already has an active job")
var ErrCapability = errors.New("worker capability unavailable")

type Event struct {
	RunID     string
	Name      string
	Payload   json.RawMessage
	AttemptID string `json:"-"` // host identity captured before enqueue, never supplied by the model
}
type PlanningProfile struct {
	ModelID         string `json:"model_id"`
	BaseURL         string `json:"base_url"`
	APIKey          string `json:"apiKey"`
	MaxOutputTokens int    `json:"max_output_tokens,omitempty"`
}
type PlanningRequest struct {
	RunID          string          `json:"run_id"`
	ProjectID      string          `json:"project_id"`
	Instruction    string          `json:"instruction"`
	ModelProfileID string          `json:"model_profile_id"`
	Profile        PlanningProfile `json:"profile"`
}
type RenderRuntime struct {
	BrowserExecutable string `json:"browserExecutable"`
	FontPath          string `json:"fontPath"`
	OutputRoot        string `json:"outputRoot"`
}
type RenderRequest struct {
	RunID          string            `json:"run_id"`
	SceneID        string            `json:"scene_id"`
	TemplateID     string            `json:"template_id"`
	Props          map[string]string `json:"props"`
	Width          int               `json:"width"`
	Height         int               `json:"height"`
	FPS            int               `json:"fps"`
	DurationFrames int               `json:"duration_frames"`
	OutputPath     string            `json:"output_path"`
	Runtime        RenderRuntime     `json:"runtime"`
}
type RenderResult struct {
	SceneID        string `json:"scene_id"`
	OutputPath     string `json:"output_path"`
	RenderedFrames int    `json:"rendered_frames"`
	TotalFrames    int    `json:"total_frames"`
}
type activeJob struct {
	run, project, attempt, kind, scene string
	frames                             int
	accepted                           bool
	ctx                                context.Context
	cancel                             context.CancelFunc
}

func validID(s string) bool {
	return s != "" && len(s) <= 128 && strings.TrimSpace(s) == s && !strings.ContainsAny(s, "\x00\r\n") && utf8.ValidString(s)
}
func (s *Supervisor) begin(run, project, attempt, kind, capability string) (*activeJob, error) {
	if !validID(run) || !validID(attempt) {
		return nil, ErrProtocol
	}
	if !slices.Contains(s.hello.Capabilities, capability) {
		return nil, ErrCapability
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped != nil {
		return nil, s.stopped
	}
	if s.job != nil {
		return nil, ErrBusy
	}
	ctx, cancel := context.WithCancel(s.life)
	job := &activeJob{run: run, project: project, attempt: attempt, kind: kind, ctx: ctx, cancel: cancel}
	s.job = job
	return job, nil
}
func (s *Supervisor) end(job *activeJob) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.job == job {
		s.job = nil
		job.cancel()
	}
}
