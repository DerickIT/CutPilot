package workflow

import (
	"math"
	"slices"

	"cutpilot/internal/domain"
)

// ReviewPlan is a UI-to-Go operation only. The caller must condition any change
// to running on acquiring the run lease in the same transaction. Replays return
// the original receipt even when the version has since advanced.
func (s *ReviewState) ReviewPlan(cmd domain.ReviewCommand, ctx ReviewContext) (ReviewReceipt, ReviewEffects, error) {
	var none ReviewReceipt
	if cmd.RunID != s.RunID || ctx.Project.ID != s.ProjectID || s.Commands == nil {
		return none, ReviewEffects{}, ErrConflict
	}
	hash := digest(cmd)
	if old, ok := s.Commands[cmd.RequestID]; ok {
		if old.PayloadHash != hash {
			return none, ReviewEffects{}, ErrConflict
		}
		return old.Receipt, ReviewEffects{}, nil
	}
	if err := cmd.Validate(); err != nil {
		return none, ReviewEffects{}, err
	}
	if s.Status != AwaitingConfirmation || s.PlanStep != "pending" || s.Approval != nil ||
		cmd.Revision != s.Revision || !s.settled() || (s.Revision == math.MaxInt64 && cmd.Action != domain.ReviewConfirm) {
		return none, ReviewEffects{}, ErrConflict
	}
	var effect ReviewEffects
	switch cmd.Action {
	case domain.ReviewRegenerate:
		// Explicitly replacing a stale proposal may use updated inputs. No other
		// command may silently switch the source, transcript or resources.
		if err := s.beginAttempt(*cmd.Instruction, ctx); err != nil {
			return none, ReviewEffects{}, err
		}
		s.Revision++
		effect = ReviewEffects{Events: []string{"plan.regeneration_requested"}, Lease: AcquireLease, Dispatch: StartPlanning}
	case domain.ReviewSelect:
		if err := s.verifyPlan(ctx); err != nil {
			return none, ReviewEffects{}, err
		}
		plan, err := s.Candidate.Plan.Select(cmd, ctx.Project, ctx.Catalog)
		if err != nil {
			return none, ReviewEffects{}, err
		}
		s.EffectivePlan, s.PlanHash = &plan, digest(plan)
		s.Revision++
		effect.Events = []string{"plan.selection_changed"}
	case domain.ReviewConfirm:
		if ctx.Now.IsZero() {
			return none, ReviewEffects{}, ErrConflict
		}
		if err := s.verifyPlan(ctx); err != nil {
			return none, ReviewEffects{}, err
		}
		s.Approval = &Approval{RunID: s.RunID, RequestID: cmd.RequestID, Revision: s.Revision,
			InputHash: s.InputHash, PlanHash: s.PlanHash, ApprovedAt: ctx.Now.UTC()}
		s.Status, s.PlanStep = Running, "succeeded"
		effect = ReviewEffects{Events: []string{"plan.confirmed", "stage.completed"}, Lease: AcquireLease, Dispatch: StartRender}
		if len(s.EffectivePlan.Scenes) == 0 {
			effect.Dispatch = StartCompose
		}
	}
	r := ReviewReceipt{s.RunID, s.Revision, s.Status}
	s.Commands[cmd.RequestID] = Recorded[ReviewReceipt]{hash, r}
	return r, effect, nil
}

func (s *ReviewState) settled() bool {
	p := s.Candidate
	return p != nil && p.RunID == s.RunID && p.AttemptID == s.AttemptID && s.Attempts[s.AttemptID] &&
		s.SettledAttemptID == s.AttemptID && p.Plan.ProjectID == s.ProjectID && s.EffectivePlan != nil
}

// Recheck both the immutable candidate and the plan actually shown. A working
// selection must still be derivable from the full proposal in candidate order.
func (s *ReviewState) verifyPlan(ctx ReviewContext) error {
	if !s.settled() || s.ProjectID != ctx.Project.ID || s.InputHash == "" || s.InputHash != ctx.inputHash(s.Instruction) {
		return ErrConflict
	}
	p := s.Candidate
	record, ok := s.Proposals[p.ProposalID]
	if !ok || record.PayloadHash != digest(p) || record.Receipt.Revision != p.BaseRevision+1 || record.Receipt.Revision > s.Revision ||
		s.PlanHash == "" || s.PlanHash != digest(s.EffectivePlan) {
		return ErrConflict
	}
	evidence, err := p.Validate(ctx.Project, ctx.Transcript, ctx.Catalog)
	if err != nil {
		return err
	}
	if !slices.Equal(evidence, s.Evidence) {
		return ErrConflict
	}
	cmd := domain.ReviewCommand{RunID: s.RunID, RequestID: "verify", Revision: s.Revision, Action: domain.ReviewSelect,
		SceneIDs: s.sceneIDs(), CaptionsEnabled: &s.EffectivePlan.Captions.Enabled}
	plan, err := p.Plan.Select(cmd, ctx.Project, ctx.Catalog)
	if err != nil {
		return err
	}
	if digest(plan) != s.PlanHash {
		return ErrConflict
	}
	return nil
}

func (s *ReviewState) sceneIDs() []string {
	ids := make([]string, len(s.EffectivePlan.Scenes))
	for i, scene := range s.EffectivePlan.Scenes {
		ids[i] = scene.ID
	}
	return ids
}

// ReviewSnapshot is the review portion of GetSnapshot. It contains no paths,
// connection IDs, authorization, receipt history or dispatch instructions.
type ReviewSnapshot struct {
	Revision         int64                     `json:"revision"`
	ProposalID       string                    `json:"proposal_id"`
	Summary          string                    `json:"summary"`
	Candidate        domain.EditPlan           `json:"candidate"`
	Evidence         []domain.ResolvedEvidence `json:"evidence"`
	SceneIDs         []string                  `json:"scene_ids"`
	CaptionsEnabled  bool                      `json:"captions_enabled"`
	EffectivePlan    domain.EditPlan           `json:"effective_plan"`
	ApprovedRevision *int64                    `json:"approved_revision"`
}

func (s *ReviewState) Snapshot() *ReviewSnapshot {
	if !s.settled() {
		return nil
	}
	p := s.Candidate
	v := &ReviewSnapshot{Revision: s.Revision, ProposalID: p.ProposalID, Summary: p.Summary,
		Candidate: p.Plan, Evidence: slices.Clone(s.Evidence), SceneIDs: s.sceneIDs(),
		CaptionsEnabled: s.EffectivePlan.Captions.Enabled, EffectivePlan: *s.EffectivePlan}
	v.Candidate.Scenes = slices.Clone(v.Candidate.Scenes)
	v.EffectivePlan.Scenes = slices.Clone(v.EffectivePlan.Scenes)
	if s.hasApproval() {
		v.ApprovedRevision = new(s.Revision)
	}
	return v
}
