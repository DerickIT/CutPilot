import { describe, expect, it } from "vitest";
import {
  computeTimelineView,
  createEditorState,
  editorReducer,
  visibleRange,
  xToTime,
  timeToX,
  type CleanupProposal,
  type TimelineItem,
  type TranscriptWord,
} from "./model";

const durationUs = 10_000_000n;

const items: TimelineItem[] = [
  { id: "main-1", lane: "main", label: "Talking head", startUs: 0n, endUs: 4_000_000n },
  { id: "overlay-1", lane: "overlay", label: "Chapter card", startUs: 2_000_000n, endUs: 3_000_000n },
  { id: "caption-1", lane: "captions", label: "你好，世界", startUs: 1_000_000n, endUs: 2_500_000n },
];

const words: TranscriptWord[] = [
  { id: "w1", text: "你好", startUs: 0n, endUs: 500_000n },
  { id: "w2", text: "世界", startUs: 500_000n, endUs: 1_000_000n },
];

const proposal: CleanupProposal = {
  id: "cleanup-1",
  startWordId: "w1",
  endWordId: "w2",
  reason: "重复表达",
  status: "pending",
};

function state() {
  return createEditorState({ durationUs, items, words, proposals: [proposal] });
}

describe("timeline view calculations", () => {
  it("maps time and pixels in both directions and clamps the view", () => {
    expect(timeToX(2_500_000n, durationUs, 1000)).toBe(250);
    expect(xToTime(250, durationUs, 1000)).toBe(2_500_000n);
    expect(xToTime(-50, durationUs, 1000)).toBe(0n);
    expect(xToTime(1100, durationUs, 1000)).toBe(durationUs);
    expect(visibleRange(250, 500, durationUs, 1000)).toEqual({ startUs: 2_500_000n, endUs: 7_500_000n });
  });

  it("returns lane items clipped to a zoomed range", () => {
    const view = computeTimelineView(state(), 800, 1_000_000n, 5_000_000n);
    expect(view.pixelsPerMicrosecond).toBe(800 / 4_000_000);
    expect(view.playheadX).toBe(-200);
    expect(view.items).toEqual([
      {
        id: "main-1",
        lane: "main",
        x: 0,
        width: 600,
        startUs: 0n,
        endUs: 4_000_000n,
      },
      {
        id: "overlay-1",
        lane: "overlay",
        x: 200,
        width: 200,
        startUs: 2_000_000n,
        endUs: 3_000_000n,
      },
      {
        id: "caption-1",
        lane: "captions",
        x: 0,
        width: 300,
        startUs: 1_000_000n,
        endUs: 2_500_000n,
      },
    ]);
  });
});

describe("editor reducer", () => {
  it("seeks within the duration and selects known ids without history", () => {
    const initial = state();
    const sought = editorReducer(initial, { type: "seek", timeUs: 99_000_000n });
    expect(sought.currentTimeUs).toBe(durationUs);
    expect(sought.past).toHaveLength(0);

    const selected = editorReducer(sought, { type: "select", ids: ["overlay-1", "missing", "overlay-1"] });
    expect(selected.selectedIds).toEqual(["overlay-1"]);
    expect(selected.past).toHaveLength(0);
  });

  it("drags and resizes an item, clamps it, and rejects overlap", () => {
    const initial = state();
    const dragged = editorReducer(initial, { type: "drag", id: "overlay-1", deltaUs: 20_000_000n });
    expect(dragged.items.find((item) => item.id === "overlay-1")).toMatchObject({
      startUs: 9_000_000n,
      endUs: 10_000_000n,
    });
    expect(dragged.past).toHaveLength(1);

    const resized = editorReducer(dragged, { type: "resize", id: "overlay-1", edge: "start", deltaUs: -500_000n });
    expect(resized.items.find((item) => item.id === "overlay-1")).toMatchObject({
      startUs: 8_500_000n,
      endUs: 10_000_000n,
    });

    const overlapState = createEditorState({
      durationUs,
      items: [
        ...items,
        { id: "overlay-2", lane: "overlay", label: "Second card", startUs: 5_000_000n, endUs: 6_000_000n },
      ],
    });
    const overlap = editorReducer(overlapState, { type: "drag", id: "overlay-1", deltaUs: 3_000_000n });
    expect(overlap).toBe(overlapState);
  });

  it("allows adjacent ranges and keeps invalid resize immutable", () => {
    const initial = state();
    const adjacent = editorReducer(initial, { type: "resize", id: "overlay-1", edge: "end", deltaUs: 0n });
    expect(adjacent).toBe(initial);

    const invalid = editorReducer(initial, { type: "resize", id: "overlay-1", edge: "start", deltaUs: 1_000_000n });
    expect(invalid).toBe(initial);
  });

  it("resolves cleanup proposals and supports undo and redo", () => {
    const initial = state();
    const accepted = editorReducer(initial, {
      type: "resolveCleanupProposals",
      proposalIds: ["cleanup-1"],
      decision: "accept",
    });
    expect(accepted.proposals[0].status).toBe("accepted");

    const undone = editorReducer(accepted, { type: "undo" });
    expect(undone.proposals[0].status).toBe("pending");
    expect(undone.future).toHaveLength(1);

    const redone = editorReducer(undone, { type: "redo" });
    expect(redone.proposals[0].status).toBe("accepted");
    expect(redone.past).toHaveLength(1);

    const rejected = editorReducer(redone, {
      type: "resolveCleanupProposals",
      proposalIds: ["cleanup-1"],
      decision: "reject",
    });
    expect(rejected.proposals[0].status).toBe("rejected");
  });

  it("adds a valid timeline item with history and rejects overlap or invalid ranges", () => {
    const initial = state();
    const added = editorReducer(initial, {
      type: "addTimelineItem",
      item: { id: "new-overlay", lane: "overlay", label: "New card", startUs: 4_000_000n, endUs: 4_500_000n },
    });
    expect(added.items.find((item) => item.id === "new-overlay")).toBeDefined();
    expect(added.past).toHaveLength(1);

    const overlap = editorReducer(initial, {
      type: "addTimelineItem",
      item: { id: "overlap", lane: "overlay", label: "Overlap", startUs: 2_500_000n, endUs: 3_500_000n },
    });
    expect(overlap).toBe(initial);

    const invalid = editorReducer(initial, {
      type: "addTimelineItem",
      item: { id: "outside", lane: "sfx", label: "Outside", startUs: 9_500_000n, endUs: 10_500_000n },
    });
    expect(invalid).toBe(initial);
  });

  it("restores multiple cleanup proposals without changing unrelated proposals", () => {
    const initial = createEditorState({ durationUs, items, words, proposals: [proposal, { ...proposal, id: "cleanup-2" }] });
    const accepted = editorReducer(initial, {
      type: "resolveCleanupProposals",
      proposalIds: ["cleanup-1", "cleanup-2"],
      decision: "accept",
    });
    const restored = editorReducer(accepted, {
      type: "resolveCleanupProposals",
      proposalIds: ["cleanup-1", "cleanup-2"],
      decision: "restore",
    });
    expect(restored.proposals.map((item) => item.status)).toEqual(["pending", "pending"]);
    expect(restored.past).toHaveLength(2);
  });

  it("does not mutate input state on rejected operations", () => {
    const initial = state();
    const before = JSON.stringify({
      ...initial,
      durationUs: initial.durationUs.toString(),
      currentTimeUs: initial.currentTimeUs.toString(),
      items: initial.items.map((item) => ({ ...item, startUs: item.startUs.toString(), endUs: item.endUs.toString() })),
      words: initial.words.map((word) => ({ ...word, startUs: word.startUs.toString(), endUs: word.endUs.toString() })),
    });
    const unchanged = editorReducer(initial, { type: "drag", id: "missing", deltaUs: 100n });
    expect(unchanged).toBe(initial);
    expect(
      JSON.stringify({
        ...initial,
        durationUs: initial.durationUs.toString(),
        currentTimeUs: initial.currentTimeUs.toString(),
        items: initial.items.map((item) => ({ ...item, startUs: item.startUs.toString(), endUs: item.endUs.toString() })),
        words: initial.words.map((word) => ({ ...word, startUs: word.startUs.toString(), endUs: word.endUs.toString() })),
      }),
    ).toBe(before);
  });
});

describe("state validation", () => {
  it("rejects out-of-range transcript words and dangling proposal anchors", () => {
    expect(() => createEditorState({
      durationUs,
      words: [{ id: "outside", text: "x", startUs: 9_900_000n, endUs: 10_100_000n }],
    })).toThrow(RangeError);
    expect(() => createEditorState({
      durationUs,
      words,
      proposals: [{ ...proposal, endWordId: "missing" }],
    })).toThrow(RangeError);
  });

  it("enforces signed int64 microseconds and ordered cleanup anchors", () => {
    const maxInt64 = 9_223_372_036_854_775_807n
    expect(() => createEditorState({ durationUs: maxInt64 + 1n })).toThrow(RangeError)
    expect(() => createEditorState({ durationUs: 10n, items: [{ id: "overflow", lane: "main", label: "Overflow", startUs: 0n, endUs: maxInt64 + 1n }] })).toThrow(RangeError)
    expect(() => createEditorState({
      durationUs,
      words: [
        { id: "later", text: "later", startUs: 2_000_000n, endUs: 3_000_000n },
        { id: "earlier", text: "earlier", startUs: 1_000_000n, endUs: 1_500_000n },
      ],
      proposals: [{ ...proposal, startWordId: "later", endWordId: "earlier" }],
    })).toThrow(RangeError)
  })

  it("rejects invalid duration and overlapping initial items", () => {
    expect(() => createEditorState({ durationUs: 0n })).toThrow(RangeError);
    expect(() => createEditorState({ durationUs, items: [{ ...items[0], id: "main-1" }, { ...items[1], id: "main-1", lane: "main", startUs: 5_000_000n, endUs: 6_000_000n }] })).toThrow(RangeError);
    expect(() =>
      createEditorState({
        durationUs,
        items: [
          items[0],
          { ...items[1], lane: "main", startUs: 3_000_000n, endUs: 5_000_000n },
        ],
      }),
    ).toThrow(RangeError);
  });
});
