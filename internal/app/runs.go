package app

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sync"
	"time"
	"unicode/utf8"

	"cutpilot/internal/consent"
	"cutpilot/internal/domain"
	"cutpilot/internal/media"
	"cutpilot/internal/project"
	"cutpilot/internal/store"
	"cutpilot/internal/validation"
	"cutpilot/internal/worker"
	"cutpilot/internal/workflow"
)

var runPattern = regexp.MustCompile(`^run_([a-f0-9]{32})_[a-f0-9]{32}$`)
var errRun = errors.New("无法读取任务，请检查项目和任务状态")
var errSource = errors.New("源视频不可用或已更改，请重新导入")
var errRuntime = errors.New("本机运行组件缺失或校验失败，请检查运行环境")

type RunSnapshot struct {
	ProjectID  string                   `json:"project_id"`
	RunID      string                   `json:"run_id"`
	Status     string                   `json:"status"`
	Stage      string                   `json:"stage"`
	LastSeq    int64                    `json:"last_seq"`
	Review     *workflow.ReviewSnapshot `json:"review"`
	OutputPath string                   `json:"output_path,omitempty"`
	Progress   *FrameProgress           `json:"progress,omitempty"`
	ComposedMS int64                    `json:"composed_ms,omitempty"`
}
type FrameProgress struct {
	SceneID  string `json:"scene_id"`
	Rendered int    `json:"rendered_frames"`
	Total    int    `json:"total_frames"`
}
type RunReadiness struct {
	Ready   bool   `json:"ready"`
	Reason  string `json:"reason"`
	Chapter bool   `json:"chapter_title"`
	ASR     bool   `json:"asr_consent"`
	LLM     bool   `json:"llm_consent"`
}
type runWorker interface {
	Hello() worker.HelloResult
	StartPlanning(context.Context, string, worker.PlanningRequest) error
	Render(context.Context, worker.RenderRequest) (worker.RenderResult, error)
	Done() <-chan struct{}
	Close() error
}
type execution struct {
	id, db, project, attempt, connection string
	llm                                  consent.Permit
	scope                                consent.Scope
	generation                           uint64
	settled                              chan bool
	progress                             *FrameProgress
	composed                             int64
	cancel                               context.CancelFunc
	done                                 chan struct{}
}

// commands serializes admission with shutdown, never held for a provider call.
// The pipe reader and snapshot polling never take it. Only one active task can
// own the single Node process. Human review holds neither worker nor lease.
type RunService struct {
	library               *project.Library
	paths                 NativePaths
	ai                    AIProviderAccess
	gate                  *consent.Gate
	owner                 string
	life                  context.Context
	stop                  context.CancelFunc
	commands              sync.Mutex
	wg                    sync.WaitGroup
	client                runWorker
	connection            string
	mu                    sync.Mutex
	active                *execution
	probe                 func(context.Context, string, string) (media.Info, error)
	transcribe            func(context.Context, domain.Project, consent.Permit) (domain.Transcript, error)
	resources             func(AIProfile) (string, bool, error)
	browserPath, fontPath string
	notify                func(string)
}

func NewRunService(l *project.Library, paths NativePaths, ai *AIService, gate *consent.Gate) *RunService {
	life, stop := context.WithCancel(context.Background())
	s := &RunService{library: l, paths: paths, ai: ProviderAccess(ai), gate: gate, owner: newRunOwner(), life: life, stop: stop, probe: media.Probe}
	s.transcribe = s.groq
	s.resources = s.resourceHash
	return s
}
func CloseRunService(s *RunService) {
	s.commands.Lock()
	defer s.commands.Unlock()
	s.stop()
	if s.client != nil {
		_ = s.client.Close()
	}
	s.wg.Wait()
}
func (s *RunService) locate(ctx context.Context, id string) (string, string, error) {
	m := runPattern.FindStringSubmatch(id)
	if m == nil {
		return "", "", errRun
	}
	pid := "prj_" + m[1]
	db, err := s.library.DatabasePath(ctx, pid)
	if err != nil {
		return "", "", errRun
	}
	return pid, db, nil
}
func (s *RunService) Latest(ctx context.Context, pid string) (string, error) {
	db, err := s.library.DatabasePath(ctx, pid)
	if err != nil {
		return "", errRun
	}
	id, err := store.LatestRunID(ctx, db)
	if err != nil {
		return "", errRun
	}
	if id != "" {
		if m := runPattern.FindStringSubmatch(id); m == nil || "prj_"+m[1] != pid {
			return "", errRun
		}
		if err := s.reopenOrphan(ctx, db, id); err != nil {
			return "", errRun
		}
	}
	return id, nil
}
func (s *RunService) GetSnapshot(ctx context.Context, id string) (RunSnapshot, error) {
	var out RunSnapshot
	pid, db, err := s.locate(ctx, id)
	if err != nil {
		return out, err
	}
	if err := s.reopenOrphan(ctx, db, id); err != nil {
		return out, errRun
	}
	p, status, stage, seq, err := store.AnalysisView(ctx, db, id)
	if err == nil && p == pid {
		if status == "analysis_ready" {
			status = workflow.Running
		}
		return RunSnapshot{ProjectID: pid, RunID: id, Status: status, Stage: stage, LastSeq: seq}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return out, errRun
	}
	state, seq, stage, path, err := store.ReviewView(ctx, db, id)
	if err != nil || state.ProjectID != pid {
		return out, errRun
	}
	out = RunSnapshot{ProjectID: pid, RunID: id, Status: state.Status, Stage: stage, LastSeq: seq, OutputPath: path, Review: state.Snapshot()}
	s.mu.Lock()
	defer s.mu.Unlock()
	if a := s.active; a != nil && a.id == id && state.Status == workflow.Running {
		if stage == "render" {
			out.Progress = a.progress
		}
		if stage == "compose" {
			out.ComposedMS = a.composed
		}
	}
	return out, nil
}
func (s *RunService) ListEvents(ctx context.Context, id string, after int64) ([]store.RunEvent, error) {
	_, db, err := s.locate(ctx, id)
	if err != nil {
		return nil, err
	}
	events, err := store.ReviewEvents(ctx, db, id, after)
	if err != nil {
		return nil, errRun
	}
	return events, nil
}
func (s *RunService) busy() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.active != nil || s.life.Err() != nil
}
func (s *RunService) launch(a *execution, work func(context.Context)) {
	ctx, cancel := context.WithCancel(s.life)
	a.cancel = cancel
	a.done = make(chan struct{})
	s.mu.Lock()
	s.active = a
	s.mu.Unlock()
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		defer cancel()
		defer close(a.done)
		defer func() { s.mu.Lock(); s.active = nil; s.mu.Unlock(); s.notifyRun(a.id) }()
		work(ctx)
	}()
}
func (s *RunService) source(ctx context.Context, pid string) (domain.Project, error) {
	p, err := s.library.Get(ctx, pid)
	if err != nil || p.MissingSource {
		return domain.Project{}, errSource
	}
	i, err := s.probe(ctx, s.paths.FFprobe, p.SourcePath)
	if err != nil || i.SHA256 != p.SourceHash || i.DurationMS != p.DurationMS || i.Width != p.Width || i.Height != p.Height {
		return domain.Project{}, errSource
	}
	return p.Project, nil
}
func (s *RunService) inputs(ctx context.Context, a *execution) (workflow.ReviewContext, error) {
	var in workflow.ReviewContext
	p, err := s.source(ctx, a.project)
	if err != nil {
		return in, err
	}
	t, err := store.LoadTranscript(ctx, a.db, a.id)
	if err != nil {
		return in, errRun
	}
	profile, err := s.ai.Profile("llm")
	if err != nil {
		return in, errAIConfig
	}
	hash, chapter, err := s.resources(profile)
	if err != nil {
		return in, errRuntime
	}
	return workflow.ReviewContext{Project: p, Transcript: t, Catalog: domain.TemplateCatalog{domain.ChapterTitle: chapter}, ResourcesHash: hash, Now: time.Now()}, nil
}
func (s *RunService) newAttempt(ctx context.Context, a *execution) error {
	if s.gate == nil || !s.ai.VerifiedLLM() {
		return errAIConfig
	}
	scope, err := s.ai.Scope(ctx, a.project, "llm", "analysis")
	if err != nil {
		return consent.ErrDenied
	}
	permit, err := s.gate.Check(scope)
	if err != nil {
		return consent.ErrDenied
	}
	s.ai.s.mu.Lock()
	a.generation = s.ai.s.llmRevision
	s.ai.s.mu.Unlock()
	a.attempt = "go-" + rand.Text()
	a.connection = s.connection
	a.scope = scope
	a.llm = permit
	a.settled = make(chan bool, 1)
	return nil
}
func (a *execution) planningAttempt() workflow.PlanningAttempt {
	return workflow.PlanningAttempt{ID: a.attempt, ConnectionID: a.connection, Authorized: a.attempt != ""}
}
func (s *RunService) Start(ctx context.Context, pid, instruction, requestID string) (string, error) {
	if requestID == "" || len(requestID) > 128 || !utf8.ValidString(requestID) || !utf8.ValidString(instruction) || utf8.RuneCountInString(instruction) > 2000 {
		return "", validation.ErrInvalid
	}
	db, err := s.library.DatabasePath(ctx, pid)
	if err != nil {
		return "", errRun
	}
	digest := sha256.Sum256([]byte(requestID))
	id := fmt.Sprintf("run_%s_%x", pid[4:], digest[:16])
	s.commands.Lock()
	defer s.commands.Unlock()
	exists, err := store.AnalysisExists(ctx, db, id, instruction)
	if err != nil {
		return "", workflow.ErrConflict
	}
	if exists {
		return id, nil
	}
	if s.busy() {
		return "", errBusy
	}
	ready := s.readiness(ctx, pid)
	if !ready.Ready {
		return "", errors.New(ready.Reason)
	}
	p, err := s.source(ctx, pid)
	if err != nil {
		return "", err
	}
	a := &execution{id: id, db: db, project: pid}
	if err = s.newAttempt(ctx, a); err != nil {
		return "", err
	}
	audio, err := s.audioPermit(ctx, p)
	if err != nil {
		return "", err
	}
	created, err := store.BeginAnalysis(ctx, db, id, instruction, s.owner)
	if err != nil {
		return "", workflow.ErrConflict
	}
	if created {
		s.launch(a, func(ctx context.Context) { s.analyze(ctx, a, p, instruction, audio) })
	}
	s.notifyRun(id)
	return id, nil
}
func (s *RunService) ReviewPlan(ctx context.Context, raw json.RawMessage) (workflow.ReviewReceipt, error) {
	var cmd domain.ReviewCommand
	var zero workflow.ReviewReceipt
	if validation.Check("review-command.schema.json", raw) != nil || json.Unmarshal(raw, &cmd) != nil || cmd.Validate() != nil || len(cmd.RequestID) > 128 {
		return zero, validation.ErrInvalid
	}
	pid, db, err := s.locate(ctx, cmd.RunID)
	if err != nil {
		return zero, err
	}
	s.commands.Lock()
	defer s.commands.Unlock()
	state, err := store.LoadReview(ctx, db, cmd.RunID)
	if err != nil || state.ProjectID != pid {
		return zero, errRun
	}
	if _, ok := state.Commands[cmd.RequestID]; ok {
		r, _, err := state.ReviewPlan(cmd, workflow.ReviewContext{Project: domain.Project{ID: pid}})
		return r, err
	}
	if s.busy() {
		return zero, errBusy
	}
	a := &execution{id: cmd.RunID, db: db, project: pid}
	in, err := s.inputs(ctx, a)
	if err != nil {
		return zero, err
	}
	if cmd.Action == domain.ReviewRegenerate {
		if s.connect(ctx) != nil {
			return zero, errRuntime
		}
		if err = s.newAttempt(ctx, a); err != nil {
			return zero, err
		}
		in.NextAttempt = a.planningAttempt()
	} else if cmd.Action == domain.ReviewConfirm && state.EffectivePlan != nil && len(state.EffectivePlan.Scenes) > 0 {
		if s.connect(ctx) != nil || !s.capable("remotion_chapter_v1") {
			return zero, errRuntime
		}
	}
	var receipt workflow.ReviewReceipt
	effects, err := store.UpdateReview(ctx, db, a.id, s.owner, func(cur *workflow.ReviewState) (workflow.ReviewEffects, error) {
		r, e, err := cur.ReviewPlan(cmd, in)
		receipt = r
		return e, err
	})
	if err != nil {
		return zero, workflow.ErrConflict
	}
	s.notifyRun(cmd.RunID)
	switch effects.Dispatch {
	case workflow.StartPlanning:
		s.launch(a, func(ctx context.Context) { s.plan(ctx, a, *cmd.Instruction) })
	case workflow.StartRender, workflow.StartCompose:
		s.launch(a, func(ctx context.Context) { s.produce(ctx, a, false) })
	}
	return receipt, nil
}
