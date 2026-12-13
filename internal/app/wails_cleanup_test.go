//go:build windows

package app

import (
	"reflect"
	"testing"

	"example.com/cutpilot/internal/domain"
)

func TestCleanupProposalOpsDetectsLongPausesDeterministically(t *testing.T) {
	words := []domain.Word{
		{ID: "w3", Source: domain.Range{Start: 4_000_000, End: 4_300_000}, Text: "后"},
		{ID: "w1", Source: domain.Range{Start: 100_000, End: 400_000}, Text: "前"},
		{ID: "w2", Source: domain.Range{Start: 1_600_000, End: 1_900_000}, Text: "中"},
		{ID: "w4", Source: domain.Range{Start: 5_500_000, End: 5_800_000}, Text: "尾"},
	}

	got := cleanupProposalOps(words, nil)
	want := []wireOp{
		{
			Kind:        "cleanup_proposal",
			ID:          "cleanup-pause-w1-w2",
			StartWordID: "w1",
			EndWordID:   "w2",
			Reason:      "long_pause",
			Confidence:  0.9,
			Source:      wireRange{StartUS: "400000", EndUS: "1600000"},
		},
		{
			Kind:        "cleanup_proposal",
			ID:          "cleanup-pause-w2-w3",
			StartWordID: "w2",
			EndWordID:   "w3",
			Reason:      "long_pause",
			Confidence:  0.9,
			Source:      wireRange{StartUS: "1900000", EndUS: "4000000"},
		},
		{
			Kind:        "cleanup_proposal",
			ID:          "cleanup-pause-w3-w4",
			StartWordID: "w3",
			EndWordID:   "w4",
			Reason:      "long_pause",
			Confidence:  0.9,
			Source:      wireRange{StartUS: "4300000", EndUS: "5500000"},
		},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("cleanup proposals = %#v, want %#v", got, want)
	}

	gotAgain := cleanupProposalOps([]domain.Word{words[0], words[1], words[2], words[3]}, nil)
	if !reflect.DeepEqual(got, gotAgain) {
		t.Fatalf("cleanup proposals changed with input order: %#v != %#v", got, gotAgain)
	}
}

func TestCleanupProposalOpsUsesInclusiveThresholdAndEmptyProject(t *testing.T) {
	if got := cleanupProposalOps(nil, nil); got == nil || len(got) != 0 {
		t.Fatalf("empty project proposals = %#v, want non-nil empty list", got)
	}

	words := []domain.Word{
		{ID: "before", Source: domain.Range{Start: 0, End: 100}},
		{ID: "after", Source: domain.Range{Start: 1_200_100, End: 1_200_200}},
	}
	got := cleanupProposalOps(words, nil)
	if len(got) != 1 || got[0].Source.StartUS != "100" || got[0].Source.EndUS != "1200100" {
		t.Fatalf("threshold proposal = %#v", got)
	}

	words[1].Source.Start = 1_200_099
	if got := cleanupProposalOps(words, nil); len(got) != 0 {
		t.Fatalf("below-threshold proposals = %#v", got)
	}
}

func TestCleanupProposalOpsSkipsDeletedSourceGaps(t *testing.T) {
	words := []domain.Word{
		{ID: "before", Source: domain.Range{Start: 0, End: 100}},
		{ID: "after", Source: domain.Range{Start: 1_300_100, End: 1_300_200}},
	}
	clips := []domain.Clip{{ID: "left", AssetID: "lesson", Source: domain.Range{Start: 0, End: 500_000}}}
	if got := cleanupProposalOps(words, clips); len(got) != 0 {
		t.Fatalf("deleted source gap was proposed: %#v", got)
	}
	clips = []domain.Clip{{ID: "full", AssetID: "lesson", Source: domain.Range{Start: 0, End: 2_000_000}}}
	if got := cleanupProposalOps(words, clips); len(got) != 1 {
		t.Fatalf("retained source gap was not proposed: %#v", got)
	}
}

func TestServiceGetCleanupProposalsPreservesEmptyProjectBehavior(t *testing.T) {
	service := NewService()
	service.mu.Lock()
	service.project.State = domain.NewState()
	service.mu.Unlock()

	response := service.GetCleanupProposals()
	if !response.OK || response.Data == nil || response.Data.Ops == nil || len(response.Data.Ops) != 0 {
		t.Fatalf("empty service cleanup response = %#v", response)
	}
}
