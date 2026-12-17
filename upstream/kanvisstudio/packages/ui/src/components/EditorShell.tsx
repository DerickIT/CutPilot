// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

import {
  Captions,
  Check,
  ChevronLeft,
  CircleAlert,
  Code2,
  FileVideo,
  Folder,
  History,
  Image,
  Layers,
  Library,
  LoaderCircle,
  type LucideIcon,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Upload,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { FLAGSHIP_50_LENSES, FLAGSHIP_50_MOTION_GROUPS, MARKER_COLORS, MOTION_CATALOG, MOTION_SCENE_PACK_VERSION, renderMotionComponentSvg, type EditableLayerPatch, type EditableParameter, type EditableParameterValue, type ProjectOperation, type TimelineMarker, type VisualArtifact } from "@visualhyper/core";

import {
  addArtifactLayer,
  applyArtifactBatch,
  type ArtifactBatchOperationClient,
  deleteArtifactLayer,
  deleteMarker,
  getAIConfig,
  getArtifact,
  isMcpSession,
  inspectRemotionProject,
  importRemotionAsMedia,
  importRemotionNative,
  exportRemotionRoundtrip,
  generateAduProject,
  importAduProject,
  listMarkers,
  probeAduSkill,
  planSemanticCaptions,
  renderRemotionNativePreview,
  registerMotionPackageVersion,
  redoArtifactEdit,
  saveMarker,
  sendAIChat,
  setArtifactQualityIssueIgnored,
  splitArtifactLayer,
  startPreview,
  undoArtifactEdit,
  uploadAsset,
  updateArtifactParameter,
  updateArtifactLayer,
  type PublicAIRelayConfig,
  type ResolvedArtifactClient,
  type RemotionInspectionClient,
} from "../api";
import { parseSrt } from "../srt-import";
import { lintComposition, qualityIssueKey } from "../composition-lint";
import { resolveTrackControls, useEditorStore } from "../store";
import { motionPackageToLayers, parseMotionPackage } from "../motion-import";
import { ArtifactCanvas, type LayerPreviewDraft } from "./ArtifactCanvas";
import { AIConfigModal } from "./AIConfigModal";
import { ArtifactInspector } from "./ArtifactInspector";
import { ArtifactTimeline, canSplitLayerAtFrame } from "./ArtifactTimeline";
import { editorShortcutAction, SHORTCUT_HELP_GROUPS, SHORTCUT_LABELS } from "./keyboard-shortcuts";
import { parseAIIntent } from "./ai-commands";
import { ChatPanel } from "./ChatPanel";
import { AICodeStreamPanel, AIShowcaseModal, LiveAIEditFX } from "./AIShowcaseOverlay";
import { OperationToast } from "./OperationToast";
import { buildPastePatchForLayer, extractCopiedLayerAttrs, PasteAttrsDialog, type AttrGroupId, type CopiedLayerAttrs } from "./PasteAttrsDialog";

const MIN_DURATION_FRAMES = 3;

function formatTimeFromFrame(frame: number, fps: number): string {
  const seconds = frame / fps;
  const minutes = Math.floor(seconds / 60);
  const secs = (seconds % 60).toFixed(1);
  return `${minutes}:${secs.padStart(4, "0")}`;
}

const modeLabels = { animation: "纯动画视频", avatar: "动画 + 数字人", footage: "动画 + 真人素材" } as const;
const statusLabels = { "building": "正在制作", "preview-ready": "可以预览", "rendering": "正在渲染", "rendered": "已完成", "failed": "制作失败" } as const;

export function artifactStatusText(artifact: Pick<VisualArtifact, "outputs" | "status">): string {
  if (artifact.status === "preview-ready" && artifact.outputs.some((output) => output.kind === "video")) return "有修改待导出";
  return statusLabels[artifact.status];
}

// ── Resource Panel Tabs ──────────────────────────────────────────────

type ResourceTabDef = { id: "media" | "effects" | "templates" | "layers" | "code" | "ai"; label: string; icon: LucideIcon };
const RESOURCE_TABS: ResourceTabDef[] = [
  { id: "media", label: "素材", icon: Library },
  { id: "effects", label: "特效", icon: Sparkles },
  { id: "layers", label: "图层", icon: Layers },
  { id: "code", label: "代码流", icon: Code2 },
  { id: "templates", label: "模板", icon: Wand2 },
  { id: "ai", label: "AI", icon: Send },
];

/**
 * A task-oriented entrypoint for the native catalog.  The grouping follows
 * the editing jobs people expect from an overlay editor (persistent context,
 * proof, data, comparison, annotation, etc.), rather than exposing only the
 * renderer's technical categories.  Each entry remains a Kanvis component,
 * with its own editable props and timeline instance.
 */
const OVERLAY_EDITING_COLLECTIONS = [
  { label: "常驻信息", description: "全片章节与字幕锚点", componentIds: ["ChapterMarker", "CaptionHighlight"] },
  { label: "证据实证", description: "素材、出处与可信背书", componentIds: ["EvidenceCard", "SourceCitation"] },
  { label: "数据指标", description: "进度、计数、排行与趋势", componentIds: ["ProgressRing", "FlipCounter", "Leaderboard", "LineTrend"] },
  { label: "对比取舍", description: "方案、前后与观点对照", componentIds: ["CompareSplit", "BeforeAfter"] },
  { label: "金句观点", description: "观点强调和高能关键词", componentIds: ["QuoteLockup", "KeywordBurst"] },
  { label: "步骤流程", description: "步骤、清单和执行路径", componentIds: ["StepFlow", "Checklist"] },
  { label: "教程标注", description: "概念解释与画面指示", componentIds: ["DefinitionCard", "FocusReticle"] },
  { label: "文字进场", description: "标题与遮罩揭示", componentIds: ["TitleReveal", "MaskReveal"] },
  { label: "人物锚定", description: "人物、术语和身份信息", componentIds: ["LowerThird"] },
  { label: "画面扩展", description: "画中画、设备框与画廊", componentIds: ["VideoInset", "DeviceMockup", "GalleryStrip"] },
] as const;

export function EditorShell() {
  const setMode = useEditorStore((state) => state.setMode);
  const project = useEditorStore((state) => state.project);
  const commitProject = useEditorStore((state) => state.commit);
  const resourceTab = useEditorStore((state) => state.resourceTab);
  const setResourceTab = useEditorStore((state) => state.setResourceTab);
  const inspectorMode = useEditorStore((state) => state.inspectorMode);
  const setInspectorMode = useEditorStore((state) => state.setInspectorMode);
  const leftPanelVisible = useEditorStore((state) => state.leftPanelVisible);
  const rightPanelVisible = useEditorStore((state) => state.rightPanelVisible);
  const toggleLeftPanel = useEditorStore((state) => state.toggleLeftPanel);
  const toggleRightPanel = useEditorStore((state) => state.toggleRightPanel);
  const toggleAIPanel = useEditorStore((state) => state.toggleAIPanel);

  const [resolved, setResolved] = useState<ResolvedArtifactClient | null>(null);
  const resolvedRef = useRef<ResolvedArtifactClient | null>(null);
  const commitQueue = useRef<Promise<void>>(Promise.resolve());
  // B12 修复:追踪尚未落盘的"待合并 commit"，避免用户在 commit 飞行途中点撤销被禁用，
  // 也避免 commit 真正落盘前 canUndo 短暂为 false 引发按钮闪烁
  const [pendingCommits, setPendingCommits] = useState(0);
  const previewAttempted = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewing, setPreviewing] = useState(false);
  // M1 多选迁移（spec 4.3.2 / 4.5）：用 selectedLayerIds 数组作为唯一真实源，
  // 派生 selectedLayerId（数组最后一个 = 最近选中 = 剪映语义的主选）供所有
  // 现有单选消费者（Canvas / LayersPanel / Inspector / AI 指令处理器）复用，避免大面积改签名。
  const [selectedLayerIds, setSelectedLayerIds] = useState<string[]>([]);
  // noUncheckedIndexedAccess 下 selectedLayerIds[i] 为 string | undefined，用 ?? "" 收敛为 string，
  // 保持原 selectedLayerId: string 契约（LayersPanel / ArtifactCanvas 的 selectedLayerId 必填 string）。
  const selectedLayerId = selectedLayerIds[selectedLayerIds.length - 1] ?? "";
  const [currentFrame, setCurrentFrame] = useState(0);
  const currentFrameRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [previewDraft, setPreviewDraft] = useState<LayerPreviewDraft | null>(null);
  const [muted, setMuted] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [markers, setMarkers] = useState<TimelineMarker[]>([]);
  const [copiedAttrs, setCopiedAttrs] = useState<CopiedLayerAttrs | null>(null);
  const [pasteAttrsOpen, setPasteAttrsOpen] = useState(false);
  const [aiConfigOpen, setAiConfigOpen] = useState(false);
  const [aiRelayConfig, setAiRelayConfig] = useState<PublicAIRelayConfig | null>(null);
  const [showcaseOpen, setShowcaseOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get("showcase") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    void getAIConfig().then(setAiRelayConfig).catch(() => undefined);
    const onOpenConfig = () => {
      void getAIConfig().then(setAiRelayConfig).catch(() => undefined);
      setAiConfigOpen(true);
    };
    window.addEventListener("kanvis:open-ai-config", onOpenConfig);
    return () => window.removeEventListener("kanvis:open-ai-config", onOpenConfig);
  }, []);
  const [liveAiFx, setLiveAiFx] = useState(true);
  const [replayingBuild, setReplayingBuild] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2 | 4>(2);
  const [replayRevealSet, setReplayRevealSet] = useState<Set<string> | null>(null);
  const [freshLayerId, setFreshLayerId] = useState<string | null>(null);
  const replaySpeedRef = useRef<1 | 2 | 4>(2);
  replaySpeedRef.current = replaySpeed;
  const replayRafRef = useRef<number | null>(null);

  const stopReplayBuild = (announce = false) => {
    if (replayRafRef.current !== null) cancelAnimationFrame(replayRafRef.current);
    replayRafRef.current = null;
    setReplayingBuild(false);
    setReplayRevealSet(null);
    setFreshLayerId(null);
    setPlaying(false);
    if (announce) {
      pushToast("已切换至人工精修模式：所有轨道支持自由拖拽、撤销、调位置与改字体", "success");
    }
  };

  useEffect(() => () => {
    if (replayRafRef.current !== null) cancelAnimationFrame(replayRafRef.current);
  }, []);
  useEffect(() => {
    const onOpenShowcase = () => setShowcaseOpen(true);
    window.addEventListener("kanvis:open-showcase", onOpenShowcase);
    return () => window.removeEventListener("kanvis:open-showcase", onOpenShowcase);
  }, []);
  const [aiInput, setAiInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const aiMessages = useEditorStore((state) => state.aiMessages);
  const addAIMessage = useEditorStore((state) => state.addAIMessage);
  const clearAIMessages = useEditorStore((state) => state.clearAIMessages);
  const aiPanelOpen = useEditorStore((state) => state.aiPanelOpen);
  const pushToast = useEditorStore((state) => state.pushToast);
  useEffect(() => {
    if (!project?.projectId) return;
    const is50fx =
      project.projectId === "project-kanvis-50fx-showcase-20261202" ||
      Boolean(project.metadata?.title && String(project.metadata.title).includes("50个口播"));
    if (!is50fx) return;
    const key = "kanvis.demo50fx.welcomed";
    try {
      if (window.localStorage.getItem(key) === "1") return;
      window.localStorage.setItem(key, "1");
    } catch {
      // ignore storage failures
    }
    setResourceTab("templates");
    pushToast("已加载 50 特效介绍工程：按空格播放，或点监视器上的「全屏演示导出」看代码建轨实时预览", "success");
  }, [project?.projectId, project?.metadata?.title, pushToast, setResourceTab]);
  const previewDraftSequence = useRef(0);
  currentFrameRef.current = currentFrame;
  // M4 任务 4：hover 预览帧桥接。时间线标尺 hover 时派发 onHoverPreview(frame)，
  // ArtifactCanvas 临时 SEEK 到该帧；离开标尺派发 onHoverPreview(null) 恢复。
  // rAF 节流：pointermove 高频触发，合并到每帧一次 setState，避免 iframe postMessage 风暴。
  // hover 期间强制暂停（剪映语义：hover 预览不与播放叠加），离开后不自动恢复播放。
  const [hoverPreviewFrame, setHoverPreviewFrame] = useState<number | null>(null);
  const hoverPreviewRafRef = useRef<number | null>(null);
  const pendingHoverFrameRef = useRef<number | null | undefined>(undefined);
  const onHoverPreview = (frame: number | null) => {
    pendingHoverFrameRef.current = frame;
    if (hoverPreviewRafRef.current !== null) return;
    hoverPreviewRafRef.current = requestAnimationFrame(() => {
      hoverPreviewRafRef.current = null;
      const next = pendingHoverFrameRef.current;
      if (next === undefined) return;
      pendingHoverFrameRef.current = undefined;
      setHoverPreviewFrame(next);
      if (next !== null) setPlaying(false);
    });
  };
  useEffect(() => {
    return () => { if (hoverPreviewRafRef.current !== null) cancelAnimationFrame(hoverPreviewRafRef.current); };
  }, []);

  async function refreshMarkers() {
    try {
      setMarkers(await listMarkers());
    } catch {
      // keep current markers on transient error
    }
  }

  async function toggleMarkerAtFrame(frameInput?: number) {
    const frame = Math.max(0, Math.round(frameInput ?? currentFrameRef.current));
    const existing = markers.find((m) => Math.abs(m.frame - frame) <= 2);
    try {
      if (existing) {
        const next = await deleteMarker(existing.id);
        setMarkers(next);
        pushToast(`已移除标记（${formatTimeFromFrame(existing.frame, resolvedRef.current?.artifact.canvas?.fps ?? 30)}）`, "info");
      } else {
        const color = MARKER_COLORS[markers.length % MARKER_COLORS.length]!;
        const fps = resolvedRef.current?.artifact.canvas?.fps ?? 30;
        const next = await saveMarker({
          id: `mk-${Date.now().toString(36)}`,
          frame,
          color,
          name: `审片点 ${markers.length + 1}`,
          ...(selectedLayerId ? { layerId: selectedLayerId } : {}),
        });
        setMarkers(next);
        pushToast(`已添加时间线标记（${formatTimeFromFrame(frame, fps)}）`, "success");
      }
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : "标记保存失败", "error");
    }
  }

  async function removeMarkerById(id: string) {
    try {
      setMarkers(await deleteMarker(id));
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : "删除标记失败", "error");
    }
  }

  function handleCopyAttributes(targetLayerId?: string) {
    const id = targetLayerId || selectedLayerId;
    const target = resolvedRef.current?.artifact.editableLayers.find((l) => l.id === id && !l.deleted);
    if (!target) return;
    setCopiedAttrs(extractCopiedLayerAttrs(target));
    pushToast(`已复制「${target.name ?? target.id}」的图层属性，按 Ctrl+Shift+V 选择性粘贴`, "success");
  }

  async function handlePasteAttributes(groups: ReadonlySet<AttrGroupId>) {
    if (!copiedAttrs || !resolvedRef.current) return;
    const targets = selectedLayerIds
      .map((id) => resolvedRef.current!.artifact.editableLayers.find((l) => l.id === id && !l.deleted))
      .filter((l): l is NonNullable<typeof l> => Boolean(l))
      .filter((l) => !l.locked);
    if (!targets.length) {
      pushToast("请先选中至少一个未锁定的目标图层", "error");
      setPasteAttrsOpen(false);
      return;
    }
    const operations: ArtifactBatchOperationClient[] = [];
    for (const target of targets) {
      const patch = buildPastePatchForLayer(target, copiedAttrs, groups);
      if (Object.keys(patch).length > 0) {
        operations.push({ type: "update_layer", layerId: target.id, patch });
      }
    }
    setPasteAttrsOpen(false);
    if (!operations.length) {
      pushToast("所选属性在目标图层上不可编辑", "info");
      return;
    }
    try {
      await commitQueue.current;
      const current = resolvedRef.current;
      if (!current) return;
      const next = await applyArtifactBatch(current.artifact.editRevision, operations, `选择性粘贴属性 (${operations.length} 个图层)`);
      resolvedRef.current = next;
      setResolved(next);
      setError("");
      pushToast(`已将属性粘贴到 ${operations.length} 个图层（可单步撤销）`, "success");
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : "粘贴属性失败", "error");
    }
  }

  async function toggleDisableSelected(explicitId?: string) {
    const current = resolvedRef.current;
    if (!current) return;
    const ids = explicitId ? [explicitId] : selectedLayerIds;
    const targets = ids
      .map((id) => current.artifact.editableLayers.find((l) => l.id === id && !l.deleted))
      .filter((l): l is NonNullable<typeof l> => Boolean(l))
      .filter((l) => !l.locked && l.allowedEdits.includes("visible"));
    if (!targets.length) return;
    const nextVisible = !targets[0]!.visible;
    const operations: ArtifactBatchOperationClient[] = targets.map((layer) => ({
      type: "update_layer",
      layerId: layer.id,
      patch: { visible: nextVisible },
    }));
    try {
      await commitQueue.current;
      const latest = resolvedRef.current;
      if (!latest) return;
      const next = await applyArtifactBatch(latest.artifact.editRevision, operations, nextVisible ? "启用片段" : "停用片段");
      resolvedRef.current = next;
      setResolved(next);
      setError("");
      pushToast(nextVisible ? `已启用 ${operations.length} 个片段` : `已非破坏性停用 ${operations.length} 个片段`, "info");
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : "切换片段状态失败", "error");
    }
  }

  async function refresh() {
    try {
      const next = await getArtifact();
      resolvedRef.current = next;
      setResolved(next);
      setSelectedLayerIds((current) => {
        const prev = current[0] ?? "";
        const keep = next?.artifact.editableLayers.some((layer) => layer.id === prev && !layer.deleted);
        const id = keep ? prev : next?.artifact.editableLayers.find((layer) => !layer.deleted)?.id ?? "";
        return current.length === 1 && current[0] === id ? current : [id];
      });
      setError("");
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : "视频项目加载失败"); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    void refresh();
    void refreshMarkers();
    let eventSource: EventSource | null = null;
    let fallbackTimer: number | null = null;
    let reconnectTimer: number | null = null;
    // B14 修复:SSE 错误重连改为指数退避（2s/4s/8s/16s/30s/30s…），避免服务不可用时持续打满日志与带宽
    let consecutiveFailures = 0;
    const backoffMs = () => {
      const base = Math.min(30_000, 2_000 * 2 ** consecutiveFailures);
      // 抖动 ±20%，避免多客户端在同一时刻重连风暴
      return Math.round(base * (0.8 + Math.random() * 0.4));
    };
    const scheduleReconnect = () => {
      if (reconnectTimer !== null) return;
      const delay = backoffMs();
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!eventSource) startSse();
      }, delay);
    };
    const startSse = () => {
      try {
        eventSource = new EventSource("/api/events");
        const onOpen = () => {
          // 重连成功，重置失败计数
          consecutiveFailures = 0;
        };
        eventSource.addEventListener("open", onOpen);
        eventSource.addEventListener("artifact", () => {
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.closest(".artifact-parameter-panel,.artifact-layer-inline-editor,.timeline-caption-editor,.ai-chat-input")) return;
          void refresh();
        });
        eventSource.addEventListener("artifact-error", () => { void refresh(); });
        eventSource.addEventListener("markers", () => { void refreshMarkers(); });
        eventSource.onerror = () => {
          eventSource?.close();
          eventSource = null;
          consecutiveFailures += 1;
          if (fallbackTimer === null) {
            // 兜底轮询：只有当 SSE 长时间（>5 次重连）失败才启动，避免和服务端争抢
            fallbackTimer = window.setInterval(() => {
              const active = document.activeElement;
              if (active instanceof HTMLElement && active.closest(".artifact-parameter-panel,.artifact-layer-inline-editor,.timeline-caption-editor,.ai-chat-input")) return;
              void refresh();
            }, 30_000);
          }
          scheduleReconnect();
        };
      } catch {
        consecutiveFailures += 1;
        fallbackTimer = window.setInterval(() => {
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.closest(".artifact-parameter-panel,.artifact-layer-inline-editor,.timeline-caption-editor,.ai-chat-input")) return;
          void refresh();
        }, 5_000);
        scheduleReconnect();
      }
    };
    startSse();
    return () => {
      eventSource?.close();
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    };
  }, []);

  // ── Unified History (merged project + artifact undo/redo) ──────────
  async function history(direction: "undo" | "redo") {
    // Try artifact-level history first (layer edits, parameter changes)
    try {
      const next = direction === "undo" ? await undoArtifactEdit() : await redoArtifactEdit();
      resolvedRef.current = next;
      setResolved(next);
      setSelectedLayerIds((current) => {
        const prev = current[0] ?? "";
        const keep = next.artifact.editableLayers.some((layer) => layer.id === prev && !layer.deleted);
        const id = keep
          ? prev
          : next.artifact.editableLayers.find((layer) => !layer.deleted && currentFrameRef.current >= layer.startFrame && currentFrameRef.current < layer.startFrame + layer.durationFrames)?.id
            ?? next.artifact.editableLayers.find((layer) => !layer.deleted)?.id
            ?? "";
        return [id];
      });
      setError("");
      if (next.engineHtmlPatched) reloadPreviewIframe();
      window.dispatchEvent(new Event("kanvis:artifact-changed"));
      return;
    }
    catch (cause) {
      // If artifact history fails, fall back to project-level history
      if (direction === "undo") await useEditorStore.getState().undo();
      else await useEditorStore.getState().redo();
      if (cause instanceof Error && !cause.message.includes("no")) setError(cause.message);
    }
  }

  useEffect(() => {
    const onHistory = (event: Event) => {
      const direction = (event as CustomEvent<"undo" | "redo">).detail;
      if (direction === "undo" || direction === "redo") void history(direction);
    };
    window.addEventListener("kanvis:artifact-history", onHistory);
    return () => window.removeEventListener("kanvis:artifact-history", onHistory);
  }, []);

  useEffect(() => {
    if (!resolved) return;
    window.dispatchEvent(new CustomEvent("kanvis:artifact-changed", { detail: resolved }));
  }, [resolved]);

  // ── Keyboard Shortcuts (JianYing style) ────────────────────────────
  useEffect(() => {
    const isTextEntryFocused = (el: Element | null): boolean => {
      if (!el) return false;
      if (el.matches("textarea,[contenteditable='true']")) return true;
      if (el.tagName === "INPUT") {
        const type = ((el as HTMLInputElement).type || "text").toLowerCase();
        return !["range", "checkbox", "radio", "color", "button", "submit", "reset", "file"].includes(type);
      }
      return false;
    };
    const shortcut = (event: KeyboardEvent) => {
      const action = editorShortcutAction(event);
      if (!action) return;
      const active = document.activeElement;
      // 非文本控件（进度条滑块、缩放滑块、复选框、下拉框）不拦截 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y
      if (isTextEntryFocused(active)) return;
      if (active?.tagName === "SELECT" && action !== "undo" && action !== "redo") return;

      switch (action) {
        case "undo":
          event.preventDefault();
          void history("undo");
          break;
        case "redo":
          event.preventDefault();
          void history("redo");
          break;
        case "toggle-playback":
          event.preventDefault();
          setPlaying((value) => !value);
          break;
        case "seek-prev-frame":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => Math.max(0, f - 1));
          break;
        case "seek-next-frame":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const max = resolvedRef.current?.artifact.canvas?.durationFrames ?? 1;
            return Math.min(max - 1, f + 1);
          });
          break;
        case "seek-prev-second":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const fps = resolvedRef.current?.artifact.canvas?.fps ?? 30;
            return Math.max(0, f - Math.round(fps));
          });
          break;
        case "seek-next-second":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const fps = resolvedRef.current?.artifact.canvas?.fps ?? 30;
            const max = resolvedRef.current?.artifact.canvas?.durationFrames ?? 1;
            return Math.min(max - 1, f + Math.round(fps));
          });
          break;
        case "seek-to-start":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame(0);
          break;
        case "seek-to-end":
          event.preventDefault();
          setPlaying(false);
          setCurrentFrame((f) => {
            const max = resolvedRef.current?.artifact.canvas?.durationFrames ?? 1;
            return Math.max(0, max - 1);
          });
          break;
        case "toggle-left-panel":
          event.preventDefault();
          toggleLeftPanel();
          break;
        case "toggle-right-panel":
          event.preventDefault();
          toggleRightPanel();
          break;
        case "toggle-mute":
          event.preventDefault();
          setMuted((m) => !m);
          break;
        case "toggle-fullscreen":
          event.preventDefault();
          void document.querySelector(".artifact-canvas-shell")?.requestFullscreen();
          break;
        case "cycle-playback-speed": {
          event.preventDefault();
          // M3 spec 4.3：L 循环 1x→2x→4x→8x→1x。重新按 L 不暂停，只调速；从 1x 起按 L 自动开始播放。
          const cur = useEditorStore.getState().playbackSpeed;
          const next = cur === 1 ? 2 : cur === 2 ? 4 : cur === 4 ? 8 : 1;
          useEditorStore.getState().setPlaybackSpeed(next);
          if (next > 1) setPlaying(true);
          pushToast(`倍速 ${next}x`, "info");
          break;
        }
        case "pause-playback":
          event.preventDefault();
          setPlaying(false);
          // K 暂停后倍速回到 1x（与剪映一致：K 是暂停语义，不是临时减速）
          useEditorStore.getState().setPlaybackSpeed(1);
          break;
        case "toggle-hand-tool":
          event.preventDefault();
          useEditorStore.getState().setHandToolActive(!useEditorStore.getState().isHandToolActive);
          break;
        case "toggle-snap":
          event.preventDefault();
          useEditorStore.getState().toggleSnap();
          pushToast(useEditorStore.getState().snapEnabled ? "吸附已开启" : "吸附已关闭", "info");
          break;
        case "deselect-all":
          event.preventDefault();
          setSelectedLayerIds([]);
          useEditorStore.getState().clearSelection();
          break;
        case "toggle-marker":
          event.preventDefault();
          void toggleMarkerAtFrame(currentFrameRef.current);
          break;
        case "toggle-disable":
          event.preventDefault();
          void toggleDisableSelected();
          break;
        case "copy-attributes":
          event.preventDefault();
          handleCopyAttributes();
          break;
        case "paste-attributes":
          event.preventDefault();
          if (copiedAttrs && selectedLayerIds.length > 0) setPasteAttrsOpen(true);
          else pushToast(copiedAttrs ? "请先选中要粘贴属性的目标图层" : "请先选中图层按 Ctrl+Shift+C 复制属性", "info");
          break;
        // NOTE (G0 / spec 4.3.0): split-at-playhead 与 delete-selected 已从本处移除。
        // 时间线片段/字幕的分割与删除由 ArtifactTimeline 自身的 keydown 统一处理
        // （经 timelineShortcutAction + onSplit/onDelete），此处若再处理会造成
        // Ctrl+B / Delete 双触发。zoom / ripple / select-all 等仍经 kanvis:shortcut 派发。
        case "zoom-in":
        case "zoom-out":
        case "zoom-fit":
        case "duplicate-clip":
        case "select-all":
        case "ripple-delete":
          // These are handled by the timeline component via custom events
          window.dispatchEvent(new CustomEvent("kanvis:shortcut", { detail: action }));
          event.preventDefault();
          break;
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [selectedLayerId, toggleLeftPanel, toggleRightPanel]);

  const videoOutputIndex = useMemo(() => resolved?.artifact.outputs.findIndex((output) => output.kind === "video") ?? -1, [resolved]);

  function commit(parameter: EditableParameter, value: EditableParameterValue) {
    setPendingCommits((count) => count + 1);
    commitQueue.current = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      const latestParameter = current?.artifact.capabilities.editableParameters.find((item) => item.id === parameter.id);
      if (!current || !latestParameter || Object.is(latestParameter.value, value)) {
        setPendingCommits((count) => Math.max(0, count - 1));
        return;
      }
      try {
        const next = await updateArtifactParameter(current.artifact.editRevision, parameter.id, value);
        resolvedRef.current = next;
        setResolved(next);
        setError("");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "参数保存失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
  }

  function commitLayer(layerId: string, patch: EditableLayerPatch): Promise<boolean> {
    let saved = false;
    setPendingCommits((count) => count + 1);
    const queued = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      if (!current) { setPendingCommits((count) => Math.max(0, count - 1)); return; }
      const prevLayer = current.artifact.editableLayers.find((l) => l.id === layerId);
      try {
        const next = await updateArtifactLayer(current.artifact.editRevision, layerId, patch);
        resolvedRef.current = next;
        setResolved(next);
        setError("");
        saved = true;
        if (next.engineHtmlPatched) {
          if (prevLayer && typeof patch.startFrame === "number" && patch.startFrame !== prevLayer.startFrame) {
            const fps = next.artifact.canvas?.fps ?? 30;
            const updated = next.artifact.editableLayers.find((l) => l.id === layerId) ?? prevLayer;
            const entranceOffset = Math.min(Math.max(0, updated.durationFrames - 1), Math.max(1, Math.round(fps * 0.5)));
            setPlaying(false);
            setCurrentFrame(updated.startFrame + entranceOffset);
          }
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "图层保存失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
    commitQueue.current = queued;
    return queued.then(() => saved);
  }

  async function handleAddLayer(layer: Record<string, unknown>): Promise<boolean> {
    const current = resolvedRef.current;
    if (!current) return false;
    setPendingCommits((count) => count + 1);
    try {
      const next = await addArtifactLayer(current.artifact.editRevision, layer);
      resolvedRef.current = next;
      setResolved(next);
      setError("");
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "添加图层失败");
      await refresh();
      return false;
    } finally {
      setPendingCommits((count) => Math.max(0, count - 1));
    }
  }

  function reloadPreviewIframe() {
    const iframe = document.querySelector<HTMLIFrameElement>(".artifact-preview-well iframe");
    if (iframe) {
      const src = iframe.src;
      iframe.src = "about:blank";
      requestAnimationFrame(() => {
        iframe.src = src;
      });
    }
  }
  useEffect(() => {
    const onProjectSaved = () => reloadPreviewIframe();
    window.addEventListener("kanvis:project-saved", onProjectSaved);
    return () => window.removeEventListener("kanvis:project-saved", onProjectSaved);
  }, []);

  function commitCaption(captionId: string, text: string): Promise<boolean> {
    return commitProject([{ type: "caption.update", captionId, text }], "修改字幕");
  }

  function previewLayerDraft(layerId: string, patch: EditableLayerPatch) {
    previewDraftSequence.current += 1;
    setPreviewDraft({ sequence: previewDraftSequence.current, layerId, patch });
  }

  function splitLayer(layerId: string, splitFrame: number): Promise<boolean> {
    let saved = false;
    setPendingCommits((count) => count + 1);
    const queued = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      if (!current) { setPendingCommits((count) => Math.max(0, count - 1)); return; }
      try {
        const previousIds = new Set(current.artifact.editableLayers.map((layer) => layer.id));
        const next = await splitArtifactLayer(current.artifact.editRevision, layerId, splitFrame);
        // B11 修复:选中所含播放头的那一半。playhead 落在右半段是常见情况；
        // 若 playhead 紧贴左半段的尾边界，也归到左半段，避免"我刚切的片突然就跑了"的错觉。
        const candidates = next.artifact.editableLayers.filter((layer) => !previousIds.has(layer.id) || layer.id === layerId);
        const containing = candidates.find((layer) => !layer.deleted && currentFrameRef.current >= layer.startFrame && currentFrameRef.current < layer.startFrame + layer.durationFrames);
        const left = candidates.find((layer) => !previousIds.has(layer.id) === false && layer.id === layerId);
        const right = candidates.find((layer) => !previousIds.has(layer.id) && layer.startFrame === splitFrame);
        const newSelectionId = containing?.id
          ?? (currentFrameRef.current < splitFrame ? left?.id : undefined)
          ?? right?.id
          ?? layerId;
        resolvedRef.current = next;
        setResolved(next);
        setSelectedLayerIds(newSelectionId ? [newSelectionId] : []);
        setError("");
        saved = true;
        if (next.engineHtmlPatched) reloadPreviewIframe();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "片段分割失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
    commitQueue.current = queued;
    return queued.then(() => saved);
  }

  function deleteLayer(layerId: string): Promise<boolean> {
    let saved = false;
    setPendingCommits((count) => count + 1);
    const queued = commitQueue.current.then(async () => {
      const current = resolvedRef.current;
      if (!current) { setPendingCommits((count) => Math.max(0, count - 1)); return; }
      try {
        const next = await deleteArtifactLayer(current.artifact.editRevision, layerId);
        const candidates = next.artifact.editableLayers.filter((layer) => !layer.deleted);
        const nextSelection = candidates.find((layer) => currentFrameRef.current >= layer.startFrame && currentFrameRef.current < layer.startFrame + layer.durationFrames)
          ?? candidates.find((layer) => layer.startFrame >= currentFrameRef.current)
          ?? candidates.at(-1);
        resolvedRef.current = next;
        setResolved(next);
        setSelectedLayerIds(nextSelection?.id ? [nextSelection.id] : []);
        setError("");
        saved = true;
        if (next.engineHtmlPatched) reloadPreviewIframe();
        window.dispatchEvent(new Event("kanvis:artifact-changed"));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "片段删除失败");
        await refresh();
      } finally {
        setPendingCommits((count) => Math.max(0, count - 1));
      }
    });
    commitQueue.current = queued;
    return queued.then(() => saved);
  }

  async function openPreview() {
    // B6 修复:防止重复点击导致并发启动多个 preview session
    if (previewing || previewUrl) return;
    setPreviewing(true);
    try { setPreviewUrl((await startPreview()).url); setError(""); }
    catch (cause) {
      setPreviewUrl("");
      const message = cause instanceof Error ? cause.message : "实时预览启动失败";
      // 无 HyperFrames composition 时回退本地口播底片 + MotionComponent 实时监视器，不打断编辑。
      if (String(message).includes("HyperFrames composition")) console.warn("[Kanvis] " + message);
      else setError(message);
    }
    finally { setPreviewing(false); }
  }
  useEffect(() => {
    if (previewAttempted.current || !resolved?.artifact.editableLayers.length || !resolved.artifact.capabilities.preview || isMcpSession()) return;
    previewAttempted.current = true;
    void openPreview();
  }, [resolved]);

  // ── AI Assistant: command execution ────────────────────────────────
  // Parses natural language commands and maps them to existing editor actions.
  // In MCP session, complex commands are forwarded to Codex via sendMessageToCodex.
  async function executeAICommand(input: string): Promise<{ reply: string; status: "success" | "error" | "info" }> {
    const text = input.trim();
    if (!text) return { reply: "请输入指令。", status: "error" };
    const artifact = resolvedRef.current?.artifact;
    if (!artifact) return { reply: "视频项目尚未加载完成。", status: "error" };
    const fps = artifact.canvas?.fps ?? 30;
    const intent = parseAIIntent(text);

    const ok = (reply: string) => {
      pushToast(reply, "success");
      return { reply, status: "success" as const };
    };
    const fail = (reply: string) => {
      pushToast(reply, "error");
      return { reply, status: "error" as const };
    };
    const info = (reply: string) => {
      pushToast(reply, "info");
      return { reply, status: "info" as const };
    };

    // ── 原有指令 ────────────────────────────────────────────────────
    if (intent.kind === "split" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer) return fail("请先选中一个图层。");
      if (!canSplitLayerAtFrame(layer, currentFrameRef.current)) return fail("播放头不在选中片段内部，无法分割。");
      const success = await splitLayer(layer.id, currentFrameRef.current);
      return success ? ok(`已在 ${formatTimeFromFrame(currentFrameRef.current, fps)} 分割 ${layer.name ?? layer.id}。`) : fail("分割失败，请重试。");
    }
    if (intent.kind === "delete-selected" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer) return fail("请先选中一个图层。");
      if (layer.locked) return fail("该图层已锁定，无法删除。");
      const success = await deleteLayer(layer.id);
      return success ? ok(`已删除 ${layer.name ?? layer.id}。`) : fail("删除失败，请重试。");
    }
    if (intent.kind === "set-text" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("text")) return fail("选中的图层不支持文字编辑。");
      const newText = intent.text;
      const success = await commitLayer(layer.id, { text: newText });
      return success ? ok(`已将 ${layer.name ?? layer.id} 的文案改为"${newText}"。`) : fail("文字修改失败。");
    }
    if (intent.kind === "set-duration" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("durationFrames")) return fail("选中的图层不支持时长调整。");
      const newDuration = Math.max(MIN_DURATION_FRAMES, Math.round(intent.seconds * fps));
      const success = await commitLayer(layer.id, { durationFrames: newDuration });
      return success ? ok(`已将 ${layer.name ?? layer.id} 时长改为 ${intent.seconds}秒。`) : fail("时长修改失败。");
    }
    if (intent.kind === "set-position" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("x")) return fail("选中的图层不支持位置调整。");
      const success = await commitLayer(layer.id, { x: intent.x, y: intent.y });
      return success ? ok(`已将 ${layer.name ?? layer.id} 位置移至 (${intent.x}, ${intent.y})。`) : fail("位置修改失败。");
    }

    // ── 播放控制 ────────────────────────────────────────────────────
    if (intent.kind === "play") {
      setPlaying(true);
      return ok("开始播放。");
    }
    if (intent.kind === "pause") {
      setPlaying(false);
      return ok("已暂停。");
    }

    // ── 跳转指令 ────────────────────────────────────────────────────
    if (intent.kind === "seek-start") {
      setPlaying(false);
      setCurrentFrame(0);
      return ok("已跳转到开头。");
    }
    if (intent.kind === "seek-end") {
      const max = artifact.canvas?.durationFrames ?? 1;
      setPlaying(false);
      setCurrentFrame(Math.max(0, max - 1));
      return ok(`已跳转到结尾。`);
    }
    if (intent.kind === "seek-to") {
      const frame = Math.round(intent.seconds * fps);
      const max = artifact.canvas?.durationFrames ?? 1;
      const target = Math.max(0, Math.min(max - 1, frame));
      setPlaying(false);
      setCurrentFrame(target);
      return ok(`已跳转到 ${intent.seconds}秒。`);
    }

    // ── 缩放控制 ────────────────────────────────────────────────────
    if (intent.kind === "zoom-in" || intent.kind === "zoom-out" || intent.kind === "zoom-fit") {
      window.dispatchEvent(new CustomEvent("kanvis:shortcut", { detail: intent.kind }));
      return ok(intent.kind === "zoom-in" ? "已放大画面。" : intent.kind === "zoom-out" ? "已缩小画面。" : "已适应窗口。");
    }

    // ── 历史控制 ────────────────────────────────────────────────────
    if (intent.kind === "undo") {
      await history("undo");
      return info("已撤销。");
    }
    if (intent.kind === "redo") {
      await history("redo");
      return info("已重做。");
    }

    // ── 变换类指令（透明度/缩放/旋转） ──────────────────────────────
    if (intent.kind === "set-opacity" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("opacity")) return fail("选中的图层不支持透明度调整。");
      const opacity = intent.value / 100;
      const success = await commitLayer(layer.id, { opacity });
      return success ? ok(`已将 ${layer.name ?? layer.id} 透明度设为 ${intent.value}%。`) : fail("透明度修改失败。");
    }
    if (intent.kind === "set-scale" && selectedLayerId) {
      // TODO: scale 属性暂不支持，需要通过 width/height 实现
      return fail("缩放调整暂不支持，请手动调整图层尺寸。");
    }
    if (intent.kind === "set-rotation" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (!layer || !layer.allowedEdits.includes("rotation")) return fail("选中的图层不支持旋转调整。");
      const success = await commitLayer(layer.id, { rotation: intent.degrees });
      return success ? ok(`已将 ${layer.name ?? layer.id} 旋转 ${intent.degrees}度。`) : fail("旋转修改失败。");
    }

    // ── 样式类指令（颜色/字号） ────────────────────────────────────
    if (intent.kind === "set-color" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (layer && layer.allowedEdits.includes("textStyle")) {
        const success = await commitLayer(layer.id, { textStyle: { ...(layer.textStyle ?? {}), color: intent.color } });
        return success ? ok(`已将 ${layer.name ?? layer.id} 文字颜色改为 ${intent.color}。`) : fail("颜色修改失败。");
      }
    }
    if (intent.kind === "set-font-size" && selectedLayerId) {
      const layer = artifact.editableLayers.find((l) => l.id === selectedLayerId && !l.deleted);
      if (layer && layer.allowedEdits.includes("textStyle")) {
        const size = Math.max(12, Math.min(200, Math.round(intent.size)));
        const success = await commitLayer(layer.id, { textStyle: { ...(layer.textStyle ?? {}), fontSize: size } });
        return success ? ok(`已将 ${layer.name ?? layer.id} 字号设为 ${size}px。`) : fail("字号修改失败。");
      }
    }

    // ── 音量控制 ────────────────────────────────────────────────────
    if (intent.kind === "set-volume" && selectedLayerId) {
      return fail("音量调整请使用轨道控件或属性面板。");
    }
    if (intent.kind === "mute") {
      setMuted(true);
      return ok("已静音预览。");
    }
    if (intent.kind === "unmute") {
      setMuted(false);
      return ok("已开启预览声音。");
    }

    // ── 导出/渲染 ──────────────────────────────────────────────────
    if ((intent.kind === "export" || intent.kind === "render") && isMcpSession()) {
      try {
        const { sendMessageToCodex } = await import("../api");
        await sendMessageToCodex(text);
        return info(intent.kind === "export" ? "已向 Codex 发送导出请求。" : "已向 Codex 发送渲染请求。");
      } catch { /* fall through */ }
    }

    // ── Forward complex / natural-language edits to configured API Relay or Codex ─
    if (isMcpSession()) {
      try {
        const { sendMessageToCodex } = await import("../api");
        await sendMessageToCodex(text);
        return info("已将指令发送给 Codex，请等待执行结果。");
      } catch (cause) {
        return fail(`Codex 执行失败：${cause instanceof Error ? cause.message : "未知错误"}`);
      }
    }

    try {
      const relayRes = await sendAIChat({
        message: text,
        currentFrame: currentFrameRef.current,
        ...(selectedLayerId ? { selectedLayerId } : {}),
        history: aiMessages.slice(-4).map((m) => ({ role: m.role, text: m.text })),
      });
      if (relayRes.needsConfig) {
        setAiConfigOpen(true);
        return info(relayRes.reply);
      }
      if (!relayRes.ok) {
        return fail(relayRes.reply);
      }
      const maxFrames = Math.max(1, artifact.canvas?.durationFrames ?? 1);
      // Editroom MCPDraft-style atomic batch: when an AI turn produces 2+ layer mutations
      // (without interleaved undo/redo), commit them in one atomic batch = 1 Undo step.
      const hasHistoryAction = relayRes.actions.some((a) => a.type === "undo" || a.type === "redo");
      const batchOps: ArtifactBatchOperationClient[] = [];
      if (!hasHistoryAction && !isMcpSession()) {
        for (const act of relayRes.actions) {
          if (act.type === "update_layer") {
            batchOps.push({ type: "update_layer", layerId: act.layerId, patch: act.patch as EditableLayerPatch });
          } else if (act.type === "split_layer") {
            const frame = act.seconds !== undefined
              ? Math.max(0, Math.min(maxFrames - 1, Math.round(act.seconds * fps)))
              : currentFrameRef.current;
            batchOps.push({ type: "split_layer", layerId: act.layerId, splitFrame: frame });
          } else if (act.type === "delete_layer") {
            batchOps.push({ type: "delete_layer", layerId: act.layerId });
          }
        }
      }

      if (batchOps.length >= 2) {
        await commitQueue.current;
        const current = resolvedRef.current;
        if (current) {
          const next = await applyArtifactBatch(current.artifact.editRevision, batchOps, relayRes.reply.slice(0, 120));
          resolvedRef.current = next;
          setResolved(next);
          setError("");
          const lastUpdated = [...batchOps].reverse().find((op) => op.type === "update_layer");
          if (lastUpdated) {
            setSelectedLayerIds([lastUpdated.layerId]);
            window.dispatchEvent(new CustomEvent("kanvis:live-trace", {
              detail: {
                tag: "AI-RELAY-BATCH",
                log: `${relayRes.reply}（已合并为单步可撤销事务 · ${batchOps.length} 项）`,
                layerId: lastUpdated.layerId,
                color: "#2DD4BF",
              },
            }));
          }
        }
        for (const act of relayRes.actions) {
          if (act.type === "seek") {
            const targetFrame = Math.max(0, Math.min(maxFrames - 1, Math.round(act.seconds * fps)));
            setPlaying(false);
            setCurrentFrame(targetFrame);
          } else if (act.type === "select_layer") {
            setSelectedLayerIds([act.layerId]);
          } else if (act.type === "play") {
            setPlaying(true);
          } else if (act.type === "pause") {
            setPlaying(false);
          }
        }
      } else {
        for (const act of relayRes.actions) {
          if (act.type === "seek") {
            const targetFrame = Math.max(0, Math.min(maxFrames - 1, Math.round(act.seconds * fps)));
            setPlaying(false);
            setCurrentFrame(targetFrame);
          } else if (act.type === "select_layer") {
            setSelectedLayerIds([act.layerId]);
          } else if (act.type === "update_layer") {
            const saved = await commitLayer(act.layerId, act.patch);
            if (saved) {
              setSelectedLayerIds([act.layerId]);
              window.dispatchEvent(new CustomEvent("kanvis:live-trace", {
                detail: {
                  tag: "AI-RELAY",
                  log: relayRes.reply,
                  layerId: act.layerId,
                  color: "#2DD4BF",
                },
              }));
            }
          } else if (act.type === "split_layer") {
            const frame = act.seconds !== undefined ? Math.max(0, Math.min(maxFrames - 1, Math.round(act.seconds * fps))) : currentFrameRef.current;
            await splitLayer(act.layerId, frame);
          } else if (act.type === "delete_layer") {
            await deleteLayer(act.layerId);
          } else if (act.type === "play") {
            setPlaying(true);
          } else if (act.type === "pause") {
            setPlaying(false);
          } else if (act.type === "undo") {
            await history("undo");
          } else if (act.type === "redo") {
            await history("redo");
          }
        }
      }
      const metaTag = relayRes.model ? ` [${relayRes.model}${relayRes.latencyMs ? ` · ${relayRes.latencyMs}ms` : ""}]` : "";
      return ok(`${relayRes.reply}${metaTag}`);
    } catch (cause) {
      return fail(`AI 中转站执行失败：${cause instanceof Error ? cause.message : "未知错误"}`);
    }
  }

  async function sendAIMessage() {
    if (!aiInput.trim() || aiBusy) return;
    const userText = aiInput.trim();
    addAIMessage("user", userText);
    setAiInput("");
    setAiBusy(true);
    try {
      const { reply, status } = await executeAICommand(userText);
      addAIMessage("assistant", reply, status);
    } catch (cause) {
      addAIMessage("assistant", `执行出错：${cause instanceof Error ? cause.message : "未知错误"}`, "error");
    } finally {
      setAiBusy(false);
    }
  }

  async function runQuickCommand(command: string) {
    if (aiBusy) return;
    addAIMessage("user", command);
    setAiBusy(true);
    try {
      const { reply, status } = await executeAICommand(command);
      addAIMessage("assistant", reply, status);
    } catch (cause) {
      addAIMessage("assistant", `执行出错：${cause instanceof Error ? cause.message : "未知错误"}`, "error");
    } finally {
      setAiBusy(false);
    }
  }

  // ChatPanel handles its own auto-scroll and input focus internally.

  if (loading) return <main className="artifact-workbench-state"><LoaderCircle className="spin" size={24} />正在打开视频工作台…</main>;
  if (!resolved) return <main className="artifact-workbench-state"><FileVideo size={28} /><strong>还没有可以编辑的视频项目</strong><span>请先打开一个已有 Kanvis 工程；也可以访问官网了解课程和服务。</span><button onClick={() => setMode("wizard")} type="button"><ChevronLeft size={14} />访问官网与课程</button>{error ? <em>{error}</em> : null}</main>;

  const artifact = resolved.artifact;
  const displayStatus = artifactStatusText(artifact);
  const hasStaleOutput = artifact.status === "preview-ready" && artifact.outputs.some((output) => output.kind === "video");
  const visibleLayers = artifact.editableLayers.filter((layer) => !layer.deleted);
  const selectedLayer = visibleLayers.find((layer) => layer.id === selectedLayerId);
  const videoSrc = videoOutputIndex >= 0 && !isMcpSession() ? `/api/artifact-output?index=${videoOutputIndex}` : null;
  // B12 修复:撤销/重做按钮要根据"待落盘 commit"动态判断。
  // 飞行中的 commit 落盘后会成为 history 的一条，所以飞行时按钮应当可点；
  // redo 在有 pending 时反而应该被禁用（redo 会把 pending 的状态搞乱）。
  const canUndo = Boolean(artifact.history.length || project.history.length) || pendingCommits > 0;
  const canRedo = Boolean(artifact.redoStack.length || project.redoStack.length) && pendingCommits === 0;

  // ── Build grid template based on panel visibility ──────────────────
  const gridCols = !leftPanelVisible && !rightPanelVisible
    ? "0 minmax(0,1fr) 0"
    : !leftPanelVisible
      ? "0 minmax(0,1fr) 336px"
      : !rightPanelVisible
        ? "minmax(0,278px) minmax(0,1fr) 0"
        : "minmax(0,278px) minmax(460px,1fr) 336px";

  const toggleReplayBuild = () => {
    if (replayingBuild) {
      stopReplayBuild(true);
      return;
    }
    const fps = Math.max(1, artifact.canvas?.fps ?? 30);
    const maxFrames = Math.max(1, artifact.canvas?.durationFrames ?? 900);
    const ordered = [...artifact.editableLayers]
      .filter((l) => !l.deleted)
      .sort((a, b) => a.startFrame - b.startFrame);
    if (!ordered.length) return;

    if (!leftPanelVisible) toggleLeftPanel();
    if (aiPanelOpen) toggleAIPanel();
    setResourceTab("code");
    setLiveAiFx(true);
    setPlaying(false);
    setCurrentFrame(0);

    const revealed = new Set<string>(ordered.filter((l) => l.kind === "audio").map((l) => l.id));
    setReplayRevealSet(new Set(revealed));
    setReplayingBuild(true);

    let lastTs = performance.now();
    let floatFrame = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.08, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      // Advance smoothly at replaySpeed (default 2x; minimum 3.5x effective build pace so 115s builds briskly!)
      const pace = replaySpeedRef.current === 1 ? 2.2 : replaySpeedRef.current === 2 ? 4.2 : 7.5;
      floatFrame += dt * fps * pace;
      const nextFrame = Math.min(maxFrames - 1, Math.floor(floatFrame));
      setCurrentFrame(nextFrame);

      let newlyFired = false;
      for (const item of ordered) {
        if (revealed.has(item.id)) continue;
        if (item.startFrame <= nextFrame) {
          revealed.add(item.id);
          if (!newlyFired) {
            newlyFired = true;
            setFreshLayerId(item.id);
            setSelectedLayerIds([item.id]);
            const color = item.kind === "caption" ? "#FACC15" : item.kind === "video" ? "#38BDF8" : item.kind === "motion-graphic" ? "#A855F7" : "#0EA5E9";
            window.dispatchEvent(new CustomEvent("kanvis:live-trace", {
              detail: {
                tag: item.kind.toUpperCase(),
                log: item.name ?? item.text ?? item.id,
                layerId: item.id,
                color,
              },
            }));
          }
        }
      }
      if (newlyFired) {
        setReplayRevealSet(new Set(revealed));
      }

      if (nextFrame >= maxFrames - 1) {
        stopReplayBuild(true);
        return;
      }
      replayRafRef.current = requestAnimationFrame(tick);
    };

    replayRafRef.current = requestAnimationFrame(tick);
  };

  return (
    <main className={`artifact-workbench ${visibleLayers.length ? "has-layer-editor" : ""} ${leftPanelVisible ? "" : "left-collapsed"} ${rightPanelVisible ? "" : "right-collapsed"}`} style={{ gridTemplateColumns: gridCols }}>
      {/* ── Left: Resource Panel (JianYing style) ──────────────────── */}
      {leftPanelVisible ? (
        <aside className="resource-panel panel-surface">
          <nav className="resource-tabs" aria-label="资源面板">
            {RESOURCE_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  className={resourceTab === tab.id && (tab.id !== "ai" || aiPanelOpen) ? "active" : ""}
                  // B7 修复:tab 与 AI 面板的开关统一为"互斥单状态"——
                  // 切到任何非 AI tab 时自动关闭 AI 浮窗，避免两个面板同时显示
                  onClick={() => {
                    if (tab.id === "ai") {
                      setResourceTab("ai");
                      if (!aiPanelOpen) toggleAIPanel();
                    } else {
                      if (aiPanelOpen) toggleAIPanel();
                      setResourceTab(tab.id);
                    }
                  }}
                  type="button"
                >
                  <Icon size={15} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="resource-content">
            {resourceTab === "media" ? <MediaPanel artifact={artifact} onAddLayer={handleAddLayer} /> : null}
            {resourceTab === "effects" ? <EffectsPanel artifact={artifact} currentFrame={currentFrame} onAddLayer={handleAddLayer} onInsertComplete={(layerId, nextFrame) => { setSelectedLayerIds([layerId]); setPlaying(false); setCurrentFrame(nextFrame); }} onSelectLayer={(id) => setSelectedLayerIds([id])} onResolved={(next) => { resolvedRef.current = next; setResolved(next); }} /> : null}
            {resourceTab === "templates" ? <TemplatesPanel artifact={artifact} onAddLayer={handleAddLayer} /> : null}
            {resourceTab === "layers" ? (
              <LayersPanel
                artifact={artifact}
                selectedLayerId={selectedLayerId}
                onSelect={(id) => setSelectedLayerIds(id ? [id] : [])}
                onCommit={commitLayer}
              />
            ) : null}
            {resourceTab === "code" ? (
              <AICodeStreamPanel
                artifact={artifact}
                currentFrame={currentFrame}
                replaying={replayingBuild}
                replaySpeed={replaySpeed}
                revealedCount={replayRevealSet ? replayRevealSet.size : visibleLayers.length}
                onToggleReplay={toggleReplayBuild}
                onChangeSpeed={setReplaySpeed}
                onSelectStep={(layerId, startFrame) => {
                  if (replayingBuild) stopReplayBuild(false);
                  setPlaying(false);
                  setCurrentFrame(startFrame);
                  setSelectedLayerIds([layerId]);
                  setInspectorMode("layer");
                }}
                onOpenFullscreenShowcase={() => {
                  if (replayingBuild) stopReplayBuild(false);
                  setShowcaseOpen(true);
                }}
              />
            ) : null}
          </div>
          {/* Project info at bottom of resource panel */}
          <div className="resource-footer">
            <div className="resource-project-info">
              <span className={`status-dot-mini ${artifact.status === "failed" ? "err" : "ok"}`} />
              <span title={artifact.artifactId}>{artifact.artifactId}</span>
            </div>
            <button aria-label="刷新视频项目" className="resource-refresh" onClick={() => void refresh()} title="刷新工程" type="button"><RefreshCw size={13} /></button>
          </div>
        </aside>
      ) : null}

      {/* ── Center: Preview + Playback ──────────────────────────────── */}
      <section className="artifact-preview-column">
        <div className="artifact-preview-toolbar">
          <div className="preview-toolbar-title">
            <strong>实时监视器</strong>
            <small>{artifact.engine.toUpperCase()} · {artifact.canvas?.width ?? 1920}×{artifact.canvas?.height ?? 1080} · {artifact.canvas?.fps ?? 30}fps</small>
          </div>
          <div className="preview-toolbar-actions">
            {/* Merged undo/redo — unified history */}
            <button aria-label="撤销" className="icon-btn" disabled={!canUndo} onClick={() => void history("undo")} title="撤销 (Ctrl+Z)" type="button"><Undo2 size={15} /></button>
            <button aria-label="重做" className="icon-btn" disabled={!canRedo} onClick={() => void history("redo")} title="重做 (Ctrl+Shift+Z)" type="button"><Redo2 size={15} /></button>
            <span className="toolbar-divider" />
            <button aria-label="键盘快捷键" className="icon-btn shortcut-help-btn" onClick={() => setShowShortcuts((v) => !v)} title="键盘快捷键" type="button"><SlidersHorizontal size={14} /></button>
            <button
              className={`toolbar-pill-btn replay-btn ${replayingBuild ? "active" : ""}`}
              onClick={toggleReplayBuild}
              title="从左侧 AI 代码流逐行编译生成下方真实多轨时间线（随时可接管精修）"
              type="button"
            >
              {replayingBuild ? <><Pause size={13} /> 停止回放</> : <><Play size={13} /> 代码建轨回放</>}
            </button>
            <button
              className="toolbar-pill-btn showcase-btn"
              onClick={() => {
                if (replayingBuild) stopReplayBuild(false);
                setShowcaseOpen(true);
              }}
              title="打开教程成片演示：代码建轨实时预览，可导出动画 MP4"
              type="button"
            >
              <span className="showcase-btn-film" aria-hidden="true">
                <img alt="" src="/media/demo-poster.jpg" />
                {videoSrc ? <video muted playsInline preload="metadata" src={`${videoSrc}#t=8`} /> : null}
              </span>
              全屏演示导出
            </button>
          </div>
        </div>
        <div className="artifact-preview-well">
          {visibleLayers.length ? <ArtifactCanvas artifact={artifact} assets={project.assets} videoSrc={videoSrc} previewUrl={previewUrl} selectedLayerId={selectedLayerId} selectedLayerIds={selectedLayerIds} onSelect={(id) => setSelectedLayerIds(id ? [id] : [])} onSelectMany={setSelectedLayerIds} onCommit={commitLayer} currentFrame={currentFrame} playing={playing} previewDraft={previewDraft} captions={project.captions} onCaptionCommit={commitCaption} onTimeChange={setCurrentFrame} onPlayingChange={setPlaying} hoverPreviewFrame={hoverPreviewFrame} /> : videoSrc ? <video controls preload="metadata" src={videoSrc} /> : (
            <div className="artifact-preview-placeholder"><span><FileVideo size={28} /></span><strong>{artifact.status === "rendered" ? "视频已经生成" : hasStaleOutput ? "当前修改尚未导出" : artifact.status === "preview-ready" ? "项目已准备好预览" : statusLabels[artifact.status]}</strong><p>{isMcpSession() ? "Codex 内嵌播放器资源桥将在视频输出验证后显示；当前可继续调整声明参数和导出。" : hasStaleOutput ? "实时预览是当前版本；左侧输出文件仍是上一次成片。" : "完成导出后将在这里播放 MP4。"}</p>{artifact.error ? <em>{artifact.error.message}<br />{artifact.error.recovery}</em> : null}</div>
          )}
        </div>
        <div className="artifact-preview-footer">
          <span>项目源保持 HyperFrames 原生格式</span>
          {!isMcpSession() && artifact.capabilities.preview ? <button disabled={previewing} onClick={() => previewUrl ? setPreviewUrl("") : void openPreview()} type="button">{previewing ? "启动中…" : previewUrl ? "切换成片播放" : "启动实时特效预览"}</button> : <span>参数修改不消耗 AI 额度</span>}
        </div>
      </section>

      {/* ── Right: Inspector Panel (context-sensitive) ──────────────── */}
      {rightPanelVisible ? (
        <aside className="artifact-parameter-panel panel-surface">
          <div className="workbench-panel-heading">
            <div className="inspector-tabs">
              <button className={inspectorMode === "layer" ? "active" : ""} disabled={!visibleLayers.length} onClick={() => setInspectorMode("layer")} type="button">属性</button>
              <button className={inspectorMode === "project" ? "active" : ""} onClick={() => setInspectorMode("project")} type="button">项目</button>
              <button className={inspectorMode === "history" ? "active" : ""} onClick={() => setInspectorMode("history")} type="button"><History size={12} /></button>
            </div>
          </div>
          <div className="artifact-parameter-scroll">
            {inspectorMode === "layer" && visibleLayers.length ? (
              <ArtifactInspector artifact={artifact} layer={selectedLayer} selectedLayerCount={selectedLayerIds.length} onDraft={previewLayerDraft} onCommit={commitLayer} />
            ) : inspectorMode === "project" ? (
              <ProjectInspector artifact={artifact} hasStaleOutput={hasStaleOutput} />
            ) : inspectorMode === "history" ? (
              <HistoryPanel artifact={artifact} />
            ) : visibleLayers.length ? (
              <ArtifactInspector artifact={artifact} layer={selectedLayer} selectedLayerCount={selectedLayerIds.length} onDraft={previewLayerDraft} onCommit={commitLayer} />
            ) : artifact.capabilities.editableParameters.length ? (
              artifact.capabilities.editableParameters.map((parameter) => <ParameterControl key={parameter.id} parameter={parameter} onCommit={(value) => commit(parameter, value)} />)
            ) : (
              <div className="artifact-no-parameters"><SlidersHorizontal size={24} /><strong>这个项目没有声明可编辑参数</strong><span>Kanvis 不会猜测或反向解析引擎源码。</span></div>
            )}
            {error ? <div className="artifact-edit-error"><CircleAlert size={13} />{error}</div> : null}
          </div>
          <div className="artifact-parameter-note"><RotateCcw size={12} />所有修改都有独立 revision，可撤销和重做。</div>
        </aside>
      ) : null}

      {/* ── Bottom: Timeline ────────────────────────────────────────── */}
      {visibleLayers.length ? (
        <ArtifactTimeline
          artifact={artifact}
          selectedLayerIds={selectedLayerIds}
          currentFrame={currentFrame}
          onSelectLayers={(ids) => {
            if (replayingBuild) stopReplayBuild(false);
            setSelectedLayerIds(ids);
          }}
          onSeek={(frame) => {
            if (replayingBuild) stopReplayBuild(false);
            setPlaying(false);
            setCurrentFrame(frame);
          }}
          onCommit={commitLayer}
          onSplit={splitLayer}
          onDelete={deleteLayer}
          playing={playing}
          onPlayingChange={setPlaying}
          onHoverPreview={onHoverPreview}
          replayRevealSet={replayRevealSet}
          freshLayerId={freshLayerId}
          markers={markers}
          onToggleMarker={(frame) => void toggleMarkerAtFrame(frame)}
          onRemoveMarker={(id) => void removeMarkerById(id)}
          onToggleDisable={(id) => void toggleDisableSelected(id)}
          onCopyAttributes={(id) => handleCopyAttributes(id)}
          onOpenPasteAttributes={() => setPasteAttrsOpen(true)}
          canPasteAttributes={Boolean(copiedAttrs)}
        />
      ) : null}

      {/* ── AI Assistant Panel (ChatPanel component) ────────────────── */}
      {aiPanelOpen ? (
        <ChatPanel
          messages={aiMessages}
          busy={aiBusy}
          input={aiInput}
          onInputChange={setAiInput}
          onSend={() => void sendAIMessage()}
          onQuickCommand={(cmd) => void runQuickCommand(cmd)}
          onClear={() => clearAIMessages()}
          onClose={() => toggleAIPanel()}
          onOpenConfig={() => setAiConfigOpen(true)}
          relayReady={Boolean(aiRelayConfig?.baseUrl && aiRelayConfig?.hasApiKey && aiRelayConfig?.model)}
          {...(aiRelayConfig?.model ? { relayModel: aiRelayConfig.model } : {})}
          {...(selectedLayerId ? { selectedLayerId } : {})}
          {...(selectedLayer?.name ? { selectedLayerName: selectedLayer.name } : {})}
          currentTimeSec={currentFrame / Math.max(1, artifact.canvas?.fps ?? 30)}
          {...(markers.length ? (() => {
            const fps = Math.max(1, artifact.canvas?.fps ?? 30);
            const closest = [...markers].sort((a, b) => Math.abs(a.frame - currentFrame) - Math.abs(b.frame - currentFrame))[0]!;
            return { latestMarker: { ...(closest.name ? { name: closest.name } : {}), timeSec: closest.frame / fps } };
          })() : {})}
          sessionLabel={isMcpSession() ? "Codex 联动" : aiRelayConfig?.hasApiKey ? "中转站 AI" : "本地指令"}
          hasSelection={selectedLayerIds.length > 0}
        />
      ) : null}

      <PasteAttrsDialog
        copied={pasteAttrsOpen ? copiedAttrs : null}
        targetCount={selectedLayerIds.length}
        onCancel={() => setPasteAttrsOpen(false)}
        onPaste={(groups) => void handlePasteAttributes(groups)}
      />

      <AIConfigModal
        open={aiConfigOpen}
        initialConfig={aiRelayConfig}
        onClose={() => setAiConfigOpen(false)}
        onSaved={(saved) => {
          setAiRelayConfig(saved);
          window.dispatchEvent(new Event("kanvis:ai-config-changed"));
          pushToast(`已启用模型中转站：${saved.model}`, "success");
        }}
      />

      {/* ── Operation Toast Notifications ──────────────────────────── */}
      <OperationToast />

      {/* ── Live AI Edit Reactive FX & Full Showcase Modal ─────────── */}
      <LiveAIEditFX active={liveAiFx && !showcaseOpen} triggerKey={artifact.editRevision + project.revision} label={artifact.artifactId} />
      <AIShowcaseModal
        open={showcaseOpen}
        onClose={() => setShowcaseOpen(false)}
        artifact={artifact}
        fallbackVideoSrc={videoSrc ?? ""}
        onHandoverToManual={(layerId, frame) => {
          setPlaying(false);
          setCurrentFrame(frame);
          setSelectedLayerIds(layerId ? [layerId] : []);
          setInspectorMode("layer");
          pushToast(`已接管真实图层，可直接在画布与时间线精修`, "success");
        }}
      />

      {/* ── Shortcut Help Overlay ───────────────────────────────────── */}
      {showShortcuts ? (
        <div className="shortcut-overlay" onClick={() => setShowShortcuts(false)}>
          <div className="shortcut-panel" onClick={(e) => e.stopPropagation()}>
            <header><strong>键盘快捷键</strong><button onClick={() => setShowShortcuts(false)} type="button">✕</button></header>
            <div className="shortcut-grid">
              {SHORTCUT_HELP_GROUPS.map((group) => (
                <div key={group.title} className="shortcut-group">
                  <span className="shortcut-group-title">{group.title}</span>
                  {group.items.map((item) => {
                    const key = SHORTCUT_LABELS[item.action] ?? item.action;
                    return (
                      <div key={item.action} className="shortcut-item">
                        <span className="shortcut-label">{item.label}</span>
                        <kbd>{key}</kbd>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

// ── Resource Panel Sub-components ────────────────────────────────────

function MediaPanel({ artifact, onAddLayer }: { artifact: VisualArtifact; onAddLayer: (layer: Record<string, unknown>) => Promise<boolean> }) {
  const project = useEditorStore((state) => state.project);
  const connection = useEditorStore((state) => state.connection);
  const refreshProject = useEditorStore((state) => state.load);
  const pushToast = useEditorStore((state) => state.pushToast);
  const commitProject = useEditorStore((state) => state.commit);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const otherInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const outputs = artifact.outputs;
  const canvas = artifact.canvas ?? { width: 1080, height: 1920, fps: 30, durationFrames: 900 };

  async function importAsset(file: File) {
    const kind = file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name)
      ? "video" : file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name) ? "audio" : "image";
    setUploading(true);
    try {
      const result = await uploadAsset({ file, kind });
      await refreshProject(true);
      const fullCanvas = kind !== "audio";
      const added = await onAddLayer({
        id: `layer-${result.asset.id}`,
        assetId: result.asset.id,
        name: result.asset.name,
        kind,
        startFrame: 0,
        durationFrames: Math.min(canvas.durationFrames, kind === "image" ? canvas.fps * 5 : Math.max(1, Math.round((result.asset.durationMs ?? canvas.durationFrames / canvas.fps * 1000) / 1000 * canvas.fps))),
        x: 0,
        y: 0,
        width: fullCanvas ? canvas.width : canvas.width,
        height: fullCanvas ? canvas.height : 80,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
      });
      pushToast(added ? `已导入并添加到时间线：${file.name}` : `素材已导入：${file.name}`, added ? "success" : "info");
    } catch (error) {
      pushToast(error instanceof Error ? error.message : "素材导入失败", "error");
    } finally {
      setUploading(false);
      if (videoInputRef.current) videoInputRef.current.value = "";
      if (otherInputRef.current) otherInputRef.current.value = "";
    }
  }

  async function importSrt(file: File) {
    setUploading(true);
    try {
      const sceneId = project.scenes[0]?.id ?? project.captions[0]?.sceneId ?? artifact.compositionId ?? artifact.artifactId;
      const captions = parseSrt(await file.text(), sceneId);
      const existingIds = new Set(project.captions.map((caption) => caption.id));
      const operations = captions.map((caption, index): ProjectOperation => {
        let id = caption.id; let suffix = 1;
        while (existingIds.has(id)) id = `${caption.id}-${suffix++}`;
        existingIds.add(id);
        const next = { ...caption, id };
        return { type: "caption.restore", captionId: id, caption: next, index: project.captions.length + index };
      });
      const saved = await commitProject(operations, `导入字幕：${file.name}`);
      if (saved) await refreshProject(true);
      if (saved && !artifact.editableLayers.some(layer => !layer.deleted && layer.kind === "caption")) {
        await onAddLayer({id: `caption-track-${Date.now().toString(36)}`, name: "导入字幕", kind: "caption", startFrame: 0, durationFrames: canvas.durationFrames, x: Math.round(canvas.width * .1), y: Math.round(canvas.height * .83), width: Math.round(canvas.width * .8), height: Math.round(canvas.height * .12), rotation: 0, opacity: 1, visible: true, locked: false});
      }
      pushToast(saved ? `已导入 ${captions.length} 条字幕` : "字幕导入失败", saved ? "success" : "error");
    } catch (error) { pushToast(error instanceof Error ? error.message : "字幕导入失败", "error"); }
    finally {
      setUploading(false);
      if (srtInputRef.current) srtInputRef.current.value = "";
    }
  }

  return (
    <div className="resource-section media-pool">
      <div className="media-pool-bar">
        <span>素材</span>
        <small>{project.assets.length}</small>
        <span className="media-pool-gap" />
        <button disabled={uploading || connection !== "connected"} onClick={() => videoInputRef.current?.click()} title="导入视频" type="button"><Upload size={15} /></button>
        <button disabled={uploading || connection !== "connected"} onClick={() => otherInputRef.current?.click()} title="导入图片或音频" type="button"><Image size={15} /></button>
        <button disabled={uploading || connection !== "connected"} onClick={() => srtInputRef.current?.click()} title="导入 SRT 字幕" type="button"><Captions size={15} /></button>
        <input accept="video/mp4,video/quicktime,video/webm,.m4v" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void importAsset(file); }} ref={videoInputRef} type="file" />
        <input accept="image/png,image/jpeg,image/webp,image/gif,audio/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void importAsset(file); }} ref={otherInputRef} type="file" />
        <input accept=".srt,application/x-subrip,text/plain" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void importSrt(file); }} ref={srtInputRef} type="file" />
      </div>
      {project.assets.length ? <div className="library-list">{project.assets.map((asset) => {
        const kindLabel = asset.kind === "video" ? "视频" : asset.kind === "audio" ? "音频" : "图片";
        const seconds = asset.durationMs ? Math.round(asset.durationMs / 1000) : 0;
        const clock = seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "";
        return <div className="library-row" key={asset.id}>
          <span className={`library-mark is-${asset.kind}`} aria-hidden="true">{asset.kind === "video" ? <FileVideo size={15} /> : asset.kind === "audio" ? <Library size={15} /> : <Image size={15} />}</span>
          <span className="library-copy"><strong>{asset.name}</strong><small>{clock ? `${kindLabel} · ${clock}` : kindLabel}</small></span>
          <button className="library-add" onClick={() => void onAddLayer({ id: `layer-${asset.id}-${Date.now()}`, assetId: asset.id, name: asset.name, kind: asset.kind, startFrame: 0, durationFrames: asset.kind === "image" ? Math.min(canvas.durationFrames, canvas.fps * 5) : canvas.durationFrames, x: 0, y: 0, width: canvas.width, height: asset.kind === "audio" ? 80 : canvas.height, rotation: 0, opacity: 1, visible: true, locked: false })} type="button"><Plus size={14} /><span>添加</span></button>
        </div>;
      })}</div> : <div className="resource-empty"><span>还没有素材</span><small>从右上角导入视频、图片或字幕</small></div>}
      {outputs.length ? <><div className="library-group-label"><span>导出</span><small>{outputs.length}</small></div><div className="library-list">{outputs.map((output, index) => (
        <div className="library-row is-quiet" key={`${output.kind}-${index}`}>
          <span className="library-mark" aria-hidden="true">{output.kind === "captions" ? <Captions size={15} /> : output.kind === "video" ? <FileVideo size={15} /> : <Folder size={15} />}</span>
          <span className="library-copy"><strong>{output.relativePath.split(/[\\/]/).at(-1)}</strong><small>已导出</small></span>
        </div>
      ))}</div></> : null}
    </div>
  );
}

function MotionShowcaseStage({ componentId, defaultProps, durationFrames, category }: { componentId: string; defaultProps: Record<string, unknown>; durationFrames: number; category: string }) {
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    setFrame(0);
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setFrame((value) => (value + 3) % Math.max(1, durationFrames)), 100);
    return () => window.clearInterval(timer);
  }, [componentId, durationFrames]);

  return <div className={`effect-showcase-stage demo-${category}`} dangerouslySetInnerHTML={{ __html: renderMotionComponentSvg({ componentId, props: defaultProps, frame, width: 640, height: 360 }) }} />;
}

function EffectsPanel({ artifact, currentFrame, onAddLayer, onInsertComplete, onResolved, onSelectLayer }: { artifact: VisualArtifact; currentFrame: number; onAddLayer: (layer: Record<string, unknown>) => Promise<boolean>; onInsertComplete: (layerId: string, nextFrame: number) => void; onResolved: (resolved: ResolvedArtifactClient) => void; onSelectLayer: (id: string) => void }) {
  const project = useEditorStore((state) => state.project);
  const [importResult, setImportResult] = useState("");
  const [remotionPath, setRemotionPath] = useState("");
  const [remotionStatus, setRemotionStatus] = useState("");
  const [remotionInspection, setRemotionInspection] = useState<RemotionInspectionClient | null>(null);
  const [remotionImporting, setRemotionImporting] = useState(false);
  const [aduPath, setAduPath] = useState("");
  const [aduTalkPath, setAduTalkPath] = useState("");
  const [aduBrief, setAduBrief] = useState("");
  const [aduStatus, setAduStatus] = useState("");
  const [aduBusy, setAduBusy] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogCategory, setCatalogCategory] = useState("all");
  const [catalogPreviewId, setCatalogPreviewId] = useState(MOTION_CATALOG[0]?.id ?? "");
  const motionPackageInputRef = useRef<HTMLInputElement>(null);
  const canvas = artifact.canvas;
  const fps = canvas?.fps ?? 30;
  const width = canvas?.width ?? 1080;
  const height = canvas?.height ?? 1920;
  const layout = width > height ? "landscape" : "portrait";
  const knownAssetIds = useMemo(() => new Set(project.assets.map((asset) => asset.id)), [project.assets]);
  const qualityIssues = useMemo(() => lintComposition(artifact, knownAssetIds), [artifact, knownAssetIds]);
  const [showQualityIssues, setShowQualityIssues] = useState(false);

  async function ignoreQualityIssue(rule: string, layerId?: string) {
    try {
      const next = await setArtifactQualityIssueIgnored(artifact.editRevision, qualityIssueKey({ rule, ...(layerId ? { layerId } : {}) }), true);
      onResolved(next);
      setImportResult("已忽略该项检查，决定已保存到工程。");
    } catch (error) {
      setImportResult(error instanceof Error ? error.message : "保存忽略决定失败");
    }
  }

  async function restoreQualityIssues() {
    let revision = artifact.editRevision;
    let latest: ResolvedArtifactClient | null = null;
    for (const issueKey of artifact.ignoredQualityIssues ?? []) {
      latest = await setArtifactQualityIssueIgnored(revision, issueKey, false);
      revision = latest.artifact.editRevision;
    }
    if (latest) onResolved(latest);
    setImportResult("已恢复所有被忽略的体检项。");
  }

  async function importMotionPackage(file: File) {
    try {
      const source = await file.text();
      const pkg = parseMotionPackage(source);
      const knownComponents = new Set(MOTION_CATALOG.map((item) => item.id));
      const unsupported = pkg.components.filter((item) => !knownComponents.has(item.id));
      if (unsupported.length) {
        throw new Error(`当前版本还不能执行包内源码；请使用已注册组件：${unsupported.slice(0, 3).map((item) => item.name).join("、")}${unsupported.length > 3 ? "…" : ""}`);
      }
      const registered = await registerMotionPackageVersion(artifact.editRevision, pkg.name, source);
      onResolved(registered.artifact);
      const layers = motionPackageToLayers(pkg, { width, height, fps }, registered.versionId);
      let imported = 0;
      for (const layer of layers) {
        if (await onAddLayer(layer)) imported += 1;
        else break;
      }
      setImportResult(imported === layers.length ? `已导入「${pkg.name}」：${imported} 个可编辑动效` : `导入中断：已写入 ${imported}/${layers.length} 个动效`);
    } catch (error) {
      setImportResult(error instanceof Error ? error.message : "动效包导入失败");
    } finally {
      if (motionPackageInputRef.current) motionPackageInputRef.current.value = "";
    }
  }

  async function restoreMotionPackage(versionId: string) {
    const version = artifact.motionPackageVersions?.find((item) => item.id === versionId);
    if (!version) return;
    try {
      const pkg = parseMotionPackage(version.payload);
      let revision = artifact.editRevision;
      let latest: ResolvedArtifactClient | null = null;
      const oldLayers = artifact.editableLayers.filter((layer) => !layer.deleted && layer.motionProps?._packageName === pkg.name);
      for (const layer of oldLayers) {
        latest = await deleteArtifactLayer(revision, layer.id);
        revision = latest.artifact.editRevision;
      }
      const layers = motionPackageToLayers(pkg, { width, height, fps }, version.id);
      for (const layer of layers) {
        latest = await addArtifactLayer(revision, layer);
        revision = latest.artifact.editRevision;
      }
      if (latest) onResolved(latest);
      setImportResult(`已恢复「${pkg.name}」版本 ${version.sourceHash.slice(0, 8)}，替换 ${oldLayers.length} 个旧图层。`);
    } catch (error) {
      setImportResult(error instanceof Error ? error.message : "动效包版本恢复失败");
    }
  }

  async function inspectRemotionSource() {
    if (!remotionPath.trim()) return;
    setRemotionStatus("正在静态检查 Remotion 工程…");
    try {
      const inspection = await inspectRemotionProject(remotionPath.trim());
      setRemotionInspection(inspection);
      const mode = inspection.level === "native" ? "可原生转译" : inspection.level === "hosted" ? "需隔离运行" : "建议转为媒体";
      setRemotionStatus(`${mode} · ${inspection.components.length || 1} 个组件 · ${inspection.nextStep}`);
    } catch (error) {
      setRemotionInspection(null);
      setRemotionStatus(error instanceof Error ? error.message : "Remotion 工程检查失败");
    }
  }

  async function checkAduRuntime() {
    setAduBusy(true); setAduStatus("正在检查阿杜 Skill 真实运行环境…");
    try {
      const result = await probeAduSkill();
      setAduStatus(result.available ? `已就绪 ${result.version ?? ""} · 竖屏 ${result.portraitGroups ?? 54} 组 · 横屏 ${result.landscapeGroups ?? 47} 组` : (result.error ?? "Skill 不可用"));
    } catch (error) { setAduStatus(error instanceof Error ? error.message : "Skill 检查失败"); }
    finally { setAduBusy(false); }
  }

  async function importAduSource() {
    if (!aduPath.trim()) return;
    setAduBusy(true); setAduStatus("正在保留源工程并接入时间线…");
    try {
      const result = await importAduProject(aduPath.trim());
      onResolved(result.artifact);
      setAduStatus(`${result.alreadyImported ? "该阿杜工程已经在时间线中" : "已导入阿杜动效工程"} · 源码版本 ${result.sourceHash.slice(0, 12)} · 可调时间/位置/尺寸/透明度`);
    } catch (error) { setAduStatus(error instanceof Error ? error.message : "阿杜动效工程导入失败"); }
    finally { setAduBusy(false); }
  }

  async function createAduMotion() {
    if (!aduBrief.trim() || !aduTalkPath.trim()) return;
    setAduBusy(true); setAduStatus("阿杜 Skill 正在自动规划、生成、渲染并回导…");
    try {
      const result = await generateAduProject({ brief: aduBrief.trim(), talkPath: aduTalkPath.trim(), layout });
      onResolved(result.artifact);
      setAduStatus(`已生成并回导 · 资产 ${result.assetId} · 源工程 ${result.sourceHash.slice(0, 12)}`);
    } catch (error) { setAduStatus(error instanceof Error ? error.message : "阿杜动效生成失败"); }
    finally { setAduBusy(false); }
  }

  async function importRemotionMedia() {
    const entryPoint = remotionInspection?.entryPoints[0];
    const compositionId = remotionInspection?.components[0]?.id;
    if (!entryPoint || !compositionId) return;
    setRemotionImporting(true);
    setRemotionStatus("正在由 Remotion 渲染并导入为可剪辑媒体…");
    try {
      const result = await importRemotionAsMedia(remotionPath.trim(), entryPoint, compositionId);
      onResolved(result.artifact);
      setRemotionStatus(`已导入 ${compositionId} · Media 级 · 可修改时间、位置、尺寸、透明度和特效`);
    } catch (error) {
      setRemotionStatus(error instanceof Error ? error.message : "Remotion 媒体导入失败");
    } finally {
      setRemotionImporting(false);
    }
  }

  async function importRemotionProtocol() {
    if (!remotionInspection?.protocolComponents.length) return;
    setRemotionImporting(true);
    setRemotionStatus("正在保存 TSX 源工程、参数 Schema 和时间线…");
    try {
      const result = await importRemotionNative(remotionPath.trim());
      onResolved(result.artifact);
      setRemotionStatus(`原生协议导入完成 · 新增 ${result.instanceCount} 个实例${result.alreadyImportedCount ? ` · 已跳过 ${result.alreadyImportedCount} 个重复实例` : ""}${result.skippedOutOfRangeCount ? ` · ${result.skippedOutOfRangeCount} 个超出当前画布时长未导入` : ""} · 源码版本 ${result.sourceHash}`);
    } catch (error) {
      setRemotionStatus(error instanceof Error ? error.message : "Remotion TSX 原生导入失败");
    } finally { setRemotionImporting(false); }
  }

  async function verifyRemotionNativeRuntime() {
    const componentId = remotionInspection?.protocolComponents[0]?.id;
    if (!componentId) return;
    setRemotionImporting(true); setRemotionStatus(`正在用 Remotion 真实运行时渲染 ${componentId}…`);
    try {
      const result = await renderRemotionNativePreview(remotionPath.trim(), componentId);
      setRemotionStatus(`原生 TSX 渲染验证通过 · ${result.componentId} · 已生成可预览资产 ${result.assetId}`);
    } catch (error) { setRemotionStatus(error instanceof Error ? error.message : "原生 TSX 渲染验证失败"); }
    finally { setRemotionImporting(false); }
  }

  async function exportRemotionProject() {
    try {
      const result = await exportRemotionRoundtrip();
      setRemotionStatus(`已导出AI可回编工程 · ${result.sourceCount} 个源码包 · ${result.instanceCount} 个实例 · ${result.exportDir}`);
    } catch (error) { setRemotionStatus(error instanceof Error ? error.message : "TSX 工程导出失败"); }
  }

  async function addCatalogComponent(componentId: string) {
    const item = MOTION_CATALOG.find((c) => c.id === componentId);
    if (!item) return;
    const isScene = item.source === "external-motion-pack";
    if (isScene && !item.layouts?.includes(layout)) {
      setImportResult(`当前${layout === "portrait" ? "竖屏" : "横屏"}画布不支持「${item.name}」`);
      return;
    }
    const componentHeight = Math.round(height * (["text", "brand"].includes(item.category) ? .22 : .5));
    const canvasDuration = artifact.canvas?.durationFrames ?? Math.round(fps * 30);
    const startFrame = Math.max(0, Math.min(currentFrame, canvasDuration - 1));
    const requestedDuration = item.durationFrames ?? Math.round(fps * 3);
    const durationFrames = Math.min(requestedDuration, canvasDuration - startFrame);
    if (durationFrames < Math.max(3, Math.round(fps * .5))) {
      setImportResult("播放头已接近工程末尾，请先把播放头移到有空余时长的位置再加入动效。");
      setTimeout(() => setImportResult(""), 4000);
      return;
    }
    const layerId = `motion-${componentId.replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase()}-${Date.now().toString(36)}`;
    const layer = {
      id: layerId,
      name: item.name,
      kind: "motion-component",
      text: typeof item.defaultProps.title === "string" ? item.defaultProps.title : item.name,
      startFrame,
      durationFrames,
      x: isScene ? 0 : Math.round(width * 0.15),
      y: isScene ? 0 : Math.round((height - componentHeight) / 2),
      width: isScene ? width : Math.round(width * 0.7),
      height: isScene ? height : componentHeight,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      componentId,
      motionProps: {
        ...item.defaultProps,
        ...(isScene ? {
          _sceneId: item.sceneId,
          _layout: layout,
          _sourceVersion: item.sourceVersion,
          _selection: item.selectionByLayout?.[layout],
          _status: item.statusByLayout?.[layout],
          _entryMode: item.entryMode,
          _requiresPrevious: item.requiresPrevious,
          _requiresNext: item.requiresNext,
        } : {}),
      },
      backgroundOpacity: isScene ? 0 : 0.82,
    };
    const ok = await onAddLayer(layer);
    if (ok) {
      setImportResult(`已在播放头位置添加「${item.name}」；播放头已移到片段末尾。`);
      onInsertComplete(layerId, Math.min(canvasDuration - 1, startFrame + durationFrames));
    }
    setTimeout(() => setImportResult(""), 3000);
  }

  async function arrangeCaptionsWithAI() {
    if (!project.captions.length) {
      setImportResult("请先在“素材”中导入 SRT 字幕。");
      return;
    }
    setImportResult("AI 正在理解字幕语义并编排动效…");
    const planned = await planSemanticCaptions(project.captions, fps).catch((error) => {
      setImportResult(error instanceof Error ? error.message : "AI 语义编排失败");
      return null;
    });
    if (!planned) return;
    const suggestions = planned.suggestions;
    if (!suggestions.length) {
      setImportResult("当前字幕未识别到适合自动编排的数据、步骤、对比、问题或金句。");
      return;
    }
    let imported = 0;
    for (const [index, suggestion] of suggestions.entries()) {
      const item = MOTION_CATALOG.find((entry) => entry.id === suggestion.componentId);
      if (!item) continue;
      const ok = await onAddLayer({
        id: `ai-caption-${suggestion.captionId.replace(/[^a-zA-Z0-9_-]/g, "-")}-${Date.now().toString(36)}-${index}`,
        name: `AI · ${item.name}`,
        kind: "motion-component",
        text: String(suggestion.props.title ?? item.name),
        startFrame: suggestion.startFrame,
        durationFrames: suggestion.durationFrames,
        x: Math.round(width * 0.12), y: Math.round(height * 0.16), width: Math.round(width * 0.76), height: Math.round(height * 0.2),
        rotation: 0, opacity: 1, visible: true, locked: false, componentId: item.id, backgroundOpacity: 0.82,
        motionProps: { ...item.defaultProps, ...suggestion.props, _aiReason: suggestion.reason, _aiConfidence: suggestion.confidence, _alternatives: suggestion.alternatives, _captionId: suggestion.captionId },
      });
      if (!ok) break;
      imported += 1;
    }
    setImportResult(`AI 语义编排完成：${planned.provider === "model" ? `模型 ${planned.model ?? "AI"}` : "本地规则引擎"} · 已添加 ${imported}/${suggestions.length} 个可编辑动效。${planned.warning ? ` ${planned.warning}` : ""}`);
  }

  // 按风格分组；场景目录与普通内置组件共用中立合同。
  const categories = useMemo(() => {
    const map = new Map<string, typeof MOTION_CATALOG>();
    const query = catalogSearch.trim().toLocaleLowerCase();
    for (const item of MOTION_CATALOG) {
      if (item.source === "external-motion-pack" && !item.layouts?.includes(layout)) continue;
      if (catalogCategory !== "all" && item.category !== catalogCategory) continue;
      if (query && !`${item.id} ${item.name} ${item.description} ${item.category}`.toLocaleLowerCase().includes(query)) continue;
      const list = map.get(item.category) ?? [];
      list.push(item);
      map.set(item.category, list);
    }
    return Array.from(map.entries());
  }, [catalogCategory, catalogSearch, layout]);

  const categoryLabels: Record<string, string> = {
    text: "文字动效",
    metric: "数据动效",
    chart: "图表动效",
    structure: "结构动效",
    brand: "品牌动效",
    "01-A": "原片节奏", "01-B": "连续形变", "01-C": "纵深舞台", "01-D": "杂志分屏", "01-E": "节拍字效",
    "02-A": "纸面天平", "02-B": "纸面聚合", "03-A": "多屏展陈", "04-A": "仪器台演示", "05-A": "角色与物件接力", "06-A": "活力色彩",
  };

  const visibleSceneCount = MOTION_CATALOG.filter((item) => item.source === "external-motion-pack" && item.layouts?.includes(layout)).length;
  const visibleCatalogItems = categories.flatMap(([, items]) => items);
  const catalogCategoryOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const item of MOTION_CATALOG) {
      if (item.source === "external-motion-pack" && !item.layouts?.includes(layout)) continue;
      seen.add(item.category);
    }
    return [...seen];
  }, [layout]);
  const previewItem = visibleCatalogItems.find((item) => item.id === catalogPreviewId) ?? visibleCatalogItems[0] ?? MOTION_CATALOG[0];

  useEffect(() => {
    if (previewItem && previewItem.id !== catalogPreviewId) setCatalogPreviewId(previewItem.id);
  }, [catalogPreviewId, previewItem]);

  return (
    <div className="resource-section effects-panel">
      <div className="resource-section-header">
        <span>智能动效场景</span>
        <small>{visibleSceneCount} 个 · {layout === "portrait" ? "竖屏" : "横屏"}</small>
      </div>
      <details className="effect-advanced-tools">
      <summary>导入工程与 AI 编排</summary>
      <button className={`composition-check ${qualityIssues.length ? "has-issues" : "ok"}`} onClick={() => setShowQualityIssues((value) => !value)} type="button">
        <Check size={14} /><span><strong>工程体检</strong><small>{qualityIssues.length ? `${qualityIssues.length} 项需要处理` : "当前未发现阻断问题"}</small></span>
      </button>
      {showQualityIssues ? <div className="quality-issue-list">
        {qualityIssues.length ? qualityIssues.map((issue) => <div className={`quality-issue ${issue.level}`} key={qualityIssueKey(issue)}>
          <span><strong>{issue.level === "error" ? "必修" : "建议"}</strong><small>{issue.message}</small></span>
          {issue.layerId ? <button onClick={() => onSelectLayer(issue.layerId!)} type="button">定位</button> : null}
          <button onClick={() => void ignoreQualityIssue(issue.rule, issue.layerId)} type="button">忽略并记住</button>
        </div>) : <small>工程体检通过。</small>}
        {(artifact.ignoredQualityIssues?.length ?? 0) > 0 ? <button className="quality-restore" onClick={() => void restoreQualityIssues()} type="button">恢复 {artifact.ignoredQualityIssues?.length ?? 0} 项已忽略检查</button> : null}
      </div> : null}
      <input
        accept=".json,.kanvis-motion.json,application/json"
        aria-label="选择 AI 动效包"
        hidden
        onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void importMotionPackage(file); }}
        ref={motionPackageInputRef}
        type="file"
      />
      <button className="effect-package-import" onClick={() => motionPackageInputRef.current?.click()} type="button">
        <Upload size={13} />
        <span><strong>导入 AI 动效包</strong><small>安全 JSON · 导入后可改时间、位置和参数</small></span>
      </button>
      <button className="effect-package-import semantic-arrange-button" onClick={() => void arrangeCaptionsWithAI()} type="button">
        <Wand2 size={13} />
        <span><strong>AI 语义字幕编排</strong><small>分析 {project.captions.length} 条字幕 · 自动生成可编辑动效时间线</small></span>
      </button>
      {(artifact.motionPackageVersions?.length ?? 0) > 0 ? <div className="motion-version-history">
        <div className="resource-section-header"><span>动效包版本</span><small>{artifact.motionPackageVersions?.length ?? 0} 版</small></div>
        {[...(artifact.motionPackageVersions ?? [])].reverse().map((version) => <div className="motion-version-row" key={version.id}>
          <span><strong>{version.name}</strong><small>{version.sourceHash.slice(0, 8)} · {new Date(version.importedAt).toLocaleString()}</small></span>
          <button onClick={() => void restoreMotionPackage(version.id)} type="button">恢复此版</button>
        </div>)}
      </div> : null}
      <div className="remotion-inspector">
        <strong>接入 Remotion 工程</strong>
        <small>先只读检查；确认后可调用该工程自带的 Remotion 渲染器，以 Media 级导入当前时间线。</small>
        <div>
          <input aria-label="Remotion 工程目录" onChange={(event) => setRemotionPath(event.target.value)} placeholder="粘贴 Remotion 工程目录" value={remotionPath} />
          <button disabled={!remotionPath.trim() || isMcpSession()} onClick={() => void inspectRemotionSource()} type="button">检查</button>
        </div>
        {remotionInspection?.protocolComponents.length ? <button disabled={remotionImporting} onClick={() => void importRemotionProtocol()} type="button">{remotionImporting ? "导入中…" : `原生导入 ${remotionInspection.protocolComponents.length} 个 TSX 组件`}</button> : null}
        {remotionInspection?.protocolComponents.some((component) => component.sourceFile) ? <button disabled={remotionImporting} onClick={() => void verifyRemotionNativeRuntime()} type="button">原生 TSX 真实渲染验证</button> : null}
        {remotionInspection?.entryPoints.length && remotionInspection.components.length ? <button disabled={remotionImporting} onClick={() => void importRemotionMedia()} type="button">{remotionImporting ? "渲染导入中…" : `压平为视频（可选）· ${remotionInspection.components[0]?.id}`}</button> : null}
        {artifact.editableLayers.some((layer) => !layer.deleted && layer.motionProps?._runtime === "remotion-tsx") ? <button disabled={remotionImporting} onClick={() => void exportRemotionProject()} type="button">导出AI可回编 TSX 工程</button> : null}
        {remotionStatus ? <small className="remotion-inspector-status">{remotionStatus}</small> : null}
      </div>
      <div className="remotion-inspector adu-inspector">
        <strong>AI 动效 Skill</strong>
        <small>直接调用本地动效 Skill，保留 HTML/CSS/SVG 源工程；也可导入已生成的工程继续微调。</small>
        <button disabled={aduBusy || isMcpSession()} onClick={() => void checkAduRuntime()} type="button">检查 Skill 环境</button>
        <div><input aria-label="AI 动效工程目录" onChange={(event) => setAduPath(event.target.value)} placeholder="粘贴已生成的动效工程目录" value={aduPath} /><button disabled={aduBusy || !aduPath.trim()} onClick={() => void importAduSource()} type="button">导入源工程</button></div>
        <textarea aria-label="AI 动效需求" onChange={(event) => setAduBrief(event.target.value)} placeholder="输入动效需求、风格与节奏…" rows={3} value={aduBrief} />
        <input aria-label="口播视频路径" onChange={(event) => setAduTalkPath(event.target.value)} placeholder="口播视频本地路径" value={aduTalkPath} />
        <button disabled={aduBusy || !aduBrief.trim() || !aduTalkPath.trim()} onClick={() => void createAduMotion()} type="button">{aduBusy ? "处理中…" : "生成、渲染并回导"}</button>
        {aduStatus ? <small className="remotion-inspector-status">{aduStatus}</small> : null}
      </div>
      {importResult ? <div className="effect-import-result">{importResult}</div> : null}
      <div className="effect-import-hint">
        <small>目录版本 {MOTION_SCENE_PACK_VERSION}。独立场景可直接使用；组合场景会保留前后接续约束。</small>
      </div>

      </details>
      <details className="overlay-editing-collections">
        <summary>按剪辑用途浏览</summary>
      <section aria-label="按剪辑任务选择特效组件">
        <div className="resource-section-header">
          <span>按剪辑任务选组件</span>
          <small>可编辑原生组件</small>
        </div>
        <p>先按用途选卡，再在上方预览；加入后可在时间线、画布和属性面板继续编辑。</p>
        <div className="overlay-editing-collection-list">
          {OVERLAY_EDITING_COLLECTIONS.map((collection) => {
            const items = collection.componentIds
              .map((componentId) => MOTION_CATALOG.find((item) => item.id === componentId))
              .filter((item): item is (typeof MOTION_CATALOG)[number] => Boolean(item));
            if (!items.length) return null;
            return <section className="overlay-editing-collection" key={collection.label}>
              <header><strong>{collection.label}</strong><small>{collection.description}</small></header>
              <div>
                {items.map((item) => <button
                  aria-label={`预览 ${item.name}`}
                  className={previewItem?.id === item.id ? "is-selected" : ""}
                  key={item.id}
                  onClick={() => { setCatalogSearch(""); setCatalogCategory("all"); setCatalogPreviewId(item.id); }}
                  type="button"
                >
                  <span dangerouslySetInnerHTML={{ __html: renderMotionComponentSvg({ componentId: item.id, props: item.defaultProps, frame: 18, width: 180, height: 90 }) }} />
                  <b>{item.name}</b>
                </button>)}
              </div>
            </section>;
          })}
        </div>
      </section>

      </details>
      <div className="library-head">
        <label className="library-search">
          <Search size={14} />
          <input aria-label="搜索动效组件" onChange={(event) => setCatalogSearch(event.target.value)} placeholder={`搜索 ${visibleCatalogItems.length} 个特效`} value={catalogSearch} />
        </label>
        <div className="library-chips" role="tablist" aria-label="筛选动效分类">
          <button className={catalogCategory === "all" ? "is-on" : ""} onClick={() => setCatalogCategory("all")} type="button">全部</button>
          {catalogCategoryOptions.map((category) => <button className={catalogCategory === category ? "is-on" : ""} key={category} onClick={() => setCatalogCategory(category)} type="button">{categoryLabels[category] ?? category}</button>)}
        </div>
      </div>
      {importResult ? <p className="library-toast">{importResult}</p> : null}
      <div className="effects-catalog">
        {!categories.length ? <small className="effect-catalog-empty">没有匹配的动效。</small> : null}
        {categories.map(([category, items]) => (
          <section className="library-group" key={category}>
            <div className="library-group-label"><span>{categoryLabels[category] ?? category}</span><small>{items.length}</small></div>
            <div className="library-list">
              {items.map((item) => {
                const group = categoryLabels[item.category] ?? item.category;
                const title = item.name.startsWith(`${group} · `) ? item.name.slice(group.length + 3) : item.name;
                const seconds = ((item.durationFrames ?? 90) / 30).toFixed(1).replace(/\.0$/, "");
                return <div className="library-row is-effect" key={item.id} title={item.description}>
                  <span className="library-copy"><strong>{title}</strong><small>{seconds} 秒</small></span>
                  <button aria-label={`加入 ${item.name}`} className="library-add" onClick={() => void addCatalogComponent(item.id)} type="button"><Plus size={14} /><span>添加</span></button>
                </div>;
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function TemplatesPanel({ artifact, onAddLayer }: { artifact: VisualArtifact; onAddLayer: (layer: Record<string, unknown>) => Promise<boolean> }) {
  const pushToast = useEditorStore((state) => state.pushToast);
  const canvas = artifact.canvas ?? { width: 1080, height: 1920, fps: 30, durationFrames: 900 };
  const [flagshipPreviewId, setFlagshipPreviewId] = useState(FLAGSHIP_50_LENSES[0]?.id ?? "DollyZoom");
  const previewLens = FLAGSHIP_50_LENSES.find((lens) => lens.id === flagshipPreviewId) ?? FLAGSHIP_50_LENSES[0];
  const previewCatalogItem = previewLens ? MOTION_CATALOG.find((item) => item.id === previewLens.id) : undefined;
  const comboTemplates = [
    { id: "flagship-all", name: "🔥 七大类旗舰运镜全览", description: "人物身后大字 + 无限画布 + 急推高亮 + 3D翻牌 + 印章微震 + 液态玻璃 + 路径流", components: ["TextBehindSubject", "SpatialCamera", "PunchZoomHighlight", "CardFlip3D", "StampSlamShake", "LiquidGlassCard", "TrimPathFlow"] },
    { id: "flagship-camera", name: "🎬 运镜与空间转场套件", description: "无限画布运镜 + 重点急推高亮 + 甩镜动态模糊", components: ["SpatialCamera", "PunchZoomHighlight", "WhipPanBlur"] },
    { id: "flagship-glass", name: "✨ 人物合成与液态玻璃", description: "人物身后大字 + 聚光压暗聚焦 + 液态玻璃指标卡", components: ["TextBehindSubject", "SpotlightDim", "LiquidGlassCard"] },
    { id: "flagship-impact", name: "💥 反转揭晓与冲击节奏", description: "3D双面翻牌 + 印章砸下微震 + 荧光笔划过高亮", components: ["CardFlip3D", "StampSlamShake", "HighlighterSwipe"] },
    { id: "flagship-flow", name: "🧩 教程框选与路径流程", description: "截图局部框选 + 路径描绘数据流 + 白纸反差卡 + UI拟音轨", components: ["ScreenZoomCallout", "TrimPathFlow", "PaperContrastCard", "SfxBeatTrack"] },
    { id: "knowledge", name: "知识口播", description: "章节标题 + 核心数字 + 金句收尾", components: ["TitleReveal", "MetricFocus", "QuoteLockup"] },
    { id: "business", name: "商业分析", description: "人物条 + 左右对比 + 要点列表", components: ["LowerThird", "CompareSplit", "BulletStack"] },
    { id: "fast", name: "高能快剪", description: "关键词 + 计数器 + CTA", components: ["KeywordBurst", "CounterTicker", "EndLockup"] },
    { id: "tutorial", name: "教程步骤", description: "章节编号 + 三步流程 + 要点归纳", components: ["ChapterMarker", "StepFlow", "BulletStack"] },
    { id: "interview", name: "人物访谈", description: "人物条 + 字幕高亮 + 金句定格", components: ["LowerThird", "CaptionHighlight", "QuoteLockup"] },
    { id: "data", name: "数据解读", description: "核心指标 + 滚动计数 + 对比结论", components: ["MetricFocus", "CounterTicker", "CompareSplit"] },
    { id: "case", name: "案例拆解", description: "章节揭示 + 对比 + 结论金句", components: ["TitleReveal", "CompareSplit", "QuoteLockup"] },
    { id: "list", name: "清单口播", description: "关键词 + 要点列表 + 结尾卡", components: ["KeywordBurst", "BulletStack", "EndLockup"] },
    { id: "course", name: "课程导航", description: "章节标记 + 标题 + 步骤流", components: ["ChapterMarker", "TitleReveal", "StepFlow"] },
    { id: "quote", name: "金句节奏", description: "关键词 + 金句 + 收束 CTA", components: ["KeywordBurst", "QuoteLockup", "EndLockup"] },
    { id: "metric", name: "指标播报", description: "核心数字 + 计数器 + 要点", components: ["MetricFocus", "CounterTicker", "BulletStack"] },
    { id: "contrast", name: "观点对冲", description: "标题 + 左右对比 + 结论", components: ["TitleReveal", "CompareSplit", "EndLockup"] },
    { id: "caption", name: "字幕强调", description: "人物条 + 口播高亮 + 关键词", components: ["LowerThird", "CaptionHighlight", "KeywordBurst"] },
  ];

  async function addSingleTemplate(componentId: string, label: string) {
    const item = MOTION_CATALOG.find((entry) => entry.id === componentId);
    if (!item) {
      pushToast(`未找到模板组件：${componentId}`, "error");
      return;
    }
    const duration = item.durationFrames ?? canvas.fps * 3;
    const startFrame = Math.min(artifact.editableLayers.filter((layer) => !layer.deleted).length * Math.round(canvas.fps * 1.5), Math.max(0, canvas.durationFrames - duration));
    const isLandscape = canvas.width > canvas.height;
    const boxW = isLandscape ? (componentId === "TextBehindSubject" ? 1360 : 780) : Math.round(canvas.width * .76);
    const boxH = isLandscape ? (componentId === "TextBehindSubject" ? 320 : 340) : Math.round(canvas.height * .16);
    const boxX = isLandscape ? (componentId === "TextBehindSubject" ? 280 : 70) : Math.round(canvas.width * .12);
    const boxY = isLandscape ? (componentId === "TextBehindSubject" ? 70 : 180) : Math.round(canvas.height * .18);
    const motionProps = {
      ...item.defaultProps,
      ...(FLAGSHIP_50_LENSES.find((lens) => lens.id === componentId)?.props ?? {}),
    };
    const ok = await onAddLayer({
      id: `template-flagship-${componentId.toLowerCase()}-${Date.now().toString(36)}`,
      name: item.name,
      kind: "motion-component",
      text: String(motionProps.title ?? item.name),
      startFrame,
      durationFrames: Math.min(duration, canvas.durationFrames - startFrame),
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      componentId,
      motionProps,
      backgroundOpacity: .9,
    });
    pushToast(ok ? `已加入可编辑模板：${label}` : `加入失败：${label}`, ok ? "success" : "error");
  }

  async function applyTemplate(template: typeof comboTemplates[number]) {
    let added = 0;
    for (const [index, componentId] of template.components.entries()) {
      const item = MOTION_CATALOG.find((entry) => entry.id === componentId);
      if (!item) continue;
      const duration = item.durationFrames ?? canvas.fps * 3;
      const startFrame = Math.min(index * canvas.fps * 4, Math.max(0, canvas.durationFrames - duration));
      const isLandscape = canvas.width > canvas.height;
      const boxW = isLandscape ? (componentId === "TextBehindSubject" ? 1360 : 780) : Math.round(canvas.width * .76);
      const boxH = isLandscape ? (componentId === "TextBehindSubject" ? 320 : 340) : Math.round(canvas.height * .16);
      const boxX = isLandscape ? (componentId === "TextBehindSubject" ? 280 : (index % 2 === 0 ? 70 : 1070)) : Math.round(canvas.width * .12);
      const boxY = isLandscape ? (componentId === "TextBehindSubject" ? 70 : 160 + (index % 2) * 40) : Math.round(canvas.height * (.14 + index * .2));
      const ok = await onAddLayer({
        id: `template-${template.id}-${componentId.toLowerCase()}-${Date.now().toString(36)}-${index}`,
        name: item.name, kind: "motion-component", text: String(item.defaultProps.title ?? item.name),
        startFrame, durationFrames: Math.min(duration, canvas.durationFrames - startFrame),
        x: boxX, y: boxY,
        width: boxW, height: boxH,
        rotation: 0, opacity: 1, visible: true, locked: false, componentId,
        motionProps: item.defaultProps, backgroundOpacity: .9,
      });
      if (!ok) break;
      added += 1;
    }
    pushToast(added === template.components.length ? `已应用模板：${template.name}` : `模板已添加 ${added}/${template.components.length} 个组件`, added ? "success" : "error");
  }

  return (
    <div className="resource-section template-library">
      <div className="resource-section-header"><span>官方 50 模板</span><small>{FLAGSHIP_50_LENSES.length} 个 · 代码化可拖拽</small></div>
      <p className="template-library-lead">七大类口播高级镜头均可预览并一键铺到时间线，加入后仍可在画布/属性面板继续编辑。</p>
      {previewLens && previewCatalogItem ? <section className="effect-showcase" aria-label="旗舰模板预览">
        <MotionShowcaseStage category={previewCatalogItem.category} componentId={previewLens.id} defaultProps={{ ...previewCatalogItem.defaultProps, ...previewLens.props }} durationFrames={previewCatalogItem.durationFrames ?? 90} />
        <div className="effect-showcase-heading">
          <strong>{previewLens.num}. {previewLens.name}</strong>
          <span className="effect-showcase-badge">{previewLens.en}</span>
        </div>
        <p>{previewLens.desc}</p>
        <button className="effect-showcase-add" onClick={() => void addSingleTemplate(previewLens.id, previewLens.name)} type="button">＋ 加入当前时间线</button>
      </section> : null}
      <div className="flagship-template-groups">
        {FLAGSHIP_50_MOTION_GROUPS.map((group) => (
          <section className="flagship-template-group" key={group.key} aria-label={group.label}>
            <header><strong>{group.label}</strong><small>{group.lenses.length} 个</small></header>
            <div className="flagship-template-grid">
              {group.lenses.map((lens) => {
                const item = MOTION_CATALOG.find((entry) => entry.id === lens.id);
                return (
                  <article className={flagshipPreviewId === lens.id ? "is-selected" : ""} key={lens.id}>
                    <button
                      aria-label={`预览 ${lens.name}`}
                      className="flagship-template-preview"
                      onClick={() => setFlagshipPreviewId(lens.id)}
                      type="button"
                    >
                      <span dangerouslySetInnerHTML={{ __html: renderMotionComponentSvg({ componentId: lens.id, props: { ...(item?.defaultProps ?? {}), ...lens.props }, frame: 18, width: 180, height: 90 }) }} />
                      <b>{lens.num}. {lens.name}</b>
                      <small>{lens.en}</small>
                    </button>
                    <button aria-label={`加入 ${lens.name}`} onClick={() => void addSingleTemplate(lens.id, lens.name)} type="button">＋</button>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <div className="resource-section-header"><span>风格组合模板</span><small>{comboTemplates.length} 套</small></div>
      <div className="template-list">
        {comboTemplates.map((template) => <button key={template.id} onClick={() => void applyTemplate(template)} type="button">
          <span><Wand2 size={16} /></span><div><strong>{template.name}</strong><small>{template.description}</small></div><b>应用</b>
        </button>)}
      </div>
    </div>
  );
}

function LayersPanel({ artifact, selectedLayerId, onSelect, onCommit }: {
  artifact: VisualArtifact;
  selectedLayerId: string;
  onSelect: (id: string) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
}) {
  const trackControls = useEditorStore((store) => store.trackControls);
  const setTrackControl = useEditorStore((store) => store.setTrackControl);
  const visibleLayers = artifact.editableLayers.filter((layer) => !layer.deleted);

  return (
    <div className="resource-section resource-layers">
      <div className="resource-section-header"><span>图层列表</span><small>{visibleLayers.length} 个图层</small></div>
      {visibleLayers.map((layer) => {
        const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
        const own = trackControls[layer.id] ?? { muted: false, hidden: false, solo: false, kind: layer.kind === "audio" ? "audio" as const : "visual" as const };
        const isHidden = resolved.hidden;
        return (
          <div
            className={`resource-layer-item ${layer.id === selectedLayerId ? "active" : ""}`}
            key={layer.id}
            onClick={() => onSelect(layer.id)}
            role="button"
            tabIndex={0}
          >
            <span className="layer-kind-badge" data-kind={layer.kind}>{layer.kind}</span>
            <span className="layer-name">{layer.name ?? layer.id}</span>
            <div className="layer-quick-controls">
              <button
                aria-label={isHidden ? "显示" : "隐藏"}
                className={`layer-ctrl-btn ${isHidden ? "active" : ""}`}
                // B4 修复:用 own.hidden（用户显式意图）而不是 isHidden（合并值），避免眼睛卡死
                onClick={(e) => { e.stopPropagation(); setTrackControl(layer.id, "hidden", !own.hidden, layer.kind); }}
                type="button"
              >{isHidden ? "🚫" : "👁"}</button>
              <button
                aria-label={layer.locked ? "解锁" : "锁定"}
                className={`layer-ctrl-btn ${layer.locked ? "active" : ""}`}
                onClick={(e) => { e.stopPropagation(); void onCommit(layer.id, { locked: !layer.locked }); }}
                type="button"
              >{layer.locked ? "🔒" : "🔓"}</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ProjectInspector({ artifact, hasStaleOutput }: { artifact: VisualArtifact; hasStaleOutput: boolean }) {
  return (
    <div className="inspector-project">
      <div className="inspector-section">
        <div className="inspector-section-title">项目信息</div>
        <div className="inspector-row"><span>制作流程</span><strong>{artifact.workflowId}</strong></div>
        <div className="inspector-row"><span>制作模式</span><strong>{modeLabels[artifact.mode]}</strong></div>
        <div className="inspector-row"><span>源 revision</span><strong>{artifact.sourceRevision}</strong></div>
        <div className="inspector-row"><span>编辑 revision</span><strong>{artifact.editRevision}</strong></div>
        <div className="inspector-row"><span>Composition</span><strong>{artifact.compositionId ?? "未声明"}</strong></div>
        <div className="inspector-row"><span>引擎</span><strong>{artifact.engine}</strong></div>
      </div>
      <div className="inspector-section">
        <div className="inspector-section-title">{hasStaleOutput ? "上次导出（当前修改尚未导出）" : "输出文件"}</div>
        {artifact.outputs.length ? artifact.outputs.map((output, index) => (
          <div className="inspector-row" key={`${output.kind}-${index}`}>
            <span>{output.kind === "captions" ? <Captions size={12} /> : output.kind === "video" ? <FileVideo size={12} /> : <Folder size={12} />}{output.kind}</span>
            <strong>{output.relativePath.split(/[\\/]/).at(-1)}</strong>
          </div>
        )) : <p className="inspector-empty-text">还没有输出文件</p>}
      </div>
    </div>
  );
}

function HistoryPanel({ artifact }: { artifact: VisualArtifact }) {
  return (
    <div className="inspector-history">
      <div className="inspector-section">
        <div className="inspector-section-title">历史记录<small>{artifact.history.length + artifact.redoStack.length} 步</small></div>
        <ol className="artifact-history-list">
          {artifact.history.slice().reverse().map((entry, index) => (
            <li key={entry.id} className="artifact-history-item">
              <span className="history-revision">r{artifact.editRevision - index}</span>
              <span className="history-label">{entry.kind === "parameter" ? `参数修改 · ${entry.parameterId}` : entry.kind === "layer" ? `图层修改 · ${entry.layerId}` : entry.kind === "split-layer" ? `分割图层 · ${entry.layerId}` : entry.kind === "add-layer" ? `新增图层 · ${entry.layer.id}` : entry.kind === "batch" ? `AI 批量事务 · ${entry.label ?? `${entry.edits.length} 项修改`}` : `删除图层 · ${entry.layerId}`}</span>
              <small>{new Date(entry.createdAt).toLocaleTimeString()}</small>
            </li>
          ))}
          {artifact.redoStack.map((entry) => (
            <li key={entry.id} className="artifact-history-item redo">
              <span className="history-label">{entry.kind === "parameter" ? `参数修改 · ${entry.parameterId}` : entry.kind === "layer" ? `图层修改 · ${entry.layerId}` : entry.kind === "split-layer" ? `分割图层 · ${entry.layerId}` : entry.kind === "add-layer" ? `新增图层 · ${entry.layer.id}` : entry.kind === "batch" ? `AI 批量事务 · ${entry.label ?? `${entry.edits.length} 项修改`}` : `删除图层 · ${entry.layerId}`}（已撤销）</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function ParameterControl({ parameter, onCommit }: { parameter: EditableParameter; onCommit: (value: EditableParameterValue) => void }) {
  // 防御性检查：避免 parameter 为 undefined 时崩溃
  if (!parameter) return null;
  const [value, setValue] = useState<EditableParameterValue>(parameter.value);
  const latestValue = useRef<EditableParameterValue>(parameter.value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { setValue(parameter.value); latestValue.current = parameter.value; }, [parameter.value]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const setDraft = (next: EditableParameterValue) => { latestValue.current = next; setValue(next); };
  const scheduleTextCommit = (next: string) => { setDraft(next); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { timer.current = null; onCommit(next); }, 400); };
  const flushTextCommit = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; onCommit(latestValue.current); };
  return <div className="artifact-parameter-control"><label htmlFor={`parameter-${parameter.id}`}><span>{parameter.label}</span><small>{parameter.type}</small></label>{parameter.description ? <p>{parameter.description}</p> : null}{parameter.type === "text" ? <textarea id={`parameter-${parameter.id}`} maxLength={parameter.maxLength} onBlur={flushTextCommit} onChange={(event) => scheduleTextCommit(event.target.value)} value={String(value)} /> : parameter.type === "number" ? <div className="artifact-range"><input id={`parameter-${parameter.id}`} max={parameter.max} min={parameter.min} onChange={(event) => setDraft(Number(event.target.value))} onPointerUp={() => onCommit(latestValue.current)} step={parameter.step} type="range" value={Number(value)} /><output>{Number(value)}</output></div> : parameter.type === "boolean" ? <label className="artifact-switch"><input checked={Boolean(value)} id={`parameter-${parameter.id}`} onChange={(event) => { setDraft(event.target.checked); onCommit(event.target.checked); }} type="checkbox" /><span />{Boolean(value) ? "开启" : "关闭"}</label> : parameter.type === "select" ? <select id={`parameter-${parameter.id}`} onChange={(event) => { setDraft(event.target.value); onCommit(event.target.value); }} value={String(value)}>{parameter.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <div className="path-input"><Folder size={14} /><input id={`parameter-${parameter.id}`} onBlur={() => onCommit(value)} onChange={(event) => setDraft(event.target.value || null)} placeholder="选择项目内素材" value={typeof value === "string" ? value : ""} /></div>}</div>;
}
