// Package workflow owns the Go-side state transitions, not the storage or RPC layer.
package workflow

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"cutpilot/internal/domain"
)

var (
	ErrConflict     = errors.New("E_CONFLICT")
	ErrUnauthorized = errors.New("E_AUTH")
)

const (
	Running              = "running"
	AwaitingConfirmation = "awaiting_confirmation"
	Interrupted          = "interrupted"
	Cancelled            = "cancelled"
	Failed               = "failed"
)

// ReviewContext is supplied by Go, never by a worker or Wails DTO. ResourcesHash
// covers verified template/assets, preset, profile, prompt and skill versions.
// NextAttempt is only used when starting a new, explicitly authorized analysis.
type ReviewContext struct {
	Project       domain.Project
	Transcript    domain.Transcript
	Catalog       domain.TemplateCatalog
	ResourcesHash string
	NextAttempt   PlanningAttempt
	Now           time.Time
}

type PlanningAttempt struct {
	ID, ConnectionID string
	Authorized       bool // Go's D02 check; recheck immediately before any external call.
}

// A transition runs on a private copy loaded in a single-writer transaction.
// Persist state, immutable revision/receipt rows, lease changes and Events together.
// Only the winning commit may act on Dispatch. Never persist/replay Dispatch.
type ReviewEffects struct {
	Events   []string    // event types only; attach run, revision and status, not plan text
	Lease    ReviewLease // compare-and-set inside the transaction; zero means unchanged
	Dispatch ReviewDispatch
}

type ReviewLease string

const (
	AcquireLease ReviewLease = "acquire"
	ReleaseLease ReviewLease = "release"
)

type ReviewDispatch string

const (
	StartPlanning    ReviewDispatch = "start_planning"
	StartRender      ReviewDispatch = "start_render"
	StartCompose     ReviewDispatch = "start_compose"     // zero render tasks
	ContinueApproved ReviewDispatch = "continue_approved" // consult downstream checkpoints
	StopExecution    ReviewDispatch = "stop_execution"
)

type ProposalReceipt struct {
	Accepted   bool   `json:"accepted"`
	ProposalID string `json:"proposal_id"`
	Revision   int64  `json:"revision"`
}

type ReviewReceipt struct {
	RunID    string `json:"run_id"`
	Revision int64  `json:"revision"`
	Status   string `json:"status"`
}

type Recorded[T any] struct {
	PayloadHash string
	Receipt     T
}

type Approval struct {
	RunID, RequestID    string
	Revision            int64
	InputHash, PlanHash string
	ApprovedAt          time.Time
}

// ReviewState is a per-run checkpoint, not a public DTO. The candidate stays
// immutable through selection. At approval EffectivePlan becomes the final plan.
// Archive old versions in the store before replacing the current checkpoint.
type ReviewState struct {
	ProjectID, RunID, Instruction             string
	Revision                                  int64
	Status, PlanStep                          string
	AttemptID, ConnectionID, SettledAttemptID string
	InputHash, PlanHash                       string
	Candidate                                 *domain.PlanSubmission
	Evidence                                  []domain.ResolvedEvidence
	EffectivePlan                             *domain.EditPlan
	Approval                                  *Approval
	Attempts                                  map[string]bool
	Proposals                                 map[string]Recorded[ProposalReceipt]
	Commands                                  map[string]Recorded[ReviewReceipt]
}

// NewReview enters plan after Start idempotency, lease and transcript checks.
// The caller starts this initial attempt once, only after committing the new run.
func NewReview(runID, instruction string, ctx ReviewContext) (*ReviewState, error) {
	if strings.TrimSpace(runID) == "" || strings.TrimSpace(ctx.Project.ID) == "" {
		return nil, ErrConflict
	}
	s := &ReviewState{ProjectID: ctx.Project.ID, RunID: runID, Attempts: make(map[string]bool),
		Proposals: make(map[string]Recorded[ProposalReceipt]), Commands: make(map[string]Recorded[ReviewReceipt])}
	if err := s.beginAttempt(instruction, ctx); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *ReviewState) beginAttempt(instruction string, ctx ReviewContext) error {
	a := ctx.NextAttempt
	if !a.Authorized {
		return ErrUnauthorized
	}
	if strings.TrimSpace(a.ID) == "" || strings.TrimSpace(a.ConnectionID) == "" || s.Attempts == nil || s.Attempts[a.ID] {
		return ErrConflict
	}
	if err := ctx.Transcript.Validate(ctx.Project); err != nil {
		return err
	}
	hash := ctx.inputHash(instruction)
	if hash == "" {
		return ErrConflict
	}
	s.Status, s.PlanStep = Running, Running
	s.Attempts[a.ID] = true
	s.AttemptID, s.ConnectionID, s.SettledAttemptID = a.ID, a.ConnectionID, ""
	s.Instruction, s.InputHash, s.PlanHash = instruction, hash, ""
	s.Candidate, s.Evidence, s.EffectivePlan = nil, nil, nil
	return nil
}

// Inputs exclude paths, wall time, authorization and connection identity.
func (ctx ReviewContext) inputHash(instruction string) string {
	if strings.TrimSpace(ctx.ResourcesHash) == "" {
		return ""
	}
	p := ctx.Project
	return digest([]any{p.ID, p.SourceHash, p.DurationMS, p.Width, p.Height,
		ctx.Transcript, instruction, ctx.Catalog, ctx.ResourcesHash})
}

// A malformed raw transcript word cannot produce a usable fingerprint.
func digest(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return ""
	}
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

func (s *ReviewState) active(connection, run, attempt string) bool {
	return s.RunID == run && s.AttemptID == attempt && s.Attempts[attempt] &&
		connection != "" && s.ConnectionID == connection && (s.Status == Running || s.Status == AwaitingConfirmation)
}

func (s *ReviewState) Submit(connection string, p domain.PlanSubmission, ctx ReviewContext) (ProposalReceipt, ReviewEffects, error) {
	var none ProposalReceipt
	if !s.active(connection, p.RunID, p.AttemptID) || s.ProjectID != ctx.Project.ID || p.Plan.ProjectID != s.ProjectID {
		return none, ReviewEffects{}, ErrConflict
	}
	hash := digest(p)
	if old, ok := s.Proposals[p.ProposalID]; ok {
		if old.PayloadHash != hash {
			return none, ReviewEffects{}, ErrConflict
		}
		return old.Receipt, ReviewEffects{}, nil
	}
	if s.Status != Running || s.PlanStep != Running || s.Candidate != nil || s.Proposals == nil ||
		s.Revision != p.BaseRevision || s.Revision == math.MaxInt64 || s.InputHash == "" || s.InputHash != ctx.inputHash(s.Instruction) {
		return none, ReviewEffects{}, ErrConflict
	}
	evidence, err := p.Validate(ctx.Project, ctx.Transcript, ctx.Catalog)
	if err != nil {
		return none, ReviewEffects{}, err
	}
	p.Plan.Scenes, p.Evidence = slices.Clone(p.Plan.Scenes), slices.Clone(p.Evidence)
	s.Candidate, s.Evidence = &p, evidence
	plan := p.Plan
	plan.Scenes = slices.Clone(plan.Scenes)
	s.EffectivePlan, s.PlanHash = &plan, digest(plan)
	s.Revision++
	r := ProposalReceipt{true, p.ProposalID, s.Revision}
	s.Proposals[p.ProposalID] = Recorded[ProposalReceipt]{hash, r}
	return r, ReviewEffects{Events: []string{"plan.proposed"}}, nil
}

// Settle handles the terminal event, not agent.start's ACK. An unsuccessful or
// empty attempt cannot be revived by a later success event.
func (s *ReviewState) Settle(connection, run, attempt string, ok bool) (ReviewEffects, error) {
	if !s.active(connection, run, attempt) || s.Status != Running || s.PlanStep != Running {
		return ReviewEffects{}, ErrConflict
	}
	if !ok || s.Candidate == nil || s.Candidate.AttemptID != attempt {
		s.Status, s.PlanStep = Failed, Failed
		return ReviewEffects{Events: []string{"stage.failed"}, Lease: ReleaseLease}, nil
	}
	s.SettledAttemptID = attempt
	s.Status, s.PlanStep = AwaitingConfirmation, "pending"
	return ReviewEffects{Events: []string{"plan.review_ready"}, Lease: ReleaseLease}, nil
}
