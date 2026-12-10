package domain

import (
	"reflect"
)

// RevisionedState binds a canonical domain state to a project identity and
// append-only Turn identity records. The history map is in-memory domain
// bookkeeping; persistence remains outside this package.
type RevisionedState struct {
	ProjectID string
	Revision  uint64
	State     State

	receipts map[string]turnReceipt
}

type turnReceipt struct {
	Turn    Turn
	Inverse Turn
}

// NewRevisionedState validates the initial state and starts at revision zero.
func NewRevisionedState(projectID string, state State) (RevisionedState, error) {
	if projectID == "" {
		return RevisionedState{}, invalid("project", "id is required")
	}
	if err := ValidateState(state); err != nil {
		return RevisionedState{}, err
	}
	return RevisionedState{
		ProjectID: projectID,
		State:     state.Clone(),
		receipts:  make(map[string]turnReceipt),
	}, nil
}

func (p RevisionedState) Clone() RevisionedState {
	clone := RevisionedState{
		ProjectID: p.ProjectID,
		Revision:  p.Revision,
		State:     p.State.Clone(),
		receipts:  make(map[string]turnReceipt, len(p.receipts)),
	}
	for id, receipt := range p.receipts {
		clone.receipts[id] = turnReceipt{
			Turn:    cloneTurn(receipt.Turn),
			Inverse: cloneTurn(receipt.Inverse),
		}
	}
	return clone
}

// ApplyRevisionTurn commits one Turn at the next revision. A duplicate Turn
// with the same ID and payload is an idempotent no-op. Reusing an ID with a
// different payload is rejected.
func ApplyRevisionTurn(in RevisionedState, turn Turn) (RevisionedState, Turn, error) {
	if err := ValidateState(in.State); err != nil {
		return in, Turn{}, err
	}
	if in.ProjectID == "" {
		return in, Turn{}, invalid("project", "id is required")
	}
	if turn.ID == "" {
		return in, Turn{}, invalid("turn", "id is required")
	}
	if receipt, exists := in.receipts[turn.ID]; exists {
		if !reflect.DeepEqual(receipt.Turn, turn) {
			return in, Turn{}, invalid("turn_id_conflict", turn.ID)
		}
		return in, cloneTurn(receipt.Inverse), nil
	}
	if turn.ProjectID != in.ProjectID {
		return in, Turn{}, invalid("project_mismatch", turn.ProjectID)
	}
	if turn.BaseRevision != in.Revision {
		return in, Turn{}, invalid("stale_revision", "base revision does not match current revision")
	}
	if turn.Actor == "" {
		return in, Turn{}, invalid("actor", "actor is required")
	}
	if in.Revision == ^uint64(0) {
		return in, Turn{}, invalid("revision_overflow", "revision cannot advance")
	}

	nextState, inverse, err := ApplyTurn(in.State, turn)
	if err != nil {
		return in, Turn{}, err
	}
	committed := in.Clone()
	committed.State = nextState
	committed.Revision++
	if committed.receipts == nil {
		committed.receipts = make(map[string]turnReceipt)
	}
	inverseTurn := Turn{
		ID:           turn.ID + ":inverse",
		ProjectID:    in.ProjectID,
		BaseRevision: committed.Revision,
		Actor:        "system",
		Ops:          inverse.Ops,
	}
	committed.receipts[turn.ID] = turnReceipt{
		Turn:    cloneTurn(turn),
		Inverse: cloneTurn(inverseTurn),
	}
	return committed, inverseTurn, nil
}

func cloneTurn(turn Turn) Turn {
	clone := turn
	clone.Ops = append([]Op(nil), turn.Ops...)
	for i := range clone.Ops {
		clone.Ops[i].Words = append([]Word(nil), turn.Ops[i].Words...)
		clone.Ops[i].OverlaySnapshot = cloneOverlays(turn.Ops[i].OverlaySnapshot)
		clone.Ops[i].ClipSnapshot = append([]Clip(nil), turn.Ops[i].ClipSnapshot...)
		if turn.Ops[i].Asset != nil {
			asset := *turn.Ops[i].Asset
			clone.Ops[i].Asset = &asset
		}
		if turn.Ops[i].Clip != nil {
			clip := *turn.Ops[i].Clip
			clone.Ops[i].Clip = &clip
		}
		if turn.Ops[i].Word != nil {
			word := *turn.Ops[i].Word
			clone.Ops[i].Word = &word
		}
		if turn.Ops[i].Overlay != nil {
			overlay := cloneOverlay(*turn.Ops[i].Overlay)
			clone.Ops[i].Overlay = &overlay
		}
	}
	return clone
}
