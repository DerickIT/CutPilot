package worker

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"net/url"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// StartPlanning only acknowledges acceptance. A matching agent.settled event
// and persisted proposal must both be verified before advancing the workflow.
func (s *Supervisor) StartPlanning(ctx context.Context, attemptID string, p PlanningRequest) error {
	u, e := url.Parse(p.Profile.BaseURL)
	if !validID(p.ProjectID) || !validID(p.ModelProfileID) || !validID(p.Profile.ModelID) || len(p.Instruction) > 16000 || !utf8.ValidString(p.Instruction) || e != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || p.Profile.APIKey == "" || len(p.Profile.APIKey) > 1024 || strings.ContainsAny(p.Profile.APIKey, "\r\n\x00") || p.Profile.MaxOutputTokens < 0 || p.Profile.MaxOutputTokens > 16384 {
		return ErrProtocol
	}
	job, err := s.begin(p.RunID, p.ProjectID, attemptID, "planning", "guided_review_v1")
	if err != nil {
		return err
	}
	var raw json.RawMessage
	err = s.callID(ctx, attemptID, "agent.start", p, &raw)
	if err == nil {
		f, ok := object(raw)
		if !ok || len(f) != 1 || string(f["accepted"]) != "true" {
			err = ErrProtocol
		}
	}
	if err != nil {
		s.end(job)
		if ctx.Err() != nil {
			s.stop(ErrClosed)
		}
	}
	return err
}

// Render accepts only trusted host paths and approved chapter parameters.
func (s *Supervisor) Render(ctx context.Context, p RenderRequest) (RenderResult, error) {
	if !validID(p.SceneID) || !strings.HasPrefix(p.SceneID, "scene_") || p.TemplateID != "chapter-title@1" || len(p.Props) != 1 || strings.TrimSpace(p.Props["title"]) == "" || utf8.RuneCountInString(p.Props["title"]) > 40 || !utf8.ValidString(p.Props["title"]) || p.FPS != 30 || p.DurationFrames < 9 || p.DurationFrames > 450 || !(p.Width == 1080 && p.Height == 1920 || p.Width == 1920 && p.Height == 1080) {
		return RenderResult{}, ErrProtocol
	}
	for _, path := range []string{p.OutputPath, p.Runtime.BrowserExecutable, p.Runtime.FontPath, p.Runtime.OutputRoot} {
		if !filepath.IsAbs(path) || len(filepath.VolumeName(path)) > 2 {
			return RenderResult{}, ErrProtocol
		}
	}
	if filepath.Clean(filepath.Dir(p.OutputPath)) != filepath.Clean(p.Runtime.OutputRoot) || strings.ToLower(filepath.Ext(p.OutputPath)) != ".mov" {
		return RenderResult{}, ErrProtocol
	}
	job, err := s.begin(p.RunID, "", "go-"+rand.Text(), "render", "remotion_chapter_v1")
	if err != nil {
		return RenderResult{}, err
	}
	s.mu.Lock()
	job.scene, job.frames = p.SceneID, p.DurationFrames
	s.mu.Unlock()
	defer s.end(job)
	var raw json.RawMessage
	err = s.callID(ctx, job.attempt, "render.segment", p, &raw)
	if err != nil {
		if ctx.Err() != nil {
			s.stop(ErrClosed)
		}
		return RenderResult{}, err
	}
	var result RenderResult
	f, ok := object(raw)
	if !ok || len(f) != 4 || json.Unmarshal(raw, &result) != nil || result.SceneID != p.SceneID || result.OutputPath != p.OutputPath || result.RenderedFrames != p.DurationFrames || result.TotalFrames != p.DurationFrames {
		s.stop(ErrProtocol)
		return RenderResult{}, ErrProtocol
	}
	return result, nil
}

// Abort revokes local tool access first; cancellation never replays requests.
func (s *Supervisor) Abort(ctx context.Context, runID string) error {
	s.mu.Lock()
	job := s.job
	if job == nil || job.run != runID {
		s.mu.Unlock()
		return ErrRejected
	}
	job.cancel()
	s.mu.Unlock()
	var raw json.RawMessage
	err := s.call(ctx, "agent.abort", map[string]string{"run_id": runID}, &raw)
	if err == nil {
		f, ok := object(raw)
		if !ok || len(f) != 1 || string(f["acknowledged"]) != "true" {
			err = ErrProtocol
		}
	}
	if err != nil {
		s.stop(ErrClosed)
	}
	return err
}
