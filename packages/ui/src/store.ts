import {
  applyProjectOperations,
  createVisualHyperProject,
  redoProject as redoLocalProject,
  undoProject as undoLocalProject,
  type ProjectOperation,
  type VisualHyperProject,
} from "@visualhyper/core";
import { create } from "zustand";

import * as api from "./api";

type PanelMode = "wizard" | "editor";
type ConnectionState = "connecting" | "connected" | "demo" | "error";

const isEmbedMode = () => typeof window !== "undefined" && Boolean(window.__VISUALHYPER_MCP_WIDGET__);
export { isEmbedMode };

/**
 * 轨道控件状态：mute（静音）/ hide（隐藏）/ solo（独奏）/ kind（所属桶）
 * 这是 UI 层的瞬态状态，不持久化到 artifact。
 * - muted: 音频轨道静音（影响预览播放与渲染）
 * - hidden: 视频轨道隐藏（影响预览显示与渲染）
 * - solo: 独奏该轨道（其他同桶轨道自动 mute/hide）
 * - kind: 桶标记，audio 走 mute，visual 走 hide；两桶 solo 互不影响
 *
 * 设计原则：solo 是 UI 派生态，存储时只存用户的显式 toggle；
 * 实际生效的 muted/hidden 由 solo 与显式 toggle 合并计算。
 */
export type TrackControlsState = {
  muted: boolean;
  hidden: boolean;
  solo: boolean;
  /** 该轨道所属桶：audio 走 mute，visual 走 hide。两桶 solo 互不影响。 */
  kind: "audio" | "visual";
};

export type TrackControlsMap = Record<string, TrackControlsState>;

/** audio 桶：只有 audio 类型的层参与 mute solo */
function isAudioKind(kind: string): boolean {
  return kind === "audio";
}

/**
 * 计算某个轨道实际生效的控件状态（合并 solo 语义）。
 * - 同类桶内有任一 solo=true 时，非 solo 的同类桶轨道视为 muted/hidden。
 * - audio 桶与 visual 桶相互独立（音频 solo 不会让视频轨道被隐藏，反之亦然）。
 * - own 的 hidden/muted 必须始终尊重（除非被同类桶的 solo 压制）。
 */
export function resolveTrackControls(
  layerId: string,
  layerKind: string,
  controls: TrackControlsMap,
): { muted: boolean; hidden: boolean } {
  const own = controls[layerId] ?? {
    muted: false,
    hidden: false,
    solo: false,
    kind: isAudioKind(layerKind) ? "audio" : "visual",
  };
  const ownKind = own.kind ?? (isAudioKind(layerKind) ? "audio" : "visual");
  // 同类桶内是否有别的轨道处于 solo:kind 一致且 solo=true
  const sameKindSoloActive = Object.entries(controls).some(([id, state]) => {
    if (!state.solo || id === layerId) return false;
    const otherKind = state.kind ?? (isAudioKind(layerKind) ? "audio" : "visual");
    return otherKind === ownKind;
  });
  if (!sameKindSoloActive) return { muted: own.muted, hidden: own.hidden };
  const isOwnSolo = own.solo;
  if (ownKind === "audio") {
    return { muted: isOwnSolo ? own.muted : true, hidden: own.hidden };
  }
  return { muted: own.muted, hidden: isOwnSolo ? own.hidden : true };
}

export function projectSyncSignature(project: VisualHyperProject): string {
  const jobs = project.jobs.map((job) => [
    job.id,
    job.type,
    job.status,
    job.progress,
    job.message,
  ].join(":"));
  return `${project.revision}|${jobs.join("|")}`;
}

/** Left panel resource tabs — JianYing + AI IDE style: 素材/特效/模板/图层/代码流/AI */
type ResourceTab = "media" | "effects" | "templates" | "layers" | "code" | "ai";

/** Right panel inspector mode — context-sensitive */
type InspectorMode = "layer" | "project" | "history";

// ── Timeline-only state (spec 4.5 v1.1) ──────────────────────────────
// 注意：这些字段与现有 `zoom`（预览画布 0.6-2 缩放）语义不同，不可合并。
// timelineZoom：时间线轨道水平缩放（0.35-5），独立于预览画布 zoom。
// timelineHeight / trackHeaderWidth 走 localStorage 持久化，刷新后保留。
const TIMELINE_ZOOM_MIN = 0.35;
const TIMELINE_ZOOM_MAX = 5;
const TIMELINE_HEIGHT_MIN = 180;
const TIMELINE_HEIGHT_MAX = 500;
const TRACK_HEADER_WIDTH_MIN = 80;
const TRACK_HEADER_WIDTH_MAX = 240;
const STORAGE_KEY = "kanvis:timeline-layout";

type PersistedTimelineLayout = {
  timelineHeight: number;
  trackHeaderWidth: number;
};

function loadPersistedLayout(): PersistedTimelineLayout {
  if (typeof window === "undefined") return { timelineHeight: 280, trackHeaderWidth: 180 };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { timelineHeight: 280, trackHeaderWidth: 180 };
    const parsed = JSON.parse(raw) as Partial<PersistedTimelineLayout>;
    return {
      timelineHeight: typeof parsed.timelineHeight === "number"
        ? Math.min(TIMELINE_HEIGHT_MAX, Math.max(TIMELINE_HEIGHT_MIN, parsed.timelineHeight))
        : 280,
      trackHeaderWidth: typeof parsed.trackHeaderWidth === "number"
        ? Math.min(TRACK_HEADER_WIDTH_MAX, Math.max(TRACK_HEADER_WIDTH_MIN, parsed.trackHeaderWidth))
        : 180,
    };
  } catch {
    return { timelineHeight: 280, trackHeaderWidth: 180 };
  }
}

function savePersistedLayout(layout: PersistedTimelineLayout) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // 隐私模式 / 配额满 / 不可写时静默失败，布局仅本会话有效
  }
}

type EditorState = {
  project: VisualHyperProject;
  mode: PanelMode;
  connection: ConnectionState;
  connectionMessage: string;
  selectedSceneId: string;
  selectedElementId: string;
  playheadMs: number;
  zoom: number;
  isPlaying: boolean;
  /** Legacy tab for wizard mode compatibility */
  leftTab: "assets" | "scenes" | "text";
  /** New resource panel tab for editor mode */
  resourceTab: ResourceTab;
  /** Right panel inspector mode */
  inspectorMode: InspectorMode;
  /** Panel visibility toggles */
  leftPanelVisible: boolean;
  rightPanelVisible: boolean;
  /** AI panel state */
  aiPanelOpen: boolean;
  aiMessages: Array<{ id: string; role: "user" | "assistant"; text: string; timestamp: number; status?: "success" | "error" | "info" }>;
  /** Toast notifications for operation feedback */
  toasts: Array<{ id: string; text: string; status: "success" | "error" | "info"; timestamp: number }>;
  trackControls: TrackControlsMap;
  // ── Timeline-only state (spec 4.5 v1.1) ──────────────────────────
  // timelineZoom 与预览画布 zoom (0.6-2) 同名不同义，单独存放。
  timelineZoom: number;
  selectedCaptionIds: string[];
  snapEnabled: boolean;
  timelineHeight: number;
  trackHeaderWidth: number;
  isHandToolActive: boolean;
  playbackSpeed: number;
  // 用户在播放中手动滚动时间线时让位（H17），重新播放时恢复跟随
  manualScrollOverride: boolean;
  setTimelineZoom: (zoom: number | ((prev: number) => number), anchor?: { timeSec: number; viewportX: number }) => void;
  setSelectedCaptions: (ids: string[], additive?: boolean) => void;
  clearSelection: () => void;
  toggleSnap: () => void;
  setTimelineHeight: (height: number) => void;
  setTrackHeaderWidth: (width: number) => void;
  setHandToolActive: (active: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  setManualScrollOverride: (override: boolean) => void;
  setMode: (mode: PanelMode) => void;
  setSelection: (sceneId: string, elementId?: string) => void;
  setPlayhead: (timeMs: number) => void;
  setZoom: (zoom: number) => void;
  setPlaying: (isPlaying: boolean) => void;
  setLeftTab: (tab: "assets" | "scenes" | "text") => void;
  setResourceTab: (tab: ResourceTab) => void;
  setInspectorMode: (mode: InspectorMode) => void;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  toggleAIPanel: () => void;
  addAIMessage: (role: "user" | "assistant", text: string, status?: "success" | "error" | "info") => void;
  clearAIMessages: () => void;
  /** Push a toast notification that auto-dismisses after 3s */
  pushToast: (text: string, status?: "success" | "error" | "info") => void;
  dismissToast: (id: string) => void;
  /**
   * 设置轨道控件的某一字段（muted/hidden/solo）。
   * 调用方必须传入 layerKind（"audio" 或 其他），用于在 trackControls 中记录 kind 桶。
   * 这样 resolveTrackControls 才能在不知道 layer 上下文的情况下做正确的桶分组。
   */
  setTrackControl: (layerId: string, key: "muted" | "hidden" | "solo", value: boolean, layerKind?: string) => void;
  resetTrackControls: () => void;
  acceptProject: (project: VisualHyperProject, message?: string) => void;
  load: (silent?: boolean) => Promise<void>;
  commit: (operations: ProjectOperation[], label: string) => Promise<boolean>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
};

const demoProject = createVisualHyperProject({ projectId: "visualhyper-ui-demo" });
const initialMode: PanelMode = typeof window !== "undefined"
  && new URLSearchParams(window.location.search).get("mode") === "wizard"
  ? "wizard"
  : "editor";

const initialLayout = loadPersistedLayout();

export const useEditorStore = create<EditorState>((set, get) => ({
  project: demoProject,
  mode: initialMode,
  connection: "connecting",
  connectionMessage: "正在连接项目服务…",
  selectedSceneId: demoProject.scenes[0]?.id ?? "",
  selectedElementId: demoProject.scenes[0]?.elements.find((element) => element.type === "text")?.id ?? "",
  playheadMs: 0,
  zoom: 1,
  isPlaying: false,
  leftTab: "scenes",
  resourceTab: "media",
  inspectorMode: "layer",
  leftPanelVisible: true,
  rightPanelVisible: true,
  aiPanelOpen: false,
  aiMessages: [],
  toasts: [],
  trackControls: {},
  // ── Timeline-only state 初始值 ──────────────────────────────────
  timelineZoom: 1,
  selectedCaptionIds: [],
  snapEnabled: true,
  timelineHeight: initialLayout.timelineHeight,
  trackHeaderWidth: initialLayout.trackHeaderWidth,
  isHandToolActive: false,
  playbackSpeed: 1,
  manualScrollOverride: false,
  setTimelineZoom: (zoom, _anchor) => {
    // 锚点位置由组件自行消费 anchor 调整 scrollLeft（store 只负责状态）。
    // 支持 number | (prev => number) 两种调用形式，兼容原 useState 风格。
    const next = typeof zoom === "function" ? zoom(get().timelineZoom) : zoom;
    set({ timelineZoom: Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, next)) });
  },
  setSelectedCaptions: (ids, additive) => set((state) => ({
    selectedCaptionIds: additive
      ? Array.from(new Set([...state.selectedCaptionIds, ...ids]))
      : ids,
  })),
  clearSelection: () => set({ selectedCaptionIds: [] }),
  toggleSnap: () => set((state) => ({ snapEnabled: !state.snapEnabled })),
  setTimelineHeight: (height) => {
    const clamped = Math.min(TIMELINE_HEIGHT_MAX, Math.max(TIMELINE_HEIGHT_MIN, height));
    set({ timelineHeight: clamped });
    const cur = get();
    savePersistedLayout({ timelineHeight: clamped, trackHeaderWidth: cur.trackHeaderWidth });
  },
  setTrackHeaderWidth: (width) => {
    const clamped = Math.min(TRACK_HEADER_WIDTH_MAX, Math.max(TRACK_HEADER_WIDTH_MIN, width));
    set({ trackHeaderWidth: clamped });
    const cur = get();
    savePersistedLayout({ timelineHeight: cur.timelineHeight, trackHeaderWidth: clamped });
  },
  setHandToolActive: (active) => set({ isHandToolActive: active }),
  setPlaybackSpeed: (speed) => set({ playbackSpeed: Math.min(8, Math.max(0.25, speed)) }),
  setManualScrollOverride: (override) => set({ manualScrollOverride: override }),
  setMode: (mode) => set({ mode }),
  setSelection: (selectedSceneId, selectedElementId) => set((state) => ({
    selectedSceneId,
    selectedElementId: selectedElementId ?? state.project.scenes.find((scene) => scene.id === selectedSceneId)?.elements[0]?.id ?? "",
  })),
  setPlayhead: (playheadMs) => set({ playheadMs }),
  setZoom: (zoom) => set({ zoom: Math.min(2, Math.max(0.6, zoom)) }),
  setPlaying: (isPlaying) => set({ isPlaying }),
  setLeftTab: (leftTab) => set({ leftTab }),
  setResourceTab: (resourceTab) => set({ resourceTab }),
  setInspectorMode: (inspectorMode) => set({ inspectorMode }),
  toggleLeftPanel: () => set((state) => ({ leftPanelVisible: !state.leftPanelVisible })),
  toggleRightPanel: () => set((state) => ({ rightPanelVisible: !state.rightPanelVisible })),
  toggleAIPanel: () => set((state) => ({ aiPanelOpen: !state.aiPanelOpen })),
  addAIMessage: (role, text, status) => set((state) => ({
    aiMessages: [...state.aiMessages, { id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, role, text, timestamp: Date.now(), ...(status ? { status } : {}) }],
  })),
  clearAIMessages: () => set({ aiMessages: [] }),
  pushToast: (text, status = "info") => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set((state) => ({ toasts: [...state.toasts, { id, text, status, timestamp: Date.now() }] }));
    // Auto-dismiss after 3 seconds
    if (typeof setTimeout !== "undefined") {
      setTimeout(() => {
        set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
      }, 3000);
    }
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
  setTrackControl: (layerId, key, value, layerKind) => set((state) => {
    const current = state.trackControls[layerId] ?? { muted: false, hidden: false, solo: false, kind: isAudioKind(layerKind ?? "") ? "audio" as const : "visual" as const };
    const kind = current.kind ?? (isAudioKind(layerKind ?? "") ? "audio" : "visual");
    // solo 语义：允许多轨同时 solo，由 resolveTrackControls 按桶合并
    const next: TrackControlsState = { ...current, kind, [key]: value };
    return { trackControls: { ...state.trackControls, [layerId]: next } };
  }),
  resetTrackControls: () => set({ trackControls: {} }),
  acceptProject: (project, message) => set((state) => ({
    project,
    connection: "connected",
    connectionMessage: message ?? `已同步 · revision ${project.revision}`,
    selectedSceneId: project.scenes.some((scene) => scene.id === state.selectedSceneId)
      ? state.selectedSceneId
      : project.scenes[0]?.id ?? "",
  })),
  load: async (silent = false) => {
    if (!silent) set({ connection: "connecting", connectionMessage: "正在连接项目服务…" });
    try {
      const project = await api.getProject();
      if (projectSyncSignature(project) !== projectSyncSignature(get().project) || get().connection !== "connected") {
        get().acceptProject(project);
      }
    } catch (error) {
      if (api.isMcpSession()) {
        set({
          connection: "error",
          connectionMessage: error instanceof Error ? error.message : "Codex 内嵌项目同步失败",
        });
        return;
      }
      set({
        project: demoProject,
        connection: "demo",
        connectionMessage: "演示模式 · 启动本地服务后自动同步",
      });
    }
  },
  commit: async (operations, label) => {
    const snapshot = get();
    if (snapshot.connection !== "connected") {
      const project = applyProjectOperations(snapshot.project, {
        baseRevision: snapshot.project.revision,
        operations,
        label,
      }).project;
      set({ project, connectionMessage: `演示修改 · revision ${project.revision}` });
      return true;
    }
    try {
      const project = await api.applyOperations({
        baseRevision: snapshot.project.revision,
        operations,
        label,
      });
      set({ project, connectionMessage: `已保存 · revision ${project.revision}` });
      window.dispatchEvent(new CustomEvent("kanvis:project-saved", { detail: { revision: project.revision, operations } }));
      return true;
    } catch (error) {
      set({ connection: "error", connectionMessage: error instanceof Error ? error.message : "项目修改失败" });
      await get().load();
      return false;
    }
  },
  undo: async () => {
    const state = get();
    if (state.connection === "connected") {
      const project = await api.undoProject();
      set({ project, connectionMessage: `已撤销 · revision ${project.revision}` });
      return;
    }
    try {
      const project = undoLocalProject(state.project);
      set({ project, connectionMessage: `演示撤销 · revision ${project.revision}` });
    } catch {
      // Nothing to undo is a valid no-op in the shell.
    }
  },
  redo: async () => {
    const state = get();
    if (state.connection === "connected") {
      const project = await api.redoProject();
      set({ project, connectionMessage: `已重做 · revision ${project.revision}` });
      return;
    }
    try {
      const project = redoLocalProject(state.project);
      set({ project, connectionMessage: `演示重做 · revision ${project.revision}` });
    } catch {
      // Nothing to redo is a valid no-op in the shell.
    }
  },
}));
