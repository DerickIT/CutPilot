package workflow

import (
	"slices"

	"cutpilot/internal/domain"
)

func (s *ReviewState) hasApproval() bool {
	a := s.Approval
	if a == nil || s.PlanStep != "succeeded" || a.RunID != s.RunID || a.Revision != s.Revision ||
		a.ApprovedAt.IsZero() || a.InputHash != s.InputHash || a.PlanHash != s.PlanHash {
		return false
	}
	cmd := domain.ReviewCommand{Action: domain.ReviewConfirm, RunID: s.RunID, RequestID: a.RequestID, Revision: s.Revision}
	row, ok := s.Commands[a.RequestID]
	return ok && row.PayloadHash == digest(cmd) && row.Receipt == (ReviewReceipt{s.RunID, s.Revision, Running})
}

// ApprovedPlan is mandatory on *each* render or compose entry, including cache
// hits. ctx must reflect freshly verified files and resources, not the checkpoint.
func (s *ReviewState) ApprovedPlan(ctx ReviewContext) (domain.EditPlan, error) {
	if s.Status != Running || !s.hasApproval() {
		return domain.EditPlan{}, ErrConflict
	}
	if err := s.verifyPlan(ctx); err != nil {
		return domain.EditPlan{}, err
	}
	plan := *s.EffectivePlan
	plan.Scenes = slices.Clone(plan.Scenes)
	return plan, nil
}

// Reopen is for startup after proving the execution lease has no live owner.
// Neither reopening nor waiting for a person starts work or grants approval.
func (s *ReviewState) Reopen() ReviewEffects {
	if s.Status != Running {
		return ReviewEffects{}
	}
	s.Status = Interrupted
	if s.PlanStep == Running {
		s.PlanStep = Interrupted
	}
	return ReviewEffects{Events: []string{"run.interrupted"}, Lease: ReleaseLease}
}

// Resume is manual. A missing successful settle is an ambiguous paid attempt:
// leave it interrupted for explicit abandonment, never infer success or retry.
func (s *ReviewState) Resume(ctx ReviewContext) (ReviewEffects, error) {
	if ctx.Project.ID != s.ProjectID {
		return ReviewEffects{}, ErrConflict
	}
	if s.Status == AwaitingConfirmation {
		return ReviewEffects{}, nil
	}
	if s.Status != Interrupted || !s.settled() {
		return ReviewEffects{}, ErrConflict
	}
	if !s.hasApproval() || s.verifyPlan(ctx) != nil {
		// Retain immutable historical rows. A changed input still prevents
		// select/confirm; only explicit regeneration may bind new inputs.
		s.Approval = nil
		s.Status, s.PlanStep = AwaitingConfirmation, "pending"
		return ReviewEffects{Events: []string{"plan.review_ready"}}, nil
	}
	s.Status = Running
	return ReviewEffects{Events: []string{"run.resumed"}, Lease: AcquireLease, Dispatch: ContinueApproved}, nil
}

func (s *ReviewState) Cancel() (ReviewEffects, error) {
	switch s.Status {
	case Cancelled:
		return ReviewEffects{}, nil
	case Running, AwaitingConfirmation, Interrupted, Failed:
	default:
		return ReviewEffects{}, ErrConflict
	}
	effect := ReviewEffects{Events: []string{"run.cancelled"}}
	if s.Status == Running {
		effect.Lease, effect.Dispatch = ReleaseLease, StopExecution
	}
	if s.PlanStep == Running {
		s.PlanStep = Interrupted
	}
	s.Status = Cancelled
	return effect, nil
}
