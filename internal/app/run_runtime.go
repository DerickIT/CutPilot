package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"time"

	"cutpilot/internal/asr"
	"cutpilot/internal/consent"
	"cutpilot/internal/domain"
	"cutpilot/internal/validation"
	"cutpilot/internal/worker"
)

func (s *RunService) browser() string {
	if s.browserPath != "" {
		return s.browserPath
	}
	return filepath.Join(s.paths.Chromium, "chrome-headless-shell.exe")
}
func (s *RunService) font() string {
	if s.fontPath != "" {
		return s.fontPath
	}
	return filepath.Join(s.paths.Install, "assets", "fonts", "NotoSansSC-VF.ttf")
}
func regular(path string) bool {
	if !nativeLocalPath(path) {
		return false
	}
	i, e := os.Lstat(path)
	return e == nil && i.Mode().IsRegular() && i.Size() > 0
}

// Executable resources are installation constants, never UI or model paths.
func (s *RunService) resourceHash(profile AIProfile) (string, bool, error) {
	names := []string{s.paths.Worker, s.paths.Node, s.paths.FFmpeg, s.paths.FFprobe, s.browser(), s.font()}
	for _, rel := range []string{
		"assets/templates/chapter-title/manifest.json", "assets/templates/chapter-title/props.schema.json",
		"worker/src/agent/prompts/cutpilot-video-director.zh-CN.v1.md", "worker/src/agent/pi.mjs", "worker/src/agent/tools.mjs",
		"worker/src/render/index.mjs", "worker/src/render/chapter.mjs", "worker/src/render/entry.jsx", "worker/src/render/font.mjs",
		"worker/package.json", "worker/bun.lock",
	} {
		names = append(names, filepath.Join(s.paths.Install, rel))
	}
	h := sha256.New()
	for n, path := range names {
		if !regular(path) {
			return "", false, errRuntime
		}
		f, err := os.Open(path)
		if err != nil {
			return "", false, errRuntime
		}
		_, _ = fmt.Fprintf(h, "resource:%d;", n)
		_, err = io.Copy(h, f)
		ce := f.Close()
		if err != nil || ce != nil {
			return "", false, errRuntime
		}
	}
	data, err := os.ReadFile(names[6])
	if err != nil || validation.Check("template-manifest.schema.json", data) != nil {
		return "", false, errRuntime
	}
	var manifest struct {
		ID          string `json:"id"`
		Composition string `json:"composition_id"`
	}
	if json.Unmarshal(data, &manifest) != nil || manifest.ID != domain.ChapterTitle || manifest.Composition != "ChapterTitle" {
		return "", false, errRuntime
	}
	data, _ = json.Marshal(profile)
	h.Write(data)
	h.Write([]byte("1080p30/basic-ass/pi-1.10.0/remotion-4.0.550"))
	return fmt.Sprintf("%x", h.Sum(nil)), true, nil
}
func (s *RunService) connect(ctx context.Context) error {
	if s.client != nil {
		select {
		case <-s.client.Done():
			_ = s.client.Close()
			s.client = nil
		default:
			return nil
		}
	}
	if s.life.Err() != nil {
		return errRuntime
	}
	s.connection = fmt.Sprintf("connection-%d", time.Now().UnixNano())
	client, err := worker.Start(ctx, worker.Config{NodePath: s.paths.Node, EntryPath: s.paths.Worker, WorkDir: s.paths.Cache, ToolHandler: s.tool, OnEvent: s.event})
	if err != nil {
		return errRuntime
	}
	s.client = client
	return nil
}
func (s *RunService) capable(name string) bool {
	return s.client != nil && slices.Contains(s.client.Hello().Capabilities, name)
}
func (s *RunService) Readiness(ctx context.Context, pid string) RunReadiness {
	s.commands.Lock()
	defer s.commands.Unlock()
	return s.readiness(ctx, pid)
}
func (s *RunService) readiness(ctx context.Context, pid string) RunReadiness {
	out := RunReadiness{}
	// Revocation must remain available during planning and after restarting,
	// even if the model diagnostic or the runtime is no longer ready.
	if s.gate != nil {
		for _, kind := range []string{"asr", "llm"} {
			scope, err := s.ai.Scope(ctx, pid, kind, "analysis")
			if err != nil {
				continue
			}
			_, err = s.gate.Check(scope)
			if kind == "asr" {
				out.ASR = err == nil
			} else {
				out.LLM = err == nil
			}
		}
	}
	if s.busy() {
		out.Reason = errBusy.Error()
		return out
	}
	p, err := s.source(ctx, pid)
	if err != nil {
		out.Reason = errSource.Error()
		return out
	}
	profile, err := s.ai.Profile("llm")
	if err != nil {
		out.Reason = errAIConfig.Error()
		return out
	}
	_, out.Chapter, err = s.resources(profile)
	if err != nil {
		out.Reason = errRuntime.Error()
		return out
	}
	if !s.ai.VerifiedLLM() {
		out.Reason = "请先在 AI 设置完成当前模型的文本、工具与结构化结果验证"
		return out
	}
	if s.gate == nil {
		out.Reason = consent.ErrDenied.Error()
		return out
	}
	for _, kind := range []string{"asr", "llm"} {
		_, e := s.ai.Scope(ctx, p.ID, kind, "analysis")
		if e != nil {
			out.Reason = errAIConfig.Error()
			return out
		}
		if _, e = s.ai.Key(kind); e != nil {
			out.Reason = "请先配置语音识别与模型密钥"
			return out
		}
	}
	if s.connect(ctx) != nil || !s.capable("guided_review_v1") || !s.capable("remotion_chapter_v1") {
		out.Reason = errRuntime.Error()
		return out
	}
	out.Ready = true
	return out
}
func (s *RunService) audioPermit(ctx context.Context, p domain.Project) (consent.Permit, error) {
	scope, err := s.ai.Scope(ctx, p.ID, "asr", "analysis")
	if err != nil || scope != asr.GroqScope(p) {
		return consent.Permit{}, consent.ErrDenied
	}
	return s.gate.Check(scope)
}
func (s *RunService) groq(ctx context.Context, p domain.Project, permit consent.Permit) (domain.Transcript, error) {
	dir, err := os.MkdirTemp(s.paths.Cache, "asr-")
	if err != nil {
		return domain.Transcript{}, errRuntime
	}
	defer os.Remove(dir)
	job := asr.GroqJob{FFmpeg: s.paths.FFmpeg, FFprobe: s.paths.FFprobe, WorkDir: dir, Gate: s.gate,
		Current: func(ctx context.Context) (consent.Scope, error) {
			if _, err := s.source(ctx, p.ID); err != nil {
				return consent.Scope{}, err
			}
			return s.ai.Scope(ctx, p.ID, "asr", "analysis")
		},
		Key: func(context.Context) (string, error) { return s.ai.Key("asr") }}
	return job.Run(ctx, p, permit)
}
