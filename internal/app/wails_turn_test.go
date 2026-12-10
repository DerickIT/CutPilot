//go:build windows

package app

import (
	"testing"

	"example.com/cutpilot/internal/domain"
)

func TestEncodeTurnEncodesOperations(t *testing.T) {
	asset := domain.Asset{ID: "asset-1", Role: "main", DurationUS: 10_000_000}
	word := domain.Word{ID: "word-1", Source: domain.Range{Start: 100, End: 200}, Text: "你好"}
	overlay := domain.Overlay{
		ID: "overlay-1", TemplateID: "builtin/title-card@1", Lane: "overlay",
		StartUS: 300, DurationUS: 400,
		Anchor: &domain.Anchor{WordID: word.ID, OffsetUS: 25},
	}
	turn := domain.Turn{
		ID: "turn-1", ProjectID: "project-1", BaseRevision: 7, Actor: "user",
		Ops: []domain.Op{
			{Kind: domain.OpAddAsset, Asset: &asset},
			{Kind: domain.OpAddWord, Word: &word, Words: []domain.Word{word}, Source: word.Source, Range: domain.Range{Start: 1, End: 2}},
			{Kind: domain.OpAddOverlay, Overlay: &overlay, OverlaySnapshot: []domain.Overlay{overlay}},
		},
	}

	encoded := encodeTurn(turn)
	if encoded.ID != turn.ID || encoded.ProjectID != turn.ProjectID || encoded.BaseRevision != "7" || encoded.Actor != turn.Actor {
		t.Fatalf("turn metadata = %#v", encoded)
	}
	if len(encoded.Ops) != len(turn.Ops) {
		t.Fatalf("operation count = %d, want %d", len(encoded.Ops), len(turn.Ops))
	}
	if encoded.Ops[0].Kind != string(domain.OpAddAsset) || encoded.Ops[0].Asset == nil || encoded.Ops[0].Asset.DurationUS != "10000000" {
		t.Fatalf("asset operation = %#v", encoded.Ops[0])
	}
	wordOp := encoded.Ops[1]
	if wordOp.Kind != string(domain.OpAddWord) || wordOp.Word == nil || wordOp.Word.ID != word.ID || wordOp.Word.Source.StartUS != "100" || len(wordOp.Words) != 1 || wordOp.Source.StartUS != "100" || wordOp.Range.EndUS != "2" {
		t.Fatalf("word operation = %#v", wordOp)
	}
	overlayOp := encoded.Ops[2]
	if overlayOp.Kind != string(domain.OpAddOverlay) || overlayOp.Overlay == nil || overlayOp.Overlay.Anchor == nil || len(overlayOp.OverlaySnapshot) != 1 {
		t.Fatalf("overlay operation = %#v", overlayOp)
	}
	if overlayOp.Overlay.Anchor.WordID != word.ID || overlayOp.Overlay.Anchor.OffsetUS != "25" {
		t.Fatalf("overlay anchor = %#v", overlayOp.Overlay.Anchor)
	}
}
