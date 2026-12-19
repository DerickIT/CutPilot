package app

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"time"

	"cutpilot/internal/consent"
	"cutpilot/internal/domain"
	"cutpilot/internal/store"
	"cutpilot/internal/worker"
	"cutpilot/internal/workflow"
)

func (s *RunService) analyze(ctx context.Context, a *execution, p domain.Project, instruction string, permit consent.Permit) {
	t, err := s.transcribe(ctx, p, permit)
	if err == nil {
		err = store.SaveTranscript(ctx, a.db, a.id, s.owner, t)
	}
	if err == nil {
		var in workflow.ReviewContext
		in, err = s.inputs(ctx, a)
		if err == nil {
			in.NextAttempt = a.planningAttempt()
			var state *workflow.ReviewState
			state, err = workflow.NewReview(a.id, instruction, in)
			if err == nil {
				err = store.BeginPlanning(ctx, a.db, s.owner, state)
			}
		}
	}
	if err != nil {
		_ = store.FailAnalysis(context.Background(), a.db, a.id, s.owner)
		return
	}
	s.plan(ctx, a, instruction)
}
func (s *RunService) sameGeneration(a *execution) bool {
	s.ai.s.mu.Lock()
	defer s.ai.s.mu.Unlock()
	return a.generation == s.ai.s.llmRevision && a.scope.Model == s.ai.s.config.LLM.Model && a.scope.Endpoint == llmEndpoint(s.ai.s.config.LLM.BaseURL)
}
func (s *RunService) authorized(ctx context.Context, a *execution) bool {
	if s.gate == nil || !s.ai.VerifiedLLM() {
		return false
	}
	// The production scope callback probes the live source. Capture the key
	// generation too: re-testing a changed key cannot revive this attempt.
	if !s.sameGeneration(a) {
		return false
	}
	live, err := s.ai.Scope(ctx, a.project, "llm", "analysis")
	return err == nil && live == a.scope && s.gate.Recheck(a.llm, live) == nil
}
func (s *RunService) settle(a *execution, success bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, _ = store.UpdateReview(ctx, a.db, a.id, s.owner, func(state *workflow.ReviewState) (workflow.ReviewEffects, error) {
		return state.Settle(a.connection, a.id, a.attempt, success)
	})
}
func (s *RunService) plan(ctx context.Context, a *execution, instruction string) {
	if !s.authorized(ctx, a) {
		s.settle(a, false)
		return
	}
	profile, err := s.ai.Profile("llm")
	if err != nil {
		s.settle(a, false)
		return
	}
	key, err := s.ai.Key("llm")
	if err != nil || !s.sameGeneration(a) {
		s.settle(a, false)
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 125*time.Second)
	defer cancel()
	err = s.client.StartPlanning(ctx, a.attempt, worker.PlanningRequest{RunID: a.id, ProjectID: a.project, Instruction: instruction, ModelProfileID: "primary", Profile: worker.PlanningProfile{ModelID: profile.Model, BaseURL: strings.TrimSuffix(a.scope.Endpoint, chatRoute), APIKey: key, MaxOutputTokens: 4096}})
	key = ""
	if err != nil {
		s.settle(a, false)
		return
	}
	select {
	case ok := <-a.settled:
		s.settle(a, ok)
	case <-ctx.Done():
		_ = s.client.Close()
		s.settle(a, false)
	case <-s.client.Done():
		s.settle(a, false)
	}
}
func (s *RunService) event(e worker.Event) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a := s.active
	if a == nil || e.RunID != a.id {
		return
	}
	if e.Name == "agent.settled" {
		var p struct {
			Attempt string `json:"attempt_id"`
			OK      bool   `json:"ok"`
		}
		if json.Unmarshal(e.Payload, &p) == nil && p.Attempt == a.attempt {
			select {
			case a.settled <- p.OK:
			default:
			}
		}
	} else if e.Name == "render.progress" {
		var p FrameProgress
		if json.Unmarshal(e.Payload, &p) == nil && p.Total > 0 && p.Rendered >= 0 && p.Rendered <= p.Total {
			a.progress = &p
		}
	}
}
func (s *RunService) produce(ctx context.Context, a *execution) {
	live := func(ctx context.Context) (*workflow.ReviewState, workflow.ReviewContext, error) {
		in, err := s.inputs(ctx, a)
		if err != nil {
			return nil, in, err
		}
		state, err := store.LoadReview(ctx, a.db, a.id)
		return state, in, err
	}
	state, in, err := live(ctx)
	if err != nil {
		_ = store.AdvanceProduction(context.Background(), a.db, a.id, s.owner, workflow.Failed, nil)
		return
	}
	job := workflow.ProductionExport{FFmpeg: s.paths.FFmpeg, FFprobe: s.paths.FFprobe, ProjectDir: filepath.Dir(a.db), Live: live,
		Stage: func(stage string) error { return store.AdvanceProduction(ctx, a.db, a.id, s.owner, stage, nil) },
		Render: func(ctx context.Context, scene domain.Scene, p domain.Project, path string) (string, error) {
			width, height := 1920, 1080
			if p.Width < p.Height {
				width, height = height, width
			}
			result, err := s.client.Render(ctx, worker.RenderRequest{RunID: a.id, SceneID: scene.ID, TemplateID: scene.TemplateID, Props: map[string]string{"title": scene.Props.Title}, Width: width, Height: height, FPS: 30, DurationFrames: int((scene.DurationMS*30 + 999) / 1000), OutputPath: path, Runtime: worker.RenderRuntime{BrowserExecutable: s.browser(), FontPath: s.font(), OutputRoot: filepath.Dir(path)}})
			return result.OutputPath, err
		}}
	artifact, err := job.Run(ctx, state, in, func(ms int64) { s.mu.Lock(); a.composed = ms; s.mu.Unlock() })
	final, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err == nil {
		err = store.AdvanceProduction(final, a.db, a.id, s.owner, "completed", &artifact)
	}
	if err != nil {
		_ = store.AdvanceProduction(final, a.db, a.id, s.owner, workflow.Failed, nil)
	}
}
