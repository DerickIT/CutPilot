// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
/** Timeline interaction model adapted from OpenCut Classic (MIT).
 * Upstream: https://github.com/OpenCut-app/opencut-classic
 * Copyright 2025-2026 OpenCut.
 *
 * Inline caption editing and drag state machine refined following the
 * architecture patterns documented by OpenChatCut (patterns only, no code).
 */
import { MARKER_PAINT, type Caption, type EditableLayer, type EditableLayerPatch, type TimelineMarker, type VisualArtifact } from "@visualhyper/core";
import { Bookmark, Eye, EyeOff, Lock, LockOpen, Minus, Plus, Scissors, Trash2, Volume2, VolumeX, ZoomIn } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

import { resolveTrackControls, useEditorStore } from "../store";

const BASE_PIXELS_PER_SECOND = 22;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 5;
const MIN_DURATION_FRAMES = 3;
const DRAG_THRESHOLD_PX = 4;

type DragMode = "move" | "trim-start" | "trim-end";
type Draft = { id: string; startFrame: number; durationFrames: number };
type CaptionDraft = { id: string; startMs: number; endMs: number };
type Interaction =
  | { kind: "layer"; mode: DragMode; layer: EditableLayer; originX: number; moved: boolean; pointerId: number; target: Element }
  | { kind: "caption"; mode: "trim-start" | "trim-end"; caption: Caption; originX: number; moved: boolean; pointerId: number; target: Element }
  | null;

/**
 * Assign clips to the earliest lane which is free at their start frame.
 *
 * This is deliberately a small, deterministic interval-partitioning routine:
 * one visual row is no longer a pile of overlapping cards.  It implements the
 * same editor interaction principle as Overlay Studio without borrowing its
 * source or its presentation code.
 */
export function packTimelineLanes<T extends { startFrame: number; durationFrames: number }>(items: T[]): T[][] {
  const lanes: T[][] = [];
  for (const item of [...items].sort((a, b) => a.startFrame - b.startFrame || a.durationFrames - b.durationFrames)) {
    const lane = lanes.find((candidate) => {
      const last = candidate[candidate.length - 1];
      return !last || last.startFrame + last.durationFrames <= item.startFrame;
    });
    if (lane) lane.push(item);
    else lanes.push([item]);
  }
  return lanes;
}

function formatTime(seconds: number, showFrames = false, fps = 30) {
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (showFrames) {
    const frame = Math.floor((seconds % 1) * fps);
    return `${minutes}:${secs.toString().padStart(2, "0")}:${frame.toString().padStart(2, "0")}`;
  }
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(rest < 10 ? 1 : 0).padStart(rest < 10 ? 4 : 2, "0")}`;
}

function snapFrame(frame: number, fps: number, disabled: boolean) {
  if (disabled) return Math.round(frame);
  const interval = Math.max(1, Math.round(fps / 2));
  return Math.round(frame / interval) * interval;
}

export function clipPreviewFrame(layer: Pick<EditableLayer, "startFrame" | "durationFrames">, fps: number) {
  const entranceOffset = Math.min(Math.max(0, layer.durationFrames - 1), Math.max(1, Math.round(fps * .5)));
  return layer.startFrame + entranceOffset;
}

export function timelineSeekFrame(pointerRatio: number, durationFrames: number) {
  return Math.round(Math.max(0, Math.min(1, pointerRatio)) * Math.max(0, durationFrames - 1));
}

/**
 * M2 spec 4.2.5：收集吸附点。返回当前播放头 + 所有可见片段的起止帧。
 * 纯函数（无副作用），便于单测。拖拽开始时调用一次，拖拽中用 findNearestSnap 查找最近点。
 */
export function collectSnapPoints(
  layers: Array<Pick<EditableLayer, "startFrame" | "durationFrames" | "deleted">>,
  currentFrame: number,
): number[] {
  const points = new Set<number>();
  points.add(0);
  points.add(currentFrame);
  for (const layer of layers) {
    if (layer.deleted) continue;
    points.add(layer.startFrame);
    points.add(layer.startFrame + layer.durationFrames);
  }
  return Array.from(points).sort((a, b) => a - b);
}

/** 查找最近吸附点；threshold 帧以内吸附，否则返回 null。 */
export function findNearestSnap(
  frame: number,
  snapPoints: number[],
  threshold: number,
): number | null {
  let nearest: number | null = null;
  let minDelta = Infinity;
  for (const point of snapPoints) {
    const delta = Math.abs(point - frame);
    if (delta <= threshold && delta < minDelta) {
      nearest = point;
      minDelta = delta;
    }
  }
  return nearest;
}

export function captionStartFrame(caption: { startMs: number }, fps: number) {
  return Math.max(0, Math.round(caption.startMs * fps / 1_000));
}

export function canSplitCaptionAtMs(caption: Pick<Caption, "endMs" | "startMs">, timeMs: number) {
  return Number.isInteger(timeMs) && timeMs > caption.startMs && timeMs < caption.endMs;
}

export function canSplitLayerAtFrame(layer: Pick<EditableLayer, "allowedEdits" | "durationFrames" | "locked" | "startFrame">, frame: number) {
  return Number.isInteger(frame)
    && !layer.locked
    && layer.allowedEdits.includes("startFrame")
    && layer.allowedEdits.includes("durationFrames")
    && frame > layer.startFrame
    && frame < layer.startFrame + layer.durationFrames;
}

export function timelineShortcutAction(input: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
}, layer: Pick<EditableLayer, "allowedEdits" | "deleted" | "durationFrames" | "locked" | "startFrame">, currentFrame: number) {
  if (input.repeat || layer.deleted) return null;
  if ((input.ctrlKey || input.metaKey) && input.key.toLowerCase() === "b" && canSplitLayerAtFrame(layer, currentFrame)) return "split" as const;
  if ((input.key === "Delete" || input.key === "Backspace") && !layer.locked) return "delete" as const;
  if (input.key === "ArrowLeft") return "seek-left" as const;
  if (input.key === "ArrowRight") return "seek-right" as const;
  return null;
}

// M2 任务 2：音频波形（CSS 模拟，spec 4.2）。确定性 PRNG（mulberry32）从 seed 派生，
// 保证同一片段波形稳定；输出 SVG data-URI 作为 background-image，零额外 DOM 节点
// （吸取 M1 帧刻度 1770 节点的教训）。SVG 用 viewBox + preserveAspectRatio="none" 拉伸填满片段。
const waveformCache = new Map<string, string>();
export function audioWaveformBg(seed: string): string {
  const cached = waveformCache.get(seed);
  if (cached) return cached;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  let s = h >>> 0;
  const rand = () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const N = 44;
  const bw = 100 / N;
  let rects = "";
  for (let i = 0; i < N; i++) {
    const pct = 30 + rand() * 50; // 30%-80% 高度
    const y = (100 - pct) / 2;
    rects += `<rect x="${(i * bw).toFixed(2)}" y="${y.toFixed(2)}" width="${(bw * 0.5).toFixed(2)}" height="${pct.toFixed(2)}" rx="0.4" fill="rgba(225,205,255,0.55)"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">${rects}</svg>`;
  const uri = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  waveformCache.set(seed, uri);
  return uri;
}

// M2 任务 7：时间码解析（spec 4.3.9，纯函数可单测）。返回帧序号或 null（解析失败）。
// 支持格式：
//   "30"        → 30 秒
//   "1:30"      → 1 分 30 秒
//   "120f"      → 120 帧（按当前 fps 直译）
//   "1:05:12"   → 分:秒:帧（与现有 m:ss:FF 显示格式对齐）
//   "00:01:05:10" → 时:分:秒:帧
export function parseTimecodeInput(input: string, fps: number): number | null {
  const raw = input.trim();
  if (!raw) return null;
  // 帧后缀：Nf / N fr / N frames
  const frameMatch = raw.match(/^(\d+(?:\.\d+)?)\s*f(?:rames?)?$/i);
  if (frameMatch) {
    const f = Number(frameMatch[1]);
    return Number.isFinite(f) ? Math.max(0, Math.round(f)) : null;
  }
  const parts = raw.split(":").map((part) => part.trim());
  if (parts.length < 1 || parts.length > 4) return null;
  if (parts.some((part) => part === "" || !/^\d+(?:\.\d+)?$/.test(part))) return null;
  const nums = parts.map(Number);
  let seconds: number;
  if (nums.length === 1) {
    seconds = nums[0] ?? 0;
  } else if (nums.length === 2) {
    seconds = (nums[0] ?? 0) * 60 + (nums[1] ?? 0);
  } else if (nums.length === 3) {
    // 分:秒:帧（与 m:ss:FF 显示对齐）
    seconds = ((nums[0] ?? 0) * 60 + (nums[1] ?? 0)) + (nums[2] ?? 0) / fps;
  } else {
    // 时:分:秒:帧
    seconds = (nums[0] ?? 0) * 3600 + (nums[1] ?? 0) * 60 + (nums[2] ?? 0) + (nums[3] ?? 0) / fps;
  }
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.max(0, Math.round(seconds * fps));
}

export function ArtifactTimeline({ artifact, selectedLayerIds, currentFrame, onSelectLayers, onSeek, onCommit, onSplit, onDelete, playing, onPlayingChange, onHoverPreview, replayRevealSet, freshLayerId, markers = [], onToggleMarker, onRemoveMarker, onToggleDisable, onCopyAttributes, onOpenPasteAttributes, canPasteAttributes }: {
  artifact: VisualArtifact;
  // M1 多选（spec 4.3.2）：选中图层用数组表达，支持框选 / Ctrl 点选 / Shift 连续选。
  // 数组最后一个 = 最近选中 = 主选（剪映语义），供单选语义场景（分割/ripple/Inspector 高亮）使用。
  selectedLayerIds: string[];
  currentFrame: number;
  onSelectLayers: (ids: string[]) => void;
  onSeek: (frame: number) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => void;
  onSplit: (layerId: string, splitFrame: number) => Promise<boolean>;
  onDelete: (layerId: string) => Promise<boolean>;
  // M3 H9：播放中开始拖拽 → 自动暂停。EditorShell 传入 playing + onPlayingChange(setPlaying)。
  playing?: boolean;
  onPlayingChange?: (playing: boolean) => void;
  // M4 任务 4：hover 预览帧桥接口（默认关闭：不传则不派发，避免无监听者时频繁 postMessage）。
  onHoverPreview?: (frame: number | null) => void;
  replayRevealSet?: ReadonlySet<string> | null;
  freshLayerId?: string | null;
  markers?: TimelineMarker[];
  onToggleMarker?: (frame?: number) => void;
  onRemoveMarker?: (id: string) => void;
  onToggleDisable?: (layerId: string) => void;
  onCopyAttributes?: (layerId: string) => void;
  onOpenPasteAttributes?: () => void;
  canPasteAttributes?: boolean;
}) {
  const canvas = artifact.canvas;
  // 剪映默认折叠模式：仅保留 4 条大轨道（特效/字幕/画面/音频），不再提供专业轨道切换
  // 轨道高度档位：compact=28px, standard=36px, comfortable=48px
  const [trackHeightMode, setTrackHeightMode] = useState<"compact" | "standard" | "comfortable">("standard");
  const trackHeight = trackHeightMode === "compact" ? 28 : trackHeightMode === "comfortable" ? 48 : 36;
  // M2 spec 4.5：zoom 迁移至 store（timelineZoom），跨组件持久化；
  // selectedCaptionId 仍保留本地 useState 以兼容现有单选消费者，但同时镜像到 store.selectedCaptionIds。
  const timelineZoom = useEditorStore((store) => store.timelineZoom);
  const setTimelineZoom = useEditorStore((store) => store.setTimelineZoom);
  const zoom = timelineZoom;
  const setZoom = setTimelineZoom;
  const snapEnabled = useEditorStore((store) => store.snapEnabled);
  const toggleSnap = useEditorStore((store) => store.toggleSnap);
  const timelineHeight = useEditorStore((store) => store.timelineHeight);
  const setTimelineHeight = useEditorStore((store) => store.setTimelineHeight);
  const trackHeaderWidth = useEditorStore((store) => store.trackHeaderWidth);
  const setTrackHeaderWidth = useEditorStore((store) => store.setTrackHeaderWidth);
  const isHandToolActive = useEditorStore((store) => store.isHandToolActive);
  const setHandToolActive = useEditorStore((store) => store.setHandToolActive);
  const playbackSpeed = useEditorStore((store) => store.playbackSpeed);
  const setPlaybackSpeed = useEditorStore((store) => store.setPlaybackSpeed);
  const manualScrollOverride = useEditorStore((store) => store.manualScrollOverride);
  const setManualScrollOverride = useEditorStore((store) => store.setManualScrollOverride);
  const selectedCaptionIdsFromStore = useEditorStore((store) => store.selectedCaptionIds);
  const setSelectedCaptionIdsInStore = useEditorStore((store) => store.setSelectedCaptions);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const [captionTimingDraft, setCaptionTimingDraft] = useState<CaptionDraft | null>(null);
  const captionTimingDraftRef = useRef<CaptionDraft | null>(null);
  const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
  // 同步本地 selectedCaptionId 到 store（用于跨组件多选语义）
  useEffect(() => {
    if (selectedCaptionId && !selectedCaptionIdsFromStore.includes(selectedCaptionId)) {
      setSelectedCaptionIdsInStore([selectedCaptionId]);
    } else if (!selectedCaptionId && selectedCaptionIdsFromStore.length) {
      setSelectedCaptionIdsInStore([]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCaptionId]);
  // M2 spec 4.2.5：吸附视觉提示线。collectSnapPoints 在拖拽开始时计算一次，
  // 拖拽中根据当前 draft.startFrame 找最近吸附点；snapLine 状态控制竖线显示。
  const [snapLine, setSnapLine] = useState<{ frame: number; label: string } | null>(null);
  // M2 spec 4.2.6：拖拽幽灵预览。draft 表示目标位置，原位置保留显示；
  // 当拖拽激活时，渲染半透明副本跟随 draft，原片段仍占位。
  const [dragGhost, setDragGhost] = useState<{ layerId: string; left: number; width: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const interaction = useRef<Interaction>(null);
  // 标尺/播放头刮擦状态（G5）：按下后进入连续 seek，松手结束
  const [scrubbing, setScrubbing] = useState(false);
  // M1 多选（spec 4.3.2）：主选 = 数组最后一个（最近选中，剪映语义）
  const primaryLayerId = selectedLayerIds.length ? selectedLayerIds[selectedLayerIds.length - 1] : "";
  // 框选（marquee）状态：拖拽中的矩形（client 坐标）。用 marqueeing 布尔 + marqueeRef
  // 让 window 监听只在开始/结束时挂载一次，而不是每次 move 重建。
  const contentRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [marqueeing, setMarqueeing] = useState(false);
  const marqueeRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const marqueeMovedRef = useRef(false);
  // M2 任务 7：时间码点击输入（spec 4.3.9）。点击读数切换为输入框，回车跳转、Esc 取消（H18 第一层）。
  const [editingTime, setEditingTime] = useState(false);
  const [timeDraft, setTimeDraft] = useState("");
  const timeInputRef = useRef<HTMLInputElement>(null);
  // 拖拽性能地基（spec 4.3.10 / task 2）：pointermove 写入 ref，rAF 合并 setState，每帧最多渲染 1 次
  // M2 同步：pendingSnapRef/pendingGhostRef 同走 rAF，避免吸附线/幽灵预览卡顿
  const rafRef = useRef<number | null>(null);
  const pendingDraftRef = useRef<Draft | null>(null);
  const pendingCaptionRef = useRef<CaptionDraft | null>(null);
  const pendingSnapRef = useRef<{ frame: number; label: string } | null>(null);
  const pendingGhostRef = useRef<{ layerId: string; left: number; width: number } | null>(null);
  // M3 H17：区分程序化滚动（follow effect 的 scrollTo）与用户手动滚动。
  // 程序化滚动前置 true，onScroll 命中后清零；命中时若仍为 false 即用户触发 → setManualScrollOverride(true)。
  const programmaticScrollRef = useRef(false);
  // M3 H15：拖拽/框选时指针进入视口左右边缘 20px 内，rAF 持续按 delta 滚动 scrollLeft。
  // edgeScrollDeltaRef 由各 move handler 写入（含方向与深度比例的 px/帧 delta；0 = 不在边缘），
  // edgeLoop（滚动 effect 内）每帧读取并应用，指针静止在边缘时仍持续滚动直到拖拽结束。
  const edgeScrollDeltaRef = useRef(0);
  const edgeScrollRafRef = useRef<number | null>(null);
  // M4 任务 3：拖拽时间码 tooltip。pendingTooltipRef 走主 rAF（与 draft/snap/ghost 同帧），
  // 渲染为 fixed 跟随光标的小卡片，显示当前 move/trim 起止时间码。
  const pendingTooltipRef = useRef<{ x: number; y: number; text: string } | null>(null);
  const [dragTooltip, setDragTooltip] = useState<{ x: number; y: number; text: string } | null>(null);
  // M3 H17：监听 playing 由 false→true（用户重新播放），清掉 manualScrollOverride 恢复跟随。
  const prevPlayingRef = useRef(false);
  // 右键上下文菜单（与剪映一致：在时间轴上右键即出 分割 / 删除 / 锁定 / 编辑）
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; kind: "layer" | "caption"; id: string } | null>(null);
  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = () => setCtxMenu(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setCtxMenu(null); };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", onDown); window.removeEventListener("keydown", onKey); };
  }, [ctxMenu]);

  // G10: 中键拖拽平移时间线（剪映语义：中键按住拖动 = 平移；H 键切换手形工具模式）
  const panningRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  // 中键按下 → 进入平移拖拽
  function handleMiddleButtonDown(event: ReactPointerEvent) {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    const scroll = scrollRef.current;
    if (!scroll) return;
    panningRef.current = true;
    panStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      scrollLeft: scroll.scrollLeft,
      scrollTop: scroll.scrollTop,
    };
    try { (event.currentTarget as Element).setPointerCapture(event.pointerId); } catch { /* ignore */ }
  }

  // 中键平移：全局 pointermove/pointerup 监听
  useEffect(() => {
    function onPointerMove(event: PointerEvent) {
      if (!panningRef.current) return;
      const start = panStartRef.current;
      const scroll = scrollRef.current;
      if (!start || !scroll) return;
      scroll.scrollLeft = start.scrollLeft - (event.clientX - start.x);
      scroll.scrollTop = start.scrollTop - (event.clientY - start.y);
    }
    function onPointerUp() {
      if (!panningRef.current) return;
      panningRef.current = false;
      panStartRef.current = null;
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  // H 键手形工具模式下，左键拖拽也走平移（而非框选）
  function handleHandToolPointerDown(event: ReactPointerEvent) {
    if (!isHandToolActive || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const scroll = scrollRef.current;
    if (!scroll) return;
    panningRef.current = true;
    panStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      scrollLeft: scroll.scrollLeft,
      scrollTop: scroll.scrollTop,
    };
    try { (event.currentTarget as Element).setPointerCapture(event.pointerId); } catch { /* ignore */ }
  }
  function openContextMenu(event: ReactMouseEvent, kind: "layer" | "caption", id: string) {
    event.preventDefault();
    event.stopPropagation();
    setCtxMenu({ x: event.clientX, y: event.clientY, kind, id });
  }
  // M2 任务 7：时间码输入确认（回车 / blur）。解析失败静默取消，不跳转。
  function commitTimeInput() {
    if (!canvas) { setEditingTime(false); setTimeDraft(""); return; }
    const frame = parseTimecodeInput(timeDraft, fps);
    if (frame !== null) onSeek(Math.max(0, Math.min(canvas.durationFrames - 1, frame)));
    setEditingTime(false);
    setTimeDraft("");
  }
  useEffect(() => { if (editingTime) timeInputRef.current?.focus(); }, [editingTime]);
  const canEditTiming = (layer: EditableLayer) => !layer.locked && layer.allowedEdits.includes("startFrame") && layer.allowedEdits.includes("durationFrames");
  const fps = canvas?.fps ?? 30;
  const durationSeconds = canvas ? canvas.durationFrames / fps : 0;
  const width = Math.max(960, durationSeconds * BASE_PIXELS_PER_SECOND * zoom);
  const pxPerFrame = width / Math.max(1, canvas?.durationFrames ?? 1);
  const pxPerMs = pxPerFrame * fps / 1000;
  const tickSeconds = zoom < .65 ? 20 : zoom < 1.4 ? 10 : zoom < 2.8 ? 5 : 2;
  // 背景网格动态密度：随缩放自动调整网格间距（与标尺刻度对齐）
  const gridSpacing = useMemo(() => {
    const baseSpacing = 120; // zoom=1 时的基准间距
    const adjusted = baseSpacing / zoom;
    // 分级到合理的整数值，避免过于细碎的网格
    if (adjusted < 30) return 20;
    if (adjusted < 60) return 40;
    if (adjusted < 100) return 80;
    if (adjusted < 160) return 120;
    if (adjusted < 240) return 200;
    return 300;
  }, [zoom]);
  const visibleLayers = artifact.editableLayers.filter((layer) => !layer.deleted);
  const effectLayers = visibleLayers.filter((layer) => !["caption", "video", "audio", "image"].includes(layer.kind));
  const captionLayers = visibleLayers.filter((layer) => layer.kind === "caption");
  const mediaLayers = visibleLayers.filter((layer) => layer.kind === "video" || layer.kind === "image");
  const audioLayers = visibleLayers.filter((layer) => layer.kind === "audio");
  // 折叠模式引用：画面组所有图层（用于堆叠徽章总数 / 未来可能的组信息聚合）
  const visualLayerCount = visibleLayers.filter((layer) => layer.kind !== "audio").length;

  // ── 轨道头组级控制 ───────────────────────────────────────
  // 片段由可编辑时间线自动分配到不重叠的车道；组级控件作用于当前车道。
  // 1) 组级「隐藏/显示」：遍历该轨道所有 layer 走 setTrackControl hidden
  // 2) 组级「锁定」：遍历该轨道所有 layer 走 onCommit({locked})
  // 3) 判定轨道当前状态：只要有 1 个 hidden 就显示为 active
  type TrackRow = { id: string; category: "effect" | "caption" | "media" | "audio"; label: string; layers: EditableLayer[]; count: number; kindHint: "visual" | "audio"; accent: string };
  function isTrackHidden(track: TrackRow): boolean {
    if (track.category === "caption" && track.layers.length === 0) return false;
    return track.layers.some((layer) => {
      const state = trackControls[layer.id];
      return state?.hidden ?? false;
    });
  }
  function isTrackLocked(track: TrackRow): boolean {
    if ((track.category === "caption" && track.layers.length === 0) || track.category === "audio") return false;
    return track.layers.some((layer) => layer.locked);
  }
  function isTrackMuted(track: TrackRow): boolean {
    if (track.category !== "audio") return false;
    return track.layers.some((layer) => {
      const state = trackControls[layer.id];
      return state?.muted ?? false;
    });
  }
  function toggleTrackHidden(track: TrackRow, event: ReactMouseEvent) {
    event.stopPropagation();
    event.preventDefault();
    const anyHidden = isTrackHidden(track);
    track.layers.forEach((layer) => {
      setTrackControl(layer.id, "hidden", !anyHidden, layer.kind);
    });
  }
  function toggleTrackLocked(track: TrackRow, event: ReactMouseEvent) {
    event.stopPropagation();
    event.preventDefault();
    const anyLocked = isTrackLocked(track);
    track.layers.forEach((layer) => {
      void onCommit(layer.id, { locked: !anyLocked });
    });
  }
  function toggleTrackMute(track: TrackRow, event: ReactMouseEvent) {
    event.stopPropagation();
    event.preventDefault();
    const anyMuted = isTrackMuted(track);
    track.layers.forEach((layer) => {
      setTrackControl(layer.id, "muted", !anyMuted, "audio");
    });
  }
  const project = useEditorStore((store) => store.project);
  const commitProject = useEditorStore((store) => store.commit);
  const setPlayheadMs = useEditorStore((store) => store.setPlayhead);
  const setSelection = useEditorStore((store) => store.setSelection);
  const trackControls = useEditorStore((store) => store.trackControls);
  const setTrackControl = useEditorStore((store) => store.setTrackControl);
  const pushToast = useEditorStore((store) => store.pushToast);
  const captions = project?.captions ?? [];
  const projectDurationMs = project?.settings.durationMs ?? Math.round((canvas?.durationFrames ?? 1) / fps * 1_000);
  // 语义化多轨车道（分镜动效 / 角标贴片 / 数字人画中画 / 双语字幕 / 口播与音乐）
  const sceneMotionLayers = visibleLayers.filter((layer) => layer.kind === "motion-graphic");
  const badgeOverlayLayers = visibleLayers.filter((layer) => layer.kind === "text" || layer.kind === "shape" || layer.kind === "motion-component");
  const sceneLanes = packTimelineLanes(sceneMotionLayers);
  const badgeLanes = packTimelineLanes(badgeOverlayLayers);
  const mediaLanes = packTimelineLanes(mediaLayers);
  const captionLanes = captions.length === 0 && captionLayers.length > 0 ? packTimelineLanes(captionLayers) : [];
  const audioLanes = packTimelineLanes(audioLayers);
  const captionTrackRows: TrackRow[] = captionLanes.length > 0
    ? captionLanes.map((layers, idx) => ({
        id: idx === 0 ? "caption" : `caption-${idx + 1}`,
        category: "caption" as const,
        label: captionLanes.length > 1 ? `双语字幕 ${idx + 1}` : "双语字幕",
        layers,
        count: layers.length,
        kindHint: "visual" as const,
        accent: "#f59e0b",
      }))
    : [{ id: "caption", category: "caption" as const, label: "双语字幕", layers: captionLayers, count: captions.length + captionLayers.length, kindHint: "visual" as const, accent: "#f59e0b" }];
  const trackRows: TrackRow[] = [
    ...badgeLanes.map((layers, idx) => ({
      id: `badge-${idx + 1}`,
      category: "effect" as const,
      label: badgeLanes.length > 1 ? `角标贴片 ${idx + 1}` : "角标贴片",
      layers,
      count: layers.length,
      kindHint: "visual" as const,
      accent: "#0ea5e9",
    })),
    ...sceneLanes.map((layers, idx) => ({
      id: `scene-${idx + 1}`,
      category: "effect" as const,
      label: sceneLanes.length > 1 ? `分镜动效 ${idx + 1}` : "分镜动效",
      layers,
      count: layers.length,
      kindHint: "visual" as const,
      accent: "#8b5cf6",
    })),
    ...captionTrackRows,
    ...mediaLanes.map((layers, idx) => ({
      id: `media-${idx + 1}`,
      category: "media" as const,
      label: mediaLanes.length > 1 ? `数字人画中画 ${idx + 1}` : "数字人主轨 / PIP",
      layers,
      count: layers.length,
      kindHint: "visual" as const,
      accent: "#3b82f6",
    })),
    ...audioLanes.map((layers, idx) => ({
      id: `audio-${idx + 1}`,
      category: "audio" as const,
      label: layers[0]?.name?.includes("音乐") ? "背景音乐" : layers[0]?.name?.includes("口播") ? "口播配音" : `音频轨道 ${idx + 1}`,
      layers,
      count: layers.length,
      kindHint: "audio" as const,
      accent: idx === 0 ? "#a855f7" : "#10b981",
    })),
  ];
  // 头部统计用的分类汇总（不随特效拆分为多行）
  const categoryStats = [
    { id: "effect", label: "特效", count: effectLayers.length, accent: "#8b5cf6" },
    { id: "caption", label: "字幕", count: captions.length + captionLayers.length, accent: "#f59e0b" },
    { id: "media", label: "画面", count: mediaLayers.length, accent: "#06b6d4" },
    { id: "audio", label: "音频", count: audioLayers.length, accent: "#10b981" },
  ];

  const selectedTrackId = useMemo(() => {
    if (selectedCaptionId) return "caption";
    const primaryLayerId = selectedLayerIds[selectedLayerIds.length - 1];
    return primaryLayerId ? trackRows.find((track) => track.layers.some((layer) => layer.id === primaryLayerId))?.id ?? null : null;
  }, [selectedCaptionId, selectedLayerIds, trackRows]);

  useEffect(() => {
    if (selectedCaptionId && !captions.some((caption) => caption.id === selectedCaptionId)) setSelectedCaptionId(null);
  }, [captions, selectedCaptionId]);

  // Caption inline edit state. Rendered as a sibling textarea (not nested in button),
  // following the same pattern documented by OpenChatCut's CaptionPreviewEditor.
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");
  const [captionSaving, setCaptionSaving] = useState(false);
  const [captionSaveError, setCaptionSaveError] = useState("");
  const captionEditorRef = useRef<HTMLTextAreaElement>(null);

  const saveCaptionEdit = async (): Promise<boolean> => {
    if (!editingCaptionId || captionSaving) return false;
    const caption = captions.find((item) => item.id === editingCaptionId);
    if (!caption || caption.text === captionDraft) {
      setEditingCaptionId(null);
      setCaptionSaveError("");
      return true;
    }
    setCaptionSaving(true);
    setCaptionSaveError("");
    const saved = await commitProject([{ type: "caption.update", captionId: editingCaptionId, text: captionDraft }], "修改字幕");
    setCaptionSaving(false);
    if (!saved) {
      setCaptionSaveError("字幕保存失败，请保留当前文字并重试。");
      return false;
    }
    setEditingCaptionId(null);
    return true;
  };
  const startCaptionEdit = async (captionId: string, text: string) => {
    if (editingCaptionId && editingCaptionId !== captionId && !await saveCaptionEdit()) return;
    setEditingCaptionId(captionId);
    setCaptionDraft(text);
    setCaptionSaveError("");
  };
  const cancelCaptionEdit = () => { if (!captionSaving) { setEditingCaptionId(null); setCaptionSaveError(""); } };
  const onCaptionEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void saveCaptionEdit(); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancelCaptionEdit(); }
  };

  useEffect(() => {
    if (!editingCaptionId) return;
    const editor = captionEditorRef.current;
    if (!editor) return;
    editor.focus();
    const end = editor.value.length;
    editor.setSelectionRange(end, end);
  }, [editingCaptionId]);

  // Exit caption edit when clicking outside the textarea (capture phase, like OpenChatCut).
  useEffect(() => {
    if (!editingCaptionId) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (!target.closest(".timeline-caption-editor") && !target.closest(".caption-clip")) {
        void saveCaptionEdit();
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [editingCaptionId, captionDraft, captions]);

  const ticks = useMemo(() => Array.from({ length: Math.ceil(durationSeconds / tickSeconds) + 1 }, (_, index) => index * tickSeconds), [durationSeconds, tickSeconds]);
  const showFrameTicks = zoom >= 2.8;
  // 拖拽性能地基（spec 4.3.10 / task 2.3）：帧刻度改为 CSS repeating-linear-gradient 背景，
  // 零 DOM 节点（原方案在 2.8x 缩放下 60s@30fps 生成约 1770 个 <i> 节点，是缩放卡顿主因）。
  const frameTicksCss = useMemo(() => {
    if (!showFrameTicks) return null;
    const period = Math.max(1, pxPerFrame);
    return (
      <div
        aria-hidden="true"
        className="timeline-frame-ticks"
        style={{ backgroundImage: `repeating-linear-gradient(to right, rgba(255,255,255,0.16) 0, rgba(255,255,255,0.16) 1px, transparent 1px, transparent ${period}px)` }}
      />
    );
  }, [showFrameTicks, pxPerFrame]);

  useEffect(() => {
    // 拖拽性能地基（spec 4.3.10）：rAF 合并高频 pointermove 的 setState，每帧最多渲染 1 次。
    // M2 spec 4.2.5/4.2.6 同步：rAF 内同步更新 snapLine/dragGhost，避免节流导致吸附提示卡顿。
    function scheduleRender() {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        if (pendingDraftRef.current) setDraft(pendingDraftRef.current);
        if (pendingCaptionRef.current) setCaptionTimingDraft(pendingCaptionRef.current);
        // 同步吸附线 + 幽灵预览 + 拖拽时间码 tooltip（同一帧渲染）
        const snap = pendingSnapRef.current;
        setSnapLine(snap);
        const ghost = pendingGhostRef.current;
        setDragGhost(ghost);
        const tip = pendingTooltipRef.current;
        setDragTooltip(tip);
      });
    }
    // M2 spec 4.2.5：吸附点缓存（拖拽开始时计算一次，拖拽中只查找最近点）。
    // 拖拽过程中其他图层不会动，无需每次重新计算。
    let snapPointsCache: number[] = [];
    const snapThreshold = Math.max(2, Math.round(fps * 0.08)); // ~80ms 或最少 2 帧
    function updateSnapAndGhost(active: NonNullable<Interaction>, nextDraft: Draft | null) {
      // 吸附线（仅在图层 move 模式生效，且 snapEnabled=true 且非 Alt 关闭）
      if (nextDraft && active.kind === "layer" && active.mode === "move" && snapEnabled) {
        const snap = findNearestSnap(nextDraft.startFrame, snapPointsCache, snapThreshold);
        if (snap !== null && snap !== nextDraft.startFrame) {
          // 应用吸附：把 startFrame 吸附到 snap 点
          nextDraft = { ...nextDraft, startFrame: snap };
          pendingSnapRef.current = { frame: snap, label: formatTime(snap / fps) };
        } else {
          pendingSnapRef.current = null;
        }
      } else {
        pendingSnapRef.current = null;
      }
      // 幽灵预览（图层 move 模式 + 拖拽已开始移动）
      if (nextDraft && active.kind === "layer" && active.mode === "move" && active.moved) {
        pendingGhostRef.current = {
          layerId: nextDraft.id,
          left: nextDraft.startFrame * pxPerFrame,
          width: Math.max(12, nextDraft.durationFrames * pxPerFrame),
        };
      } else {
        pendingGhostRef.current = null;
      }
    }
    function move(event: PointerEvent) {
      const active = interaction.current;
      if (!active || !canvas) return;
      const dx = event.clientX - active.originX;
      if (!active.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      if (!active.moved) {
        active.moved = true;
        if (active.kind === "layer") {
          onSelectLayers([active.layer.id]);
          // 拖拽开始时计算吸附点缓存（包含除自己外的所有可见图层）
          snapPointsCache = collectSnapPoints(
            visibleLayers.filter((l) => l.id !== active.layer.id),
            currentFrame,
          );
        }
      }
      if (active.kind === "caption") {
        const frameMs = 1_000 / fps;
        const rawDeltaMs = dx / Math.max(pxPerMs, Number.EPSILON);
        const deltaMs = event.altKey ? Math.round(rawDeltaMs) : Math.round(Math.round(rawDeltaMs / frameMs) * frameMs);
        const minimumMs = Math.max(1, Math.round(frameMs));
        const { caption, mode } = active;
        const next = mode === "trim-start"
          ? { id: caption.id, startMs: Math.max(0, Math.min(caption.endMs - minimumMs, caption.startMs + deltaMs)), endMs: caption.endMs }
          : { id: caption.id, startMs: caption.startMs, endMs: Math.max(caption.startMs + minimumMs, Math.min(projectDurationMs, caption.endMs + deltaMs)) };
        captionTimingDraftRef.current = next;
        pendingCaptionRef.current = next;
        scheduleRender();
      } else {
        // M2 spec 4.2.5：Alt 关闭吸附（与剪映一致）。原 snapFrame 函数仅在帧级别吸附，
        // 现改为先计算 deltaFrames，再由 updateSnapAndGhost 做最近邻吸附。
        const rawDeltaFrames = Math.round(dx / pxPerFrame);
        const deltaFrames = event.altKey ? rawDeltaFrames : snapFrame(rawDeltaFrames, fps, false);
        const { layer, mode } = active;
        let nextDraft: Draft | null = null;
        if (mode === "move") {
          nextDraft = { id: layer.id, startFrame: Math.max(0, Math.min(canvas.durationFrames - layer.durationFrames, layer.startFrame + deltaFrames)), durationFrames: layer.durationFrames };
        } else if (mode === "trim-start") {
          const mediaMinimumStart = ["video", "audio"].includes(layer.kind) ? layer.startFrame - (layer.mediaStartFrame ?? 0) : 0;
          const nextStart = Math.max(0, mediaMinimumStart, Math.min(layer.startFrame + layer.durationFrames - MIN_DURATION_FRAMES, layer.startFrame + deltaFrames));
          nextDraft = { id: layer.id, startFrame: nextStart, durationFrames: layer.durationFrames + layer.startFrame - nextStart };
        } else {
          const nextDuration = Math.max(MIN_DURATION_FRAMES, Math.min(canvas.durationFrames - layer.startFrame, layer.durationFrames + deltaFrames));
          nextDraft = { id: layer.id, startFrame: layer.startFrame, durationFrames: nextDuration };
        }
        updateSnapAndGhost(active, nextDraft);
        draftRef.current = nextDraft; pendingDraftRef.current = nextDraft; scheduleRender();
      }
      // M3 H15：拖拽到视口左右边缘 20px 内 → rAF 持续按深度比例滚动（指针静止也滚，直到松手）
      {
        const sc = scrollRef.current;
        if (sc) {
          const sr = sc.getBoundingClientRect();
          const distLeft = event.clientX - sr.left;
          const distRight = sr.right - event.clientX;
          if (distLeft < EDGE_ZONE) {
            edgeScrollDeltaRef.current = -EDGE_MAX_SPEED * (1 - distLeft / EDGE_ZONE);
            startEdgeScrollRef.current?.();
          } else if (distRight < EDGE_ZONE) {
            edgeScrollDeltaRef.current = EDGE_MAX_SPEED * (1 - distRight / EDGE_ZONE);
            startEdgeScrollRef.current?.();
          } else {
            edgeScrollDeltaRef.current = 0;
          }
        }
      }
      // M4 任务 3：拖拽时间码 tooltip（跟随光标，显示当前 move/trim 起止时间码）
      {
        let text = "";
        if (active.kind === "caption") {
          const c = captionTimingDraftRef.current;
          if (c) text = active.mode === "trim-start" ? `◀ ${formatTime(c.startMs / 1_000)}` : `▶ ${formatTime(c.endMs / 1_000)}`;
        } else {
          const d = draftRef.current;
          if (d) {
            text = active.mode === "move"
              ? `→ ${formatTime(d.startFrame / fps)}`
              : active.mode === "trim-start"
                ? `◀ ${formatTime(d.startFrame / fps)}`
                : `▶ ${formatTime((d.startFrame + d.durationFrames) / fps)}`;
          }
        }
        if (text) pendingTooltipRef.current = { x: event.clientX, y: event.clientY, text };
        else pendingTooltipRef.current = null;
      }
    }
    function end() {
      const active = interaction.current;
      if (!active) return;
      if (active.moved) {
        if (active.kind === "caption") {
          const latest = captionTimingDraftRef.current;
          if (latest) void commitProject([{ type: "caption.updateTiming", captionId: latest.id, startMs: latest.startMs, endMs: latest.endMs }], "裁剪字幕");
        } else {
          const latest = draftRef.current;
          if (latest) onCommit(latest.id, { startFrame: latest.startFrame, durationFrames: latest.durationFrames });
        }
      }
      try { active.target.releasePointerCapture(active.pointerId); } catch { /* already released */ }
      interaction.current = null;
      draftRef.current = null;
      setDraft(null);
      captionTimingDraftRef.current = null;
      setCaptionTimingDraft(null);
      // 清理吸附线 + 幽灵预览 + 拖拽 tooltip + 边缘滚动
      setSnapLine(null);
      setDragGhost(null);
      setDragTooltip(null);
      pendingSnapRef.current = null;
      pendingGhostRef.current = null;
      pendingTooltipRef.current = null;
      edgeScrollDeltaRef.current = 0;
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [canvas, commitProject, currentFrame, fps, onCommit, onSelectLayers, projectDurationMs, pxPerFrame, pxPerMs, snapEnabled, visibleLayers]);

  // Esc 优先级链：时间码输入 > 字幕编辑 > 框选 > 右键菜单 > 清空多选 > 清空单选
  useEffect(() => {
    function handleEsc(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      // 1. 时间码输入
      if (editingTime) {
        setEditingTime(false);
        setTimeDraft("");
        return;
      }
      // 2. 字幕编辑
      if (editingCaptionId) {
        cancelCaptionEdit();
        return;
      }
      // 3. 框选（marquee）
      if (marqueeing || marquee) {
        setMarqueeing(false);
        setMarquee(null);
        marqueeRef.current = null;
        return;
      }
      // 4. 右键菜单
      if (ctxMenu) {
        setCtxMenu(null);
        return;
      }
      // 5. 清空多选
      if (selectedLayerIds.length > 1) {
        onSelectLayers([]);
        return;
      }
      // 6. 清空单选
      if (selectedLayerIds.length === 1 || selectedCaptionId) {
        onSelectLayers([]);
        setSelectedCaptionId(null);
        return;
      }
    }
    window.addEventListener("keydown", handleEsc, true);
    return () => window.removeEventListener("keydown", handleEsc, true);
  }, [editingTime, editingCaptionId, marqueeing, marquee, ctxMenu, selectedLayerIds, selectedCaptionId, onSelectLayers, cancelCaptionEdit]);

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (!canvas || document.activeElement?.matches("input,textarea,select,[contenteditable='true']")) return;
      const selectedCaption = captions.find((item) => item.id === selectedCaptionId);
      if (selectedCaption) {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
          const splitMs = Math.round(currentFrame / fps * 1_000);
          if (canSplitCaptionAtMs(selectedCaption, splitMs)) {
            event.preventDefault();
            void splitCaption(selectedCaption, splitMs);
          }
          return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          void commitProject([{ type: "caption.delete", captionId: selectedCaption.id }], "删除字幕");
          setSelectedCaptionId(null);
          return;
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const step = event.shiftKey ? Math.round(fps) : 1;
          const direction = event.key === "ArrowLeft" ? -1 : 1;
          onSeek(Math.max(0, Math.min(canvas.durationFrames - 1, currentFrame + direction * step)));
        }
        return;
      }
      if (!primaryLayerId) return;
      const layer = artifact.editableLayers.find((item) => item.id === primaryLayerId);
      if (!layer) return;
      const action = timelineShortcutAction(event, layer, currentFrame);
      if (action === "split") {
        event.preventDefault();
        // 多选：对每一个可分割的选中图层在播放头处分割
        for (const id of selectedLayerIds) {
          const candidate = artifact.editableLayers.find((item) => item.id === id && !item.deleted);
          if (candidate && canSplitLayerAtFrame(candidate, currentFrame)) void onSplit(id, currentFrame);
        }
        return;
      }
      if (action === "delete") {
        event.preventDefault();
        // 多选：删除所有选中的未锁定图层（锁定图层由 onDelete 侧拒绝）
        for (const id of selectedLayerIds) {
          const candidate = artifact.editableLayers.find((item) => item.id === id && !item.deleted);
          if (candidate && !candidate.locked) void onDelete(id);
        }
        return;
      }
      if (action === "seek-left" || action === "seek-right") {
        event.preventDefault();
        const step = event.shiftKey ? Math.round(fps) : 1;
        const direction = action === "seek-left" ? -1 : 1;
        onSeek(Math.max(0, Math.min(canvas.durationFrames - 1, currentFrame + direction * step)));
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [artifact.editableLayers, canvas, captions, currentFrame, fps, onDelete, onSeek, onSplit, primaryLayerId, selectedCaptionId, selectedLayerIds]);

  const selectedCaption = captions.find((caption) => caption.id === selectedCaptionId);
  const selectedLayer = selectedCaption ? undefined : visibleLayers.find((layer) => layer.id === primaryLayerId);

  async function rippleDelete(layerId: string): Promise<boolean> {
    // 真正的波纹删除（G3 / spec 4.3.3）：删除图层后，把 startFrame 在它之后的所有
    // 未删除图层（跨轨道全局前移，与剪映波纹删除语义一致）按 duration 前移，
    // 合拢空隙。locked 或缺少 startFrame 编辑权限的图层跳过并汇总提示。
    const target = artifact.editableLayers.find((layer) => layer.id === layerId && !layer.deleted);
    if (!target) return false;
    const startFrame = target.startFrame;
    const duration = target.durationFrames;
    const deleted = await onDelete(layerId);
    if (!deleted) return false;
    let moved = 0;
    let skipped = 0;
    const subsequent = artifact.editableLayers
      .filter((layer) => !layer.deleted && layer.id !== layerId && layer.startFrame > startFrame)
      .sort((a, b) => a.startFrame - b.startFrame);
    for (const layer of subsequent) {
      if (layer.locked || !layer.allowedEdits.includes("startFrame")) {
        skipped += 1;
        continue;
      }
      const nextStart = Math.max(0, layer.startFrame - duration);
      await onCommit(layer.id, { startFrame: nextStart });
      moved += 1;
    }
    // M2 任务 10：字幕联动前移。caption 走 project 级 operations，一次性批量合并为单个
    // HistoryEntry（天然单步 undo，与 spec 4.3.3 的妥协说明一致）。仅平移完全处于被删
    // 片段之后的字幕，避免与仍在播放区内的字幕错位。
    const gapMs = (duration / fps) * 1000;
    const gapEndMs = ((startFrame + duration) / fps) * 1000;
    const shiftedCaptions = captions
      .filter((caption) => caption.startMs >= gapEndMs)
      .map((caption) => ({ type: "caption.updateTiming" as const, captionId: caption.id, startMs: caption.startMs - gapMs, endMs: caption.endMs - gapMs }));
    if (shiftedCaptions.length) await commitProject(shiftedCaptions, "波纹删除-字幕联动前移");
    // 播放头若在被删片段之后，同步前移以保持指向同一内容
    if (currentFrame > startFrame + duration) onSeek(currentFrame - duration);
    if (moved > 0 || skipped > 0) {
      pushToast(
        skipped > 0
          ? `已前移 ${moved} 个片段，${skipped} 个因锁定或权限跳过`
          : `已前移 ${moved} 个片段`,
        "success",
      );
    }
    return true;
  }

  // 播放时自动跟随滚动，保持播放头在视口 40% 位置（JianYing jog 模式）
  // M3 H17：播放中用户手动平移 → manualScrollOverride=true，跟随让位；重新播放 → 恢复跟随（见下方 effect）。
  // 程序化滚动前置 programmaticScrollRef=true，避免 onScroll 误判为用户滚动。
  useEffect(() => {
    if (!canvas) return;
    if (manualScrollOverride) return;
    const scroll = scrollRef.current;
    if (!scroll) return;
    const playheadX = currentFrame * pxPerFrame;
    const viewport = scroll.clientWidth;
    const currentLeft = scroll.scrollLeft;
    // 仅在播放头接近视口边缘（左侧 10% 或右侧 90%）时才滚动，避免手动浏览时被打断
    if (playheadX < currentLeft + viewport * 0.1 || playheadX > currentLeft + viewport * 0.9) {
      const targetLeft = playheadX - viewport * 0.4;
      programmaticScrollRef.current = true;
      scroll.scrollTo({ left: Math.max(0, targetLeft), behavior: "auto" });
    }
  }, [canvas, currentFrame, pxPerFrame, manualScrollOverride]);

  // M3 H17：playing 由 false→true（用户重新按下播放）→ 清掉 manualScrollOverride 恢复跟随。
  useEffect(() => {
    if (playing && !prevPlayingRef.current) setManualScrollOverride(false);
    prevPlayingRef.current = Boolean(playing);
  }, [playing, setManualScrollOverride]);

  // M3 H17 + H15：滚动容器监听。
  // - onScroll：非程序化滚动即用户手动平移 → setManualScrollOverride(true)（播放中跟随让位）。
  // - 边缘自动滚动（H15）：拖拽/框选进行中且指针在左右 20px 边缘内时，rAF 持续按 delta 滚动。
  //   move handler 计算 delta（含方向+深度比例）写入 edgeScrollDeltaRef，edgeLoop 每帧应用。
  //   指针静止在边缘时 edgeLoop 仍持续滚动，直到拖拽结束。
  const EDGE_ZONE = 20;
  const EDGE_MAX_SPEED = 16;
  const startEdgeScrollRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const scroller = el;
    function onScroll() {
      // 垂直滚动同步：轨道头跟随内容区滚动
      if (labelsRef.current && labelsRef.current.scrollTop !== scroller.scrollTop) {
        labelsRef.current.scrollTop = scroller.scrollTop;
      }
      if (programmaticScrollRef.current) {
        programmaticScrollRef.current = false;
        return;
      }
      // 用户手动滚动 → 让位自动跟随（H17）
      if (!manualScrollOverride) setManualScrollOverride(true);
    }
    function edgeLoop() {
      edgeScrollRafRef.current = null;
      const node = scrollRef.current;
      if (!node) return;
      const delta = edgeScrollDeltaRef.current;
      if (delta !== 0) node.scrollLeft += delta;
      // 仅在拖拽/框选进行中持续滚动
      if (interaction.current || marqueeing) {
        edgeScrollRafRef.current = requestAnimationFrame(edgeLoop);
      }
    }
    // 启动边缘滚动的入口：由各 move handler 在指针进入边缘时调用（通过 ref 暴露，避免 window 污染）
    startEdgeScrollRef.current = () => {
      if (edgeScrollRafRef.current === null) {
        edgeScrollRafRef.current = requestAnimationFrame(edgeLoop);
      }
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (edgeScrollRafRef.current !== null) cancelAnimationFrame(edgeScrollRafRef.current);
      startEdgeScrollRef.current = null;
    };
  }, [manualScrollOverride, marqueeing, setManualScrollOverride]);

  useEffect(() => {
    const onShortcut = (event: Event) => {
      const action = (event as CustomEvent<string>).detail;
      if (action === "zoom-in") setZoom((value) => Math.min(MAX_ZOOM, value * 1.35));
      else if (action === "zoom-out") setZoom((value) => Math.max(MIN_ZOOM, value / 1.35));
      else if (action === "zoom-fit") { setZoom(MIN_ZOOM); scrollRef.current?.scrollTo({ left: 0 }); }
      // M3 spec 4.3 任务 6：接通 select-all 死快捷键。选中所有未锁定、未删除的图层。
      else if (action === "select-all") {
        const allIds = visibleLayers.filter((l) => !l.locked).map((l) => l.id);
        if (allIds.length) {
          onSelectLayers(allIds);
          setSelectedCaptionId(null);
        }
      }
      // 波纹删除作用于主选图层（多选中以最后一个为准）；锁定图层跳过。
      // 多选批量波纹需要 artifact 契约的批量 edit kind 才能单步正确合拢（见 spec 契约扩展章节），
      // 当前对每组选中图层分别执行 rippleDelete 会重复前移，故仅对主选执行。
      else if (action === "ripple-delete" && selectedLayer && !selectedLayer.locked) void rippleDelete(selectedLayer.id);
    };
    window.addEventListener("kanvis:shortcut", onShortcut);
    return () => window.removeEventListener("kanvis:shortcut", onShortcut);
  }, [selectedLayer, visibleLayers, onSelectLayers]);

  // G5: 标尺/播放头刮擦——按下即 seek 并进入连续刮擦，move 持续 seek，松手结束
  useEffect(() => {
    if (!scrubbing) return;
    function move(event: PointerEvent) {
      const ruler = rulerRef.current;
      if (!ruler || !canvas) return;
      const rect = ruler.getBoundingClientRect();
      const ratio = (event.clientX - rect.left) / rect.width;
      onSeek(timelineSeekFrame(ratio, canvas.durationFrames));
    }
    function up() { setScrubbing(false); }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [canvas, onSeek, scrubbing]);

  // G1: 滚轮缩放（以鼠标位置为锚点）+ Shift+滚轮横向滚动
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    function onWheel(event: WheelEvent) {
      const node = scrollRef.current;
      if (!node) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = node.getBoundingClientRect();
        const viewportX = event.clientX - rect.left;
        const contentX = viewportX + node.scrollLeft;
        const timeAtMouse = contentX / (BASE_PIXELS_PER_SECOND * zoom);
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, event.deltaY < 0 ? zoom * 1.15 : zoom / 1.15));
        setZoom(next);
        node.scrollLeft = timeAtMouse * (BASE_PIXELS_PER_SECOND * next) - viewportX;
      } else if (event.shiftKey) {
        event.preventDefault();
        node.scrollLeft += event.deltaY;
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoom]);

  // M1 框选（spec 4.3.2）：marqueeing 期间挂 window 监听，松手结算；未移动则视为点击空白取消选择（H4）
  useEffect(() => {
    if (!marqueeing) return;
    function move(event: PointerEvent) {
      const m = marqueeRef.current;
      if (!m) return;
      if (Math.abs(event.clientX - m.x0) > 3 || Math.abs(event.clientY - m.y0) > 3) marqueeMovedRef.current = true;
      m.x1 = event.clientX;
      m.y1 = event.clientY;
      setMarquee({ ...m });
      // M3 H15：框选到视口左右边缘 → 持续滚动（与片段拖拽同套 edgeScroll 机制）
      {
        const sc = scrollRef.current;
        if (sc) {
          const sr = sc.getBoundingClientRect();
          const distLeft = event.clientX - sr.left;
          const distRight = sr.right - event.clientX;
          if (distLeft < EDGE_ZONE) {
            edgeScrollDeltaRef.current = -EDGE_MAX_SPEED * (1 - distLeft / EDGE_ZONE);
            startEdgeScrollRef.current?.();
          } else if (distRight < EDGE_ZONE) {
            edgeScrollDeltaRef.current = EDGE_MAX_SPEED * (1 - distRight / EDGE_ZONE);
            startEdgeScrollRef.current?.();
          } else {
            edgeScrollDeltaRef.current = 0;
          }
        }
      }
    }
    function up(event: PointerEvent) {
      const m = marqueeRef.current;
      marqueeRef.current = null;
      setMarqueeing(false);
      setMarquee(null);
      edgeScrollDeltaRef.current = 0;
      if (!m) return;
      if (!marqueeMovedRef.current) {
        onSelectLayers([]);
        setSelectedCaptionId(null);
        return;
      }
      finalizeMarquee(m, event.shiftKey);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [marqueeing, onSelectLayers]);

  if (!canvas) return null;
  const editingCaption = captions.find((caption) => caption.id === editingCaptionId);
  const splitTimeMs = Math.round(currentFrame / fps * 1_000);
  const canSplitSelected = selectedCaption
    ? canSplitCaptionAtMs(selectedCaption, splitTimeMs)
    : Boolean(selectedLayer && canSplitLayerAtFrame(selectedLayer, currentFrame));
  // M1 多选（spec 4.3.2）：Shift 点击 = 以主选为锚点，按时间序连续选中到目标图层之间的所有图层
  function rangeSelectLayers(targetId: string): string[] {
    const anchor = primaryLayerId;
    if (!anchor || anchor === targetId) return [targetId];
    const ordered = [...visibleLayers].sort((a, b) => a.startFrame - b.startFrame);
    const anchorLayer = ordered.find((layer) => layer.id === anchor);
    const targetLayer = ordered.find((layer) => layer.id === targetId);
    if (!anchorLayer || !targetLayer) return [targetId];
    const lo = Math.min(anchorLayer.startFrame, targetLayer.startFrame);
    const hi = Math.max(anchorLayer.startFrame, targetLayer.startFrame);
    return ordered.filter((layer) => layer.startFrame >= lo && layer.startFrame <= hi).map((layer) => layer.id);
  }

  // M1 框选（spec 4.3.2）：在空白轨道区域按下并拖拽画矩形，命中（相交判定，非全包）的片段入选。
  function startMarquee(event: ReactPointerEvent) {
    if (event.button !== 0) return;
    const target = event.target as Element;
    // 片段 / 播放头 / 标尺 / 裁切手柄上的按下交给各自的拖拽逻辑，不触发框选
    if (target.closest(".artifact-track-clip") || target.closest(".timeline-playhead") || target.closest(".timeline-ruler") || target.closest(".timeline-trim-handle")) return;
    event.preventDefault();
    const rect = { x0: event.clientX, y0: event.clientY, x1: event.clientX, y1: event.clientY };
    marqueeRef.current = rect;
    marqueeMovedRef.current = false;
    setMarquee(rect);
    setMarqueeing(true);
  }

  // 框选结束：按矩形与片段 DOM 的相交判定收集命中图层（字幕最佳努力单选）
  function finalizeMarquee(rect: { x0: number; y0: number; x1: number; y1: number }, additive: boolean) {
    const content = contentRef.current;
    if (!content) return;
    const rx0 = Math.min(rect.x0, rect.x1);
    const rx1 = Math.max(rect.x0, rect.x1);
    const ry0 = Math.min(rect.y0, rect.y1);
    const ry1 = Math.max(rect.y0, rect.y1);
    const layerIds: string[] = [];
    const captionIds: string[] = [];
    content.querySelectorAll<HTMLElement>("[data-layer-id],[data-caption-id]").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.right >= rx0 && r.left <= rx1 && r.bottom >= ry0 && r.top <= ry1) {
        const lid = el.getAttribute("data-layer-id");
        const cid = el.getAttribute("data-caption-id");
        if (lid) layerIds.push(lid);
        else if (cid) captionIds.push(cid);
      }
    });
    if (layerIds.length) {
      // 框选图层 = 进入图层选择语义，清空字幕单选（与 clip 点击行为一致）
      setSelectedCaptionId(null);
      onSelectLayers(additive ? Array.from(new Set([...selectedLayerIds, ...layerIds])) : layerIds);
    } else if (captionIds.length) {
      setSelectedCaptionId(captionIds[0] ?? null);
    }
  }

  function startScrub(event: ReactPointerEvent) {
    event.preventDefault();
    event.stopPropagation();
    const ruler = rulerRef.current;
    if (ruler && canvas) {
      const rect = ruler.getBoundingClientRect();
      const ratio = (event.clientX - rect.left) / rect.width;
      onSeek(timelineSeekFrame(ratio, canvas.durationFrames));
    }
    setScrubbing(true);
  }
  function startDrag(event: ReactPointerEvent, layer: EditableLayer, mode: DragMode) {
    if (!canEditTiming(layer)) return;
    event.stopPropagation();
    // Do not preventDefault — setPointerCapture + touchAction:'none' on the clip handles the rest.
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    // M3 H9：播放中开始拖拽 → 先自动暂停再执行（剪映语义，避免拖拽与播放争抢帧）。
    onPlayingChange?.(false);
    setSelectedCaptionId(null);
    draftRef.current = null;
    interaction.current = { kind: "layer", mode, layer, originX: event.clientX, moved: false, pointerId: event.pointerId, target: event.currentTarget as Element };
  }

  function startCaptionDrag(event: ReactPointerEvent, caption: Caption, mode: "trim-start" | "trim-end") {
    event.preventDefault();
    event.stopPropagation();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    // M3 H9：播放中开始裁剪字幕 → 先自动暂停。
    onPlayingChange?.(false);
    setSelectedCaptionId(caption.id);
    setSelection(caption.sceneId);
    captionTimingDraftRef.current = null;
    interaction.current = { kind: "caption", mode, caption, originX: event.clientX, moved: false, pointerId: event.pointerId, target: event.currentTarget as Element };
  }

  async function splitCaption(caption: Caption, atMs: number): Promise<boolean> {
    if (!canSplitCaptionAtMs(caption, atMs)) return false;
    const rightCaptionId = `caption-split-${crypto.randomUUID()}`;
    const saved = await commitProject([{ type: "caption.split", captionId: caption.id, rightCaptionId, splitMs: atMs }], "分割字幕");
    if (saved) setSelectedCaptionId(rightCaptionId);
    return saved;
  }

  function renderClip(layer: EditableLayer) {
    // M2 spec 4.2.6：拖拽幽灵预览——被拖图层保持原位置（dragGhost 表示目标位置）。
    // trim 模式仍走实时 draft（修改原片段宽度，体验更直观）；只有 move 走幽灵预览。
    const isGhostTarget = dragGhost?.layerId === layer.id;
    const value = (isGhostTarget ? layer : (draft?.id === layer.id ? draft : layer));
    const isSelected = selectedLayerIds.includes(layer.id);
    const canEdit = canEditTiming(layer);
    const left = value.startFrame * pxPerFrame;
    const clipWidth = Math.max(12, value.durationFrames * pxPerFrame);
    // 计算轨道控件状态（合并 solo 语义）
    const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
    const isHidden = resolved.hidden;
    const isMuted = resolved.muted;
    // M2 任务 2：音频片段用确定性波形背景（零节点）；视频/图像用 CSS 渐变（media-lane / kind-image 规则）
    const separatedWidth = Math.max(12, clipWidth - 3);
    const isUnrevealed = Boolean(replayRevealSet && !replayRevealSet.has(layer.id));
    const isFreshBuilt = freshLayerId === layer.id;
    const clipStyle: React.CSSProperties = { left, width: separatedWidth, touchAction: "none", userSelect: "none" };
    if (layer.kind === "audio") {
      clipStyle.backgroundImage = audioWaveformBg(layer.id);
    } else if (layer.kind === "caption") {
      clipStyle.backgroundColor = "rgba(217, 119, 6, 0.24)";
      clipStyle.boxShadow = "inset 3px 0 0 0 #f59e0b";
      clipStyle.borderColor = "rgba(251, 191, 36, 0.55)";
      clipStyle.color = "#fef3c7";
    } else if (layer.kind === "motion-graphic") {
      clipStyle.backgroundColor = "rgba(124, 58, 237, 0.28)";
      clipStyle.boxShadow = "inset 3px 0 0 0 #a78bfa";
      clipStyle.borderColor = "rgba(167, 139, 250, 0.58)";
      clipStyle.color = "#ede9fe";
    } else if (layer.kind === "text" || layer.kind === "shape" || layer.kind === "motion-component") {
      clipStyle.backgroundColor = "rgba(14, 165, 233, 0.24)";
      clipStyle.boxShadow = "inset 3px 0 0 0 #38bdf8";
      clipStyle.borderColor = "rgba(56, 189, 248, 0.55)";
      clipStyle.color = "#e0f2fe";
    } else if (layer.kind === "video" || layer.kind === "image") {
      // 内联背景确保视频条可见（CSS media-lane 规则在堆叠 wrapper 内可能不生效）
      clipStyle.backgroundColor = "rgba(37, 99, 235, 0.36)";
      clipStyle.backgroundImage = "linear-gradient(90deg, rgba(255,255,255,.10) 0 18%, rgba(255,255,255,.02) 18% 38%, rgba(255,255,255,.11) 38% 58%, rgba(255,255,255,.03) 58% 78%, rgba(255,255,255,.10) 78% 100%), linear-gradient(180deg, rgba(255,255,255,.08), transparent 46%)";
      clipStyle.boxShadow = "inset 3px 0 0 0 #60a5fa";
      clipStyle.borderColor = "rgba(96, 165, 250, 0.58)";
      clipStyle.color = "#eff6ff";
    }
    if (isGhostTarget) {
      // 原位置降透明度（仍占位），让 dragGhost 透出在上方
      clipStyle.opacity = 0.4;
      clipStyle.pointerEvents = "none";
    }
    return (
      <>
        <div
          className={`artifact-track-clip ${layer.kind === "image" ? "kind-image" : ""} ${isSelected ? "active" : ""} ${layer.locked ? "locked" : ""} ${!layer.visible ? "is-disabled" : ""} ${isHidden ? "is-hidden" : ""} ${isMuted ? "is-muted" : ""} ${isGhostTarget ? "is-ghost-source" : ""} ${isUnrevealed ? "is-unrevealed-build" : ""} ${isFreshBuilt ? "is-fresh-built" : ""}`}
          key={layer.id}
          data-layer-id={layer.id}
          onClick={(event) => {
            setSelectedCaptionId(null);
            // M1 多选（spec 4.3.2）：Ctrl/Cmd 点击切换；Shift 点击连续选；否则单选
            if (event.ctrlKey || event.metaKey) {
              onSelectLayers(selectedLayerIds.includes(layer.id) ? selectedLayerIds.filter((id) => id !== layer.id) : [...selectedLayerIds, layer.id]);
            } else if (event.shiftKey) {
              onSelectLayers(rangeSelectLayers(layer.id));
            } else {
              onSelectLayers([layer.id]);
            }
            onSeek(clipPreviewFrame(layer, fps));
          }}
          onPointerDown={(event) => startDrag(event, layer, "move")}
          onContextMenu={(event) => openContextMenu(event, "layer", layer.id)}
          role="button"
          tabIndex={0}
          style={clipStyle}
          title={`${layer.name ?? layer.id} · ${formatTime(value.startFrame / fps)}${!layer.visible ? " · 已停用 (Shift+E)" : ""}${isHidden ? " · 已隐藏" : ""}${isMuted ? " · 已静音" : ""}`}
        >
          {canEdit ? <div className="timeline-trim-handle start" onPointerDown={(event) => startDrag(event, layer, "trim-start")} role="button" aria-label="裁切起点" /> : null}
          <span className="clip-label">{layer.name ?? layer.text ?? layer.id}</span>
          <small>{(value.durationFrames / fps).toFixed(1)}s</small>
          {layer.locked ? <span className="clip-lock" aria-hidden="true">🔒</span> : null}
          {canEdit ? <div className="timeline-trim-handle end" onPointerDown={(event) => startDrag(event, layer, "trim-end")} role="button" aria-label="裁切终点" /> : null}
        </div>
        {isGhostTarget && dragGhost ? (
          <div
            className={`artifact-track-clip drag-ghost ${layer.kind === "image" ? "kind-image" : ""} ${isSelected ? "active" : ""}`}
            aria-hidden="true"
            style={{ left: dragGhost.left, width: dragGhost.width, touchAction: "none" }}
          >
            <span className="clip-label">{layer.name ?? layer.text ?? layer.id}</span>
            <small>{(value.durationFrames / fps).toFixed(1)}s</small>
          </div>
        ) : null}
      </>
    );
  }

  /**
   * 渲染轨道头控件（mute/hide/solo/lock）。
   * - 音频轨道显示 mute 按钮
   * - 视频类轨道显示 hide 按钮
   * - 所有轨道显示 solo 和 lock 按钮
   * Shift+点击 mute/hide 实现快速 solo（其他同类型轨道全部静音/隐藏）
   */
  function renderTrackControls(layer: EditableLayer) {
    const isAudio = layer.kind === "audio";
    const own = trackControls[layer.id] ?? { muted: false, hidden: false, solo: false, kind: isAudio ? "audio" as const : "visual" as const };
    const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
    const isLocked = layer.locked;

    const toggleMute = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      // Shift+点击：solo 该轨道（其他音频轨道静音）
      if (event.shiftKey) {
        // 先清除所有音频 solo，再设当前
        Object.entries(trackControls).forEach(([id, state]) => {
          if (id !== layer.id && state.solo) setTrackControl(id, "solo", false, layer.kind);
        });
        setTrackControl(layer.id, "solo", !own.solo, layer.kind);
      } else {
        setTrackControl(layer.id, "muted", !own.muted, layer.kind);
      }
    };

    const toggleHide = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      // Shift+点击：solo 该轨道（其他视频轨道隐藏）
      if (event.shiftKey) {
        Object.entries(trackControls).forEach(([id, state]) => {
          if (id !== layer.id && state.solo) setTrackControl(id, "solo", false, layer.kind);
        });
        setTrackControl(layer.id, "solo", !own.solo, layer.kind);
      } else {
        // B4 修复:用 own.hidden（用户显式意图）而不是 resolved.hidden（合并值），避免眼睛卡死
        setTrackControl(layer.id, "hidden", !own.hidden, layer.kind);
      }
    };

    const toggleSolo = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      setTrackControl(layer.id, "solo", !own.solo, layer.kind);
    };

    const toggleLock = (event: ReactMouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      // lock 直接走 artifact patch，持久化到 artifact
      onCommit(layer.id, { locked: !isLocked });
    };

    return (
      <div className="track-controls" role="group" aria-label={`轨道控件：${layer.name ?? layer.id}`}>
        {isAudio ? (
          <button
            aria-label={resolved.muted ? "取消静音" : "静音轨道"}
            className={`track-control-btn ${resolved.muted ? "active" : ""}`}
            onClick={toggleMute}
            onPointerDown={(e) => e.stopPropagation()}
            title={own.solo ? "独奏中（Shift+点击切换其他轨道）" : "静音（Shift+点击独奏）"}
            type="button"
          >
            {resolved.muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
          </button>
        ) : (
          <button
            aria-label={resolved.hidden ? "显示轨道" : "隐藏轨道"}
            className={`track-control-btn ${resolved.hidden ? "active" : ""}`}
            onClick={toggleHide}
            onPointerDown={(e) => e.stopPropagation()}
            title={own.solo ? "独奏中（Shift+点击切换其他轨道）" : "隐藏（Shift+点击独奏）"}
            type="button"
          >
            {resolved.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
          </button>
        )}
        <button
          aria-label={own.solo ? "取消独奏" : "独奏轨道"}
          className={`track-control-btn solo ${own.solo ? "active" : ""}`}
          onClick={toggleSolo}
          onPointerDown={(e) => e.stopPropagation()}
          title="独奏（只播放此轨道，其他同类型轨道静音/隐藏）"
          type="button"
        >
          <span className="solo-dot" />
        </button>
        <button
          aria-label={isLocked ? "解锁轨道" : "锁定轨道"}
          className={`track-control-btn ${isLocked ? "active" : ""}`}
          onClick={toggleLock}
          onPointerDown={(e) => e.stopPropagation()}
          title={isLocked ? "解锁" : "锁定（禁止编辑）"}
          type="button"
        >
          {isLocked ? <Lock size={11} /> : <LockOpen size={11} />}
        </button>
      </div>
    );
  }

  function renderCaptionClips() {
    return captions.map((caption) => {
      const value = captionTimingDraft?.id === caption.id ? captionTimingDraft : caption;
      const isEditing = editingCaptionId === caption.id;
      const isSelected = selectedCaptionId === caption.id;
      const captionLeft = value.startMs * pxPerMs;
      const captionWidth = Math.max(20, (value.endMs - value.startMs) * pxPerMs);
      return (
        <div
          className={`artifact-track-clip caption-clip ${isEditing ? "is-editing" : ""} ${isSelected ? "active" : ""}`}
          key={caption.id}
          data-caption-id={caption.id}
          onClick={() => {
            setSelectedCaptionId(caption.id);
            setSelection(caption.sceneId);
            setPlayheadMs(caption.startMs);
            onSeek(captionStartFrame(caption, fps));
          }}
          onContextMenu={(event) => openContextMenu(event, "caption", caption.id)}
          onDoubleClick={(event) => { event.preventDefault(); event.stopPropagation(); void startCaptionEdit(caption.id, caption.text); }}
          role="button"
          tabIndex={0}
          style={{ left: captionLeft, width: captionWidth, touchAction: "none", userSelect: isEditing ? "auto" : "none" }}
          title={`${caption.text} · ${formatTime(value.startMs / 1000)} – ${formatTime(value.endMs / 1000)}`}
        >
          <div className="timeline-trim-handle start" onPointerDown={(event) => startCaptionDrag(event, caption, "trim-start")} role="button" aria-label="裁切字幕起点" />
          <span className="caption-text">{caption.text}</span>
          <div className="timeline-trim-handle end" onPointerDown={(event) => startCaptionDrag(event, caption, "trim-end")} role="button" aria-label="裁切字幕终点" />
        </div>
      );
    });
  }

  return <section className="artifact-layer-timeline panel-surface is-compact" style={{ height: timelineHeight }}>
    <header>
      <div className="timeline-header-meta">
        {/* 剪映默认折叠模式：顶部 Header 是时间线的状态摘要（不是"画面轨道"标题）
         * 按 4 车道顺序显示 特效 N / 字幕 N / 画面 N / 音频 N + 总时长。
         * 彩色小圆点对应左侧大轨道 accent，一眼看出哪条 lane 有内容。
         */}
        <strong className="timeline-header-title">时间线</strong>
        <span className="timeline-header-stats compact">
          {categoryStats.map((stat, i) => (
            <span className={`stat ${stat.count > 0 ? "has" : "empty"}`} key={stat.id}>
              {i > 0 ? <span className="sep" /> : null}
              <em className="dot" style={{ background: stat.accent }} />
              {stat.label} {stat.count}
            </span>
          ))}
          <span className="sep" />· 总时长 {formatTime(durationSeconds)}
        </span>
      </div>
      <div className="timeline-toolbar">
        {editingTime ? (
          <input
            ref={timeInputRef}
            aria-label="输入时间码跳转"
            className="timeline-time-readout timeline-time-input"
            value={timeDraft}
            onChange={(event) => setTimeDraft(event.target.value)}
            onFocus={(event) => event.target.select()}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); commitTimeInput(); }
              else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setEditingTime(false); setTimeDraft(""); }
            }}
            onBlur={commitTimeInput}
            title="回车跳转 · Esc 取消（支持 30 / 1:30 / 120f / 1:05:12 / 00:01:05:10）"
            type="text"
          />
        ) : (
          <span
            className="timeline-time-readout"
            role="button"
            tabIndex={0}
            title="点击输入时间码跳转"
            onClick={() => { if (!canvas) return; setTimeDraft(formatTime(currentFrame / fps)); setEditingTime(true); }}
            onKeyDown={(event) => { if (event.key === "Enter") { setTimeDraft(formatTime(currentFrame / fps)); setEditingTime(true); } }}
          >{formatTime(currentFrame / fps)}</span>
        )}
        <button aria-label="在播放头处分割选中片段" className="timeline-split-button" disabled={!canSplitSelected} onClick={() => { if (selectedCaption) void splitCaption(selectedCaption, splitTimeMs); else if (selectedLayer) void onSplit(selectedLayer.id, currentFrame); }} title={canSplitSelected ? `${selectedCaption ? "分割字幕" : "分割片段"}（Ctrl+B）` : "把播放头放到选中片段内部"} type="button"><Scissors size={12} />分割</button>
        <button aria-label="删除选中片段" className="timeline-delete-button" disabled={(selectedCaption ? false : (!selectedLayer || selectedLayer.locked))} onClick={() => { if (selectedCaption) { void commitProject([{ type: "caption.delete", captionId: selectedCaption.id }], "删除字幕"); setSelectedCaptionId(null); } else if (selectedLayerIds.length) { selectedLayerIds.forEach((id) => { const candidate = visibleLayers.find((layer) => layer.id === id && !layer.deleted); if (candidate && !candidate.locked) void onDelete(id); }); } }} title={selectedCaption ? "删除该段字幕（Delete）" : selectedLayerIds.length > 1 ? `删除选中的 ${selectedLayerIds.length} 个片段（Delete）` : selectedLayer?.locked ? "锁定片段不能删除" : "删除片段（Delete）"} type="button"><Trash2 size={12} /></button>
        <button aria-label="波纹删除选中片段" className="timeline-ripple-delete-button" disabled={Boolean(selectedCaption) || !selectedLayer || selectedLayer.locked} onClick={() => { if (selectedLayer) void rippleDelete(selectedLayer.id); }} title={selectedCaption ? "字幕暂不支持波纹删除，请用普通删除" : selectedLayer?.locked ? "锁定片段不能波纹删除" : "波纹删除片段（Shift+Delete）"} type="button"><Trash2 size={12} /></button>
        {onToggleMarker ? <button aria-label="在播放头添加或移除标记" className={`timeline-marker-btn ${markers.some((m) => Math.abs(m.frame - currentFrame) <= 2) ? "active" : ""}`} onClick={() => onToggleMarker(currentFrame)} title="在当前帧添加/移除时间线标记（Shift+M）" type="button"><Bookmark size={12} />{markers.length ? <span>{markers.length}</span> : null}</button> : null}
        <button aria-label="缩小时间轴" className="timeline-zoom-btn" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value / 1.35))} type="button"><Minus size={12} /></button>
        <input aria-label="时间轴缩放" className="timeline-zoom-slider" max={MAX_ZOOM} min={MIN_ZOOM} step={0.01} type="range" value={zoom} onChange={(event) => setZoom(Number(event.target.value))} />
        <button aria-label="放大时间轴" className="timeline-zoom-btn" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value * 1.35))} type="button"><Plus size={12} /></button>
        <button aria-label="适配整个时间轴" className="timeline-zoom-btn" onClick={() => { setZoom(MIN_ZOOM); scrollRef.current?.scrollTo({ left: 0 }); }} type="button"><ZoomIn size={12} /></button>
        <button aria-label="切换轨道高度" className={`track-height-toggle ${trackHeightMode}`} onClick={() => setTrackHeightMode((m) => m === "compact" ? "standard" : m === "standard" ? "comfortable" : "compact")} title={`轨道高度：${trackHeightMode === "compact" ? "紧凑" : trackHeightMode === "standard" ? "标准" : "宽松"}（点击切换）`} type="button"><span className="track-height-icon" data-mode={trackHeightMode} /></button>
        <button aria-label="切换吸附" className={`timeline-snap-toggle ${snapEnabled ? "active" : ""}`} onClick={() => toggleSnap()} title={`吸附${snapEnabled ? "已开启" : "已关闭"}（S 键切换）`} type="button"><span className="snap-icon" aria-hidden="true" /></button>
        {playbackSpeed !== 1 ? <span className="timeline-speed-indicator" title="当前倍速（L 切换 / K 暂停）">{playbackSpeed}x</span> : null}
        <button aria-label={isHandToolActive ? "退出平移工具" : "切换平移工具"} className={`timeline-hand-toggle ${isHandToolActive ? "active" : ""}`} onClick={() => setHandToolActive(!isHandToolActive)} title="平移工具（H 键切换 · 中键拖拽）" type="button"><span className="hand-icon" aria-hidden="true" /></button>
      </div></header>
    {editingCaption ? <div className="timeline-caption-editor" role="group" aria-label="字幕编辑器">
      <div className="timeline-caption-editor-heading"><span><strong>编辑字幕</strong><small>{formatTime(editingCaption.startMs / 1_000)} – {formatTime(editingCaption.endMs / 1_000)}</small></span><em>输入内容会实时显示在预览画面</em></div>
      <textarea
        aria-label={`编辑字幕：${editingCaption.text}`}
        disabled={captionSaving}
        onChange={(event) => setCaptionDraft(event.target.value)}
        onKeyDown={onCaptionEditorKeyDown}
        ref={captionEditorRef}
        rows={2}
        value={captionDraft}
      />
      <div className="timeline-caption-editor-actions"><span>{captionSaveError || "Enter 完成 · Shift+Enter 换行 · 点击空白处自动保存 · Esc 取消"}</span><button disabled={captionSaving} onClick={cancelCaptionEdit} type="button">取消</button><button className="primary" disabled={captionSaving} onClick={() => void saveCaptionEdit()} type="button">{captionSaving ? "保存中…" : "完成"}</button></div>
    </div> : null}
    <div className="artifact-layer-timeline-body" style={{ gridTemplateColumns: `${trackHeaderWidth}px 4px minmax(0,1fr)` }}>
      {/* 折叠模式 · 唯一面板：4 条大轨道头（剪映默认），每条带组级眼睛/锁/音量控件 */}
      <div className="artifact-track-labels artifact-track-labels-compact" ref={labelsRef} style={{ "--track-height": `${trackHeight + 16}px` } as React.CSSProperties}>
        <div className="timeline-ruler-spacer" />
        {trackRows.map((track) => {
          const hidden = isTrackHidden(track);
          const locked = isTrackLocked(track);
          const muted = isTrackMuted(track);
          const hasLayers = track.count > 0;
          const isSelected = selectedTrackId === track.id;
          return (
            <div
              key={track.id}
              className={`compact-track-header ${hasLayers ? "has-content" : "empty"} ${isSelected ? "is-selected" : ""}`}
              style={{ borderLeft: `3px solid ${track.accent}` }}
            >
              <span className="compact-track-label">{track.label}</span>
              <span className="compact-track-count">{track.count}</span>
              <div className="compact-track-group-controls" role="group" aria-label={`${track.label}轨道控件`}>
                {(track.kindHint === "visual" && track.category !== "caption") ? (
                  <button
                    aria-label={hidden ? `显示${track.label}` : `隐藏${track.label}`}
                    className={`track-control-btn group-btn ${hidden ? "active" : ""}`}
                    onClick={(e) => toggleTrackHidden(track, e)}
                    onPointerDown={(e) => e.stopPropagation()}
                    title={hidden ? `该轨道部分或全部隐藏 · 点击全部显示` : `点击隐藏整轨`}
                    type="button"
                  >{hidden ? <EyeOff size={11} /> : <Eye size={11} />}</button>
                ) : null}
                {track.category === "audio" ? (
                  <button
                    aria-label={muted ? "取消静音音频轨" : "静音音频轨"}
                    className={`track-control-btn group-btn ${muted ? "active" : ""}`}
                    onClick={(e) => toggleTrackMute(track, e)}
                    onPointerDown={(e) => e.stopPropagation()}
                    title={muted ? "该轨部分或全部静音 · 点击全部取消静音" : "点击静音整轨"}
                    type="button"
                  >{muted ? <VolumeX size={11} /> : <Volume2 size={11} />}</button>
                ) : null}
                {(track.category === "media" || track.category === "effect") ? (
                  <button
                    aria-label={locked ? `解锁${track.label}` : `锁定${track.label}`}
                    className={`track-control-btn group-btn ${locked ? "active" : ""}`}
                    onClick={(e) => toggleTrackLocked(track, e)}
                    onPointerDown={(e) => e.stopPropagation()}
                    title={locked ? `该轨部分或全部锁定 · 点击全部解锁` : `点击锁定整轨`}
                    type="button"
                  >{locked ? <Lock size={11} /> : <LockOpen size={11} />}</button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      <div className="timeline-header-resizer"
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const startX = event.clientX;
          const startWidth = trackHeaderWidth;
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
          const onMove = (e: PointerEvent) => { setTrackHeaderWidth(startWidth + (e.clientX - startX)); };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        }}
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整轨道头宽度"
        tabIndex={-1}
      />
      <div className="artifact-track-scroll" ref={scrollRef} onPointerDown={handleMiddleButtonDown}>
        <div
          className={`artifact-track-content artifact-track-content-compact ${isHandToolActive ? "is-hand-tool" : ""}`}
          style={{ width }}
          ref={contentRef}
          onPointerDown={(event) => {
            // 手形工具模式下左键走平移，否则走框选
            if (isHandToolActive && event.button === 0) {
              handleHandToolPointerDown(event);
            } else {
              startMarquee(event);
            }
          }}
        >
          {/* 刻度 ruler：去除 <i> 元素，避免 font-icon 库污染字符集导致乱码
           * 刻度竖线改用 div.tick-line（纯 CSS，不依赖任何字体）
           * 时间码文字 <small> 显式指定安全字体链（Inter / PingFang SC / Microsoft YaHei）
           */}
          <div
            className="timeline-ruler"
            ref={rulerRef}
            onPointerDown={startScrub}
            onPointerMove={(event) => {
              if (scrubbing || !canvas || !onHoverPreview) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const ratio = (event.clientX - rect.left) / rect.width;
              onHoverPreview(timelineSeekFrame(ratio, canvas.durationFrames));
            }}
            onPointerLeave={() => { if (onHoverPreview) onHoverPreview(null); }}
          >
            {frameTicksCss}
            {ticks.map((time) => {
              const left = time * fps * pxPerFrame;
              return (
                <div key={time} className="timeline-tick" style={{ left }}>
                  <div className="timeline-tick-line" aria-hidden="true" />
                  <small className="timeline-tick-text" style={{ fontFamily: "Inter, \"PingFang SC\", \"Microsoft YaHei\", system-ui, sans-serif", fontSize: 10, color: "#94a3b8", letterSpacing: 0 }}>
                    {formatTime(time, showFrameTicks, fps)}
                  </small>
                </div>
              );
            })}
            {markers.map((marker) => {
              const left = marker.frame * pxPerFrame;
              const paint = MARKER_PAINT[marker.color] ?? MARKER_PAINT.yellow;
              return (
                <button
                  key={marker.id}
                  type="button"
                  className="timeline-marker-pin"
                  style={{ left, "--marker-color": paint } as React.CSSProperties}
                  title={`${marker.name || "审片标记"} · ${formatTime(marker.frame / fps)}（点击跳转 · 右键删除）`}
                  onPointerDown={(e) => { e.stopPropagation(); onSeek(marker.frame); }}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onRemoveMarker?.(marker.id); }}
                >
                  <span className="timeline-marker-head" />
                </button>
              );
            })}
          </div>
          <div className="timeline-playhead" style={{ left: currentFrame * pxPerFrame }}>
            <span className="timeline-playhead-grip" onPointerDown={startScrub} role="button" aria-label="拖动播放头" />
            <div className="timeline-playhead-line" onPointerDown={startScrub} />
          </div>
          {snapLine ? (
            <div className="timeline-snap-line" style={{ left: snapLine.frame * pxPerFrame }} aria-hidden="true">
              <span className="timeline-snap-tooltip">{snapLine.label}</span>
            </div>
          ) : null}
          {dragTooltip ? (
            <div className="timeline-drag-tooltip" style={{ left: dragTooltip.x + 14, top: dragTooltip.y - 22 }} aria-hidden="true">{dragTooltip.text}</div>
          ) : null}
          {/* 动态车道：片段不再堆叠在固定大轨中；发生时间重叠时才新增一行。 */}
          {trackRows.map((track) => {
            const laneClass = track.category === "effect"
              ? "effect-lane"
              : track.category === "caption"
              ? "caption-lane"
              : "audio-lane";
            const accent = track.accent;
            return (
              <div
                key={track.id}
                className={`artifact-track-row artifact-track-row-compact ${laneClass}`}
                style={{
                  height: trackHeight + 16,
                  position: "relative",
                  borderTop: `1px solid ${accent}33`,
                  background: `linear-gradient(90deg, rgba(255,255,255,.03) 1px, transparent 1px), linear-gradient(180deg, ${accent}14, ${accent}05)`,
                  backgroundSize: `${gridSpacing}px 100%, 100% 100%`,
                  boxShadow: undefined,
                }}
              >
                {track.category === "caption" ? (
                  <>
                    {renderCaptionClips()}
                    {track.layers.map((layer) => <Fragment key={layer.id}>{renderClip(layer)}</Fragment>)}
                  </>
                ) : (
                  track.layers.map((layer) => <Fragment key={layer.id}>{renderClip(layer)}</Fragment>)
                )}
              </div>
            );
          })}
          {marquee ? (() => {
            const cr = contentRef.current?.getBoundingClientRect();
            if (!cr) return null;
            const left = Math.min(marquee.x0, marquee.x1) - cr.left;
            const top = Math.min(marquee.y0, marquee.y1) - cr.top;
            const width = Math.abs(marquee.x1 - marquee.x0);
            const height = Math.abs(marquee.y1 - marquee.y0);
            return <div className="timeline-marquee" style={{ left, top, width, height }} aria-hidden="true" />;
          })() : null}
        </div>
      </div>
    </div>
    {/* M2 spec 4.2.4：时间线整体高度拖拽 handle（180-500px）+ localStorage 持久化 */}
    <div
      className="timeline-height-resizer"
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const startY = event.clientY;
        const startHeight = timelineHeight;
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
        const onMove = (e: PointerEvent) => {
          setTimelineHeight(startHeight - (e.clientY - startY));
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      }}
      role="separator"
      aria-orientation="horizontal"
      aria-label="拖拽调整时间线高度"
      tabIndex={-1}
    />
    <footer className="timeline-help">空格 播放 · L 倍速 · K 暂停 · ←/→ 逐帧 · Ctrl+B 分割 · Shift+E 停用 · Shift+M 标点 · Ctrl+Shift+C/V 复制粘贴属性 · Delete 删除 · Shift+Delete 波纹删除 · S 吸附</footer>
    {ctxMenu ? (() => {
      const isCaption = ctxMenu.kind === "caption";
      const layerItem = isCaption ? undefined : visibleLayers.find((l) => l.id === ctxMenu.id);
      const capItem = isCaption ? captions.find((c) => c.id === ctxMenu.id) : undefined;
      const canSplit = isCaption ? (capItem ? canSplitCaptionAtMs(capItem, splitTimeMs) : false) : (layerItem ? canSplitLayerAtFrame(layerItem, currentFrame) : false);
      // H8: 右键菜单在视口边缘时自动翻转，避免被窗口截断
      const menuLeft = ctxMenu.x + 170 > window.innerWidth ? Math.max(8, ctxMenu.x - 170) : ctxMenu.x;
      const menuTop = ctxMenu.y + 240 > window.innerHeight ? Math.max(8, ctxMenu.y - 240) : ctxMenu.y;
      return (
        <div className="timeline-context-menu" role="menu" style={{ left: menuLeft, top: menuTop }}>
          <button type="button" disabled={!canSplit} onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); if (isCaption && capItem) void splitCaption(capItem, splitTimeMs); else if (layerItem) void onSplit(layerItem.id, currentFrame); }}>{isCaption ? "分割字幕" : "分割片段"}</button>
          <button type="button" disabled={isCaption ? false : (layerItem?.locked ?? true)} onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); if (isCaption && capItem) { void commitProject([{ type: "caption.delete", captionId: capItem.id }], "删除字幕"); setSelectedCaptionId(null); } else if (layerItem) void onDelete(layerItem.id); }}>{isCaption ? "删除字幕" : "删除片段"}</button>
          {!isCaption && layerItem ? <button type="button" disabled={layerItem.locked} onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); onToggleDisable?.(layerItem.id); }}>{layerItem.visible ? "停用片段 (Shift+E)" : "启用片段 (Shift+E)"}</button> : null}
          {!isCaption && layerItem ? <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); void onCommit(layerItem.id, { locked: !layerItem.locked }); }}>{layerItem.locked ? "解锁片段" : "锁定片段"}</button> : null}
          {!isCaption && layerItem && onCopyAttributes ? <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); onCopyAttributes(layerItem.id); }}>复制属性 (Ctrl+Shift+C)</button> : null}
          {!isCaption && layerItem && onOpenPasteAttributes ? <button type="button" disabled={!canPasteAttributes} onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); onOpenPasteAttributes(); }}>选择性粘贴属性 (Ctrl+Shift+V)</button> : null}
          {isCaption && capItem ? <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); void startCaptionEdit(capItem.id, capItem.text); }}>编辑字幕</button> : null}
          {onToggleMarker ? <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); onToggleMarker(currentFrame); }}>在此处添加/移除标记 (Shift+M)</button> : null}
          <div className="timeline-context-divider" />
          <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); onSelectLayers(visibleLayers.filter((l) => !l.locked).map((l) => l.id)); }}>全选片段</button>
          <button type="button" disabled={!selectedLayerIds.length && !selectedCaptionId} onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); onSelectLayers([]); setSelectedCaptionId(null); }}>取消全选</button>
          <button type="button" onPointerDown={(event) => { event.stopPropagation(); setCtxMenu(null); toggleSnap(); }}>{snapEnabled ? "关闭吸附" : "开启吸附"}</button>
        </div>
      );
    })() : null}
  </section>;
}
