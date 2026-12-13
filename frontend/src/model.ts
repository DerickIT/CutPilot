export type Microseconds = bigint;

export type LaneId = "main" | "overlay" | "captions" | "sfx" | "bgm";

export const LANES: readonly LaneId[] = ["main", "overlay", "captions", "sfx", "bgm"];

export const LANE_LABELS: Readonly<Record<LaneId, string>> = {
  main: "Main video",
  overlay: "Explanation overlays",
  captions: "Captions",
  sfx: "SFX",
  bgm: "BGM",
};

export interface TimeRange {
  readonly startUs: Microseconds;
  readonly endUs: Microseconds;
}

export interface TimelineItem extends TimeRange {
  readonly id: string;
  readonly lane: LaneId;
  readonly label: string;
  readonly sourceId?: string;
  readonly wordAnchorId?: string;
}

export interface TranscriptWord extends TimeRange {
  readonly id: string;
  readonly text: string;
}

export type CleanupProposalStatus = "pending" | "accepted" | "rejected";

export interface CleanupProposal {
  readonly id: string;
  readonly startWordId: string;
  readonly endWordId: string;
  readonly reason: string;
  readonly sourceRange?: TimeRange;
  readonly confidence?: number;
  readonly status: CleanupProposalStatus;
}

export interface TimelineSnapshot {
  readonly durationUs: Microseconds;
  readonly currentTimeUs: Microseconds;
  readonly selectedIds: readonly string[];
  readonly items: readonly TimelineItem[];
  readonly words: readonly TranscriptWord[];
  readonly proposals: readonly CleanupProposal[];
}

export interface EditorState extends TimelineSnapshot {
  readonly past: readonly TimelineSnapshot[];
  readonly future: readonly TimelineSnapshot[];
}

export type ResizeEdge = "start" | "end";

export type EditorAction =
  | { readonly type: "seek"; readonly timeUs: Microseconds }
  | { readonly type: "select"; readonly ids: readonly string[] }
  | { readonly type: "drag"; readonly id: string; readonly deltaUs: Microseconds }
  | {
      readonly type: "resize";
      readonly id: string;
      readonly edge: ResizeEdge;
      readonly deltaUs: Microseconds;
    }
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  | {
      readonly type: "resolveCleanupProposals";
      readonly proposalIds: readonly string[];
      readonly decision: "accept" | "reject" | "restore";
    }
  | { readonly type: "addTimelineItem"; readonly item: TimelineItem }
  | { readonly type: "editWord"; readonly id: string; readonly text: string };

export interface TimelineItemRect {
  readonly id: string;
  readonly lane: LaneId;
  readonly x: number;
  readonly width: number;
  readonly startUs: Microseconds;
  readonly endUs: Microseconds;
}

export interface TimelineView {
  readonly startUs: Microseconds;
  readonly endUs: Microseconds;
  readonly pixelsPerMicrosecond: number;
  readonly playheadX: number;
  readonly items: readonly TimelineItemRect[];
}

const ZERO: Microseconds = 0n;
const MAX_SIGNED_INT64: Microseconds = 9_223_372_036_854_775_807n;

function cloneSnapshot(snapshot: TimelineSnapshot): TimelineSnapshot {
  return {
    durationUs: snapshot.durationUs,
    currentTimeUs: snapshot.currentTimeUs,
    selectedIds: [...snapshot.selectedIds],
    items: snapshot.items.map((item) => ({ ...item })),
    words: snapshot.words.map((word) => ({ ...word })),
    proposals: snapshot.proposals.map((proposal) => ({ ...proposal })),
  };
}

function snapshotOf(state: EditorState): TimelineSnapshot {
  return cloneSnapshot(state);
}

function sameArray<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameSnapshot(left: TimelineSnapshot, right: TimelineSnapshot): boolean {
  if (
    left.durationUs !== right.durationUs ||
    left.currentTimeUs !== right.currentTimeUs ||
    !sameArray(left.selectedIds, right.selectedIds) ||
    left.items.length !== right.items.length ||
    left.words.length !== right.words.length ||
    left.proposals.length !== right.proposals.length
  ) {
    return false;
  }

  return (
    left.items.every((item, index) => sameItem(item, right.items[index])) &&
    left.words.every((word, index) => sameWord(word, right.words[index])) &&
    left.proposals.every((proposal, index) => sameProposal(proposal, right.proposals[index]))
  );
}

function sameItem(left: TimelineItem, right: TimelineItem): boolean {
  return (
    left.id === right.id &&
    left.lane === right.lane &&
    left.label === right.label &&
    left.startUs === right.startUs &&
    left.endUs === right.endUs &&
    left.sourceId === right.sourceId &&
    left.wordAnchorId === right.wordAnchorId
  );
}

function sameWord(left: TranscriptWord, right: TranscriptWord): boolean {
  return left.id === right.id && left.text === right.text && left.startUs === right.startUs && left.endUs === right.endUs;
}

function sameProposal(left: CleanupProposal, right: CleanupProposal): boolean {
  return (
    left.id === right.id &&
    left.startWordId === right.startWordId &&
    left.endWordId === right.endWordId &&
    left.reason === right.reason &&
    left.sourceRange?.startUs === right.sourceRange?.startUs &&
    left.sourceRange?.endUs === right.sourceRange?.endUs &&
    left.confidence === right.confidence &&
    left.status === right.status
  );
}

function withHistory(state: EditorState, next: TimelineSnapshot): EditorState {
  if (sameSnapshot(state, next)) {
    return state;
  }

  return {
    ...next,
    past: [...state.past, snapshotOf(state)],
    future: [],
  };
}

function clamp(value: Microseconds, min: Microseconds, max: Microseconds): Microseconds {
  return value < min ? min : value > max ? max : value;
}

function validInt64(value: Microseconds): boolean {
  return value >= -MAX_SIGNED_INT64 - 1n && value <= MAX_SIGNED_INT64;
}

function validRange(range: TimeRange, durationUs: Microseconds): boolean {
  return validInt64(range.startUs) && validInt64(range.endUs) && range.startUs >= ZERO && range.endUs > range.startUs && range.endUs <= durationUs;
}

function hasOverlap(candidate: TimelineItem, items: readonly TimelineItem[]): boolean {
  return items.some(
    (item) =>
      item.id !== candidate.id &&
      item.lane === candidate.lane &&
      candidate.startUs < item.endUs &&
      item.startUs < candidate.endUs,
  );
}

function replaceItem(items: readonly TimelineItem[], replacement: TimelineItem): TimelineItem[] {
  return items.map((item) => (item.id === replacement.id ? replacement : item));
}

function itemAt(state: EditorState, id: string): TimelineItem | undefined {
  return state.items.find((item) => item.id === id);
}

function sortedUniqueIds(ids: readonly string[], items: readonly TimelineItem[]): string[] {
  const known = new Set(items.map((item) => item.id));
  return [...new Set(ids)].filter((id) => known.has(id));
}

export function createEditorState(input: {
  readonly durationUs: Microseconds;
  readonly currentTimeUs?: Microseconds;
  readonly items?: readonly TimelineItem[];
  readonly words?: readonly TranscriptWord[];
  readonly proposals?: readonly CleanupProposal[];
}): EditorState {
  if (!validInt64(input.durationUs) || input.durationUs <= ZERO) {
    throw new RangeError("durationUs must be a positive signed int64 microsecond value");
  }

  const items = [...(input.items ?? [])].map((item) => ({ ...item }));
  const itemIds = new Set<string>();
  for (const item of items) {
    if (itemIds.has(item.id) || !validRange(item, input.durationUs) || hasOverlap(item, items)) {
      throw new RangeError("timeline items must use unique ids and valid, non-overlapping ranges");
    }
    itemIds.add(item.id);
  }

  const words = [...(input.words ?? [])].map((word) => ({ ...word }));
  const wordIds = new Set<string>();
  for (const word of words) {
    if (!validRange(word, input.durationUs) || wordIds.has(word.id)) {
      throw new RangeError("transcript words must use unique, valid ranges");
    }
    wordIds.add(word.id);
  }

  const proposals = [...(input.proposals ?? [])].map((proposal) => ({ ...proposal }));
  const proposalIds = new Set<string>();
  for (const proposal of proposals) {
    const startWord = words.find((word) => word.id === proposal.startWordId);
    const endWord = words.find((word) => word.id === proposal.endWordId);
    if (
      proposalIds.has(proposal.id) ||
      !startWord ||
      !endWord ||
      startWord.startUs > endWord.startUs
    ) {
      throw new RangeError("cleanup proposals must use unique ids, valid transcript anchors, and ordered ranges");
    }
    proposalIds.add(proposal.id);
  }

  const currentTimeUs = clamp(input.currentTimeUs ?? ZERO, ZERO, input.durationUs);
  return {
    durationUs: input.durationUs,
    currentTimeUs,
    selectedIds: [],
    items,
    words,
    proposals,
    past: [],
    future: [],
  };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case "seek": {
      const currentTimeUs = clamp(action.timeUs, ZERO, state.durationUs);
      return currentTimeUs === state.currentTimeUs ? state : { ...state, currentTimeUs };
    }
    case "select": {
      const selectedIds = sortedUniqueIds(action.ids, state.items);
      return sameArray(selectedIds, state.selectedIds) ? state : { ...state, selectedIds };
    }
    case "drag": {
      const item = itemAt(state, action.id);
      if (!item) return state;
      const length = item.endUs - item.startUs;
      const startUs = clamp(item.startUs + action.deltaUs, ZERO, state.durationUs - length);
      const replacement = { ...item, startUs, endUs: startUs + length };
      if (hasOverlap(replacement, state.items)) return state;
      return withHistory(state, { ...snapshotOf(state), items: replaceItem(state.items, replacement) });
    }
    case "resize": {
      const item = itemAt(state, action.id);
      if (!item) return state;
      const replacement =
        action.edge === "start"
          ? { ...item, startUs: item.startUs + action.deltaUs }
          : { ...item, endUs: item.endUs + action.deltaUs };
      if (!validRange(replacement, state.durationUs) || hasOverlap(replacement, state.items)) return state;
      return withHistory(state, { ...snapshotOf(state), items: replaceItem(state.items, replacement) });
    }
    case "resolveCleanupProposals": {
      const ids = new Set(action.proposalIds);
      const status: CleanupProposalStatus = action.decision === "accept" ? "accepted" : action.decision === "reject" ? "rejected" : "pending";
      const proposals = state.proposals.map((proposal) => ids.has(proposal.id) ? { ...proposal, status } : proposal);
      return withHistory(state, { ...snapshotOf(state), proposals });
    }
    case "addTimelineItem": {
      if (!validRange(action.item, state.durationUs) || itemAt(state, action.item.id) || hasOverlap(action.item, state.items)) return state;
      return withHistory(state, { ...snapshotOf(state), items: [...state.items, { ...action.item }] });
    }
    case "editWord": {
      const text = action.text.trim();
      const word = state.words.find((candidate) => candidate.id === action.id);
      if (!word || text.length === 0 || word.text === text) return state;
      const words = state.words.map((candidate) => candidate.id === action.id ? { ...candidate, text } : candidate);
      return withHistory(state, { ...snapshotOf(state), words });
    }
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return {
        ...cloneSnapshot(previous),
        past: state.past.slice(0, -1),
        future: [snapshotOf(state), ...state.future],
      };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return {
        ...cloneSnapshot(next),
        past: [...state.past, snapshotOf(state)],
        future: state.future.slice(1),
      };
    }
  }
}

export function timeToX(timeUs: Microseconds, durationUs: Microseconds, widthPx: number): number {
  if (durationUs <= ZERO || widthPx < 0) throw new RangeError("duration and width must be valid");
  return Number(timeUs) / Number(durationUs) * widthPx;
}

export function xToTime(x: number, durationUs: Microseconds, widthPx: number): Microseconds {
  if (durationUs <= ZERO || widthPx <= 0) throw new RangeError("duration and width must be valid");
  const clampedX = Math.max(0, Math.min(widthPx, x));
  return BigInt(Math.round(clampedX / widthPx * Number(durationUs)));
}

export function visibleRange(
  scrollLeftPx: number,
  viewportWidthPx: number,
  durationUs: Microseconds,
  contentWidthPx: number,
): TimeRange {
  if (viewportWidthPx < 0 || contentWidthPx <= 0) throw new RangeError("viewport and content width must be valid");
  return {
    startUs: xToTime(scrollLeftPx, durationUs, contentWidthPx),
    endUs: xToTime(scrollLeftPx + viewportWidthPx, durationUs, contentWidthPx),
  };
}

export function computeTimelineView(state: EditorState, widthPx: number, startUs = ZERO, endUs = state.durationUs): TimelineView {
  if (widthPx < 0 || endUs <= startUs || startUs < ZERO || endUs > state.durationUs) {
    throw new RangeError("timeline view range must be valid");
  }
  const spanUs = endUs - startUs;
  const pixelsPerMicrosecond = widthPx / Number(spanUs);
  const items = state.items
    .filter((item) => item.startUs < endUs && item.endUs > startUs)
    .map((item) => ({
      id: item.id,
      lane: item.lane,
      x: Math.max(0, Number(item.startUs - startUs) * pixelsPerMicrosecond),
      width: Math.max(
        0,
        Number((item.endUs < endUs ? item.endUs : endUs) - (item.startUs > startUs ? item.startUs : startUs)) *
          pixelsPerMicrosecond,
      ),
      startUs: item.startUs,
      endUs: item.endUs,
    }));

  return {
    startUs,
    endUs,
    pixelsPerMicrosecond,
    playheadX: Number(state.currentTimeUs - startUs) * pixelsPerMicrosecond,
    items,
  };
}
