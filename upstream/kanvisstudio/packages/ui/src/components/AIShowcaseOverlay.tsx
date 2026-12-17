import type { EditableLayer, VisualArtifact } from "@visualhyper/core";
import {
  Cpu,
  Download,
  Eye,
  EyeOff,
  Film,
  Hand,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "../styles-showcase.css";
import { ArtifactCanvas } from "./ArtifactCanvas";
import { classifyShowcaseTrack, packShowcaseTracks, pickMainVideoId } from "../showcase-tracks";
import { useEditorStore } from "../store";

export type ShowcaseVisualMode = "fusion" | "swarm" | "beams";

type ShowcaseVideoItem = {
  id: string;
  name: string;
  folder: string;
  sizeMb: number;
  aspect: "landscape" | "portrait";
  url: string;
};

type ScriptStep = {
  t: number; // trigger time in seconds (0..22)
  code: string;
  log: string;
  tag: string;
  color: string;
  trackId: string;
  clipId: string;
  layerId: string;
  startFrame: number;
  durationFrames: number;
  clipLabel: string;
  clipStartPct: number;
  clipWidthPct: number;
  videoSeekSec: number;
  sliderPatch?: { volume?: number; scale?: number; glow?: number; captionSize?: number };
  panelTab?: "effects" | "flower" | "stickers" | "audio";
};

const SHOWCASE_DURATION = 22.0;

const TRACK_DEFS = [
  { id: "M2", label: "M2 卡片", accent: "#FB923C" },
  { id: "M1", label: "M1 动效", accent: "#EC4899" },
  { id: "T1", label: "T1 字幕", accent: "#FACC15" },
  { id: "V2", label: "V2 画中画", accent: "#10B981" },
  { id: "V1", label: "V1 主视频", accent: "#38BDF8" },
  { id: "A1", label: "A1 配音", accent: "#A855F7" },
  { id: "A2", label: "A2 音乐", accent: "#14B8A6" },
] as const;

type CodeCursorPose = {
  x: number;
  y: number;
  ax: number;
  ay: number;
  clicking: boolean;
  grabbing: boolean;
  label: string;
  color: string;
};

const FLOWER_PRESETS = [
  { label: "高能金句", bg: "linear-gradient(135deg,#f59e0b,#ef4444)", text: "#FFF" },
  { label: "紫曜极客", bg: "linear-gradient(135deg,#7c3aed,#2563eb)", text: "#FFF" },
  { label: "翡翠步骤", bg: "linear-gradient(135deg,#10b981,#06b6d4)", text: "#052e16" },
  { label: "红线警示", bg: "linear-gradient(135deg,#f43f5e,#9f1239)", text: "#FFF" },
  { label: "分镜策划", bg: "linear-gradient(135deg,#0ea5e9,#6366f1)", text: "#FFF" },
  { label: "Shotcraft", bg: "linear-gradient(135deg,#22c55e,#eab308)", text: "#052e16" },
  { label: "3D贴图", bg: "linear-gradient(135deg,#fb923c,#ec4899)", text: "#FFF" },
  { label: "波形呼吸", bg: "linear-gradient(135deg,#14b8a6,#3b82f6)", text: "#FFF" },
];

export function buildStepsFromArtifact(artifact: VisualArtifact): ScriptStep[] {
  const fps = Math.max(1, artifact.canvas?.fps ?? 30);
  const totalFrames = Math.max(1, artifact.canvas?.durationFrames ?? 900);
  const layers = artifact.editableLayers.filter((l) => !l.deleted);
  if (!layers.length) return [];

  // Order layers realistically: main video -> voice/bgm -> motion/broll/captions by startFrame
  const rank = (l: EditableLayer) => {
    if (l.kind === "video" && l.id.includes("main")) return 0;
    if (l.kind === "audio" && /voice|tts|配音/i.test(l.id + (l.name ?? ""))) return 1;
    if (l.kind === "audio") return 2;
    return 10 + l.startFrame / totalFrames;
  };
  const ordered = [...layers].sort((a, b) => rank(a) - rank(b));
  let zeroStartIdx = 0;
  const canvasW = artifact.canvas?.width ?? 1920;
  const canvasH = artifact.canvas?.height ?? 1080;
  const mainVideoId = pickMainVideoId(layers, canvasW, canvasH, totalFrames);

  return ordered.map((layer, idx) => {
    const startPct = Math.max(0, Math.min(99.2, (layer.startFrame / totalFrames) * 100));
    const widthPct = Math.max(100 / totalFrames, Math.min(100 - startPct, (Math.max(1, layer.durationFrames) / totalFrames) * 100));
    const startSec = Number((layer.startFrame / fps).toFixed(1));
    const durSec = Number((layer.durationFrames / fps).toFixed(1));
    const label = layer.name || layer.text || layer.id;
    const syncedT = layer.startFrame <= 0
      ? Number((zeroStartIdx++ * 0.12).toFixed(3))
      : Number(((layer.startFrame / totalFrames) * SHOWCASE_DURATION).toFixed(3));

    const trackId = classifyShowcaseTrack(layer, mainVideoId);
    let color = "#EC4899";
    let code = `motion.mount("${layer.componentId ?? layer.kind}", id="${layer.id}", at=${startSec}s)`;
    let tag = (layer.componentId ?? layer.id).slice(0, 14);
    let panelTab: ScriptStep["panelTab"] = "effects";

    if (layer.kind === "video") {
      const isMain = trackId === "V1";
      color = isMain ? "#38BDF8" : "#10B981";
      code = isMain
        ? `avatar.transform(mode="hero", w=${Math.round(layer.width)}, x=${Math.round(layer.x)}, at=${startSec}s)`
        : `avatar.transform(mode="pip", w=${Math.round(layer.width)}, x=${Math.round(layer.x)}, at=${startSec}s)`;
      tag = isMain ? `hero_${startSec}s` : `pip_${startSec}s`;
    } else if (layer.kind === "audio") {
      const isBgm = trackId === "A2";
      color = isBgm ? "#14B8A6" : "#A855F7";
      code = isBgm
        ? `audio.crossfade_bgm("${layer.id}", duck_db=-22)`
        : `audio.align_voice("${layer.id}", lufs=-14.0, tp=-1.5)`;
      tag = isBgm ? "bgm_mix" : "voice_lufs";
      panelTab = "audio";
    } else if (layer.kind === "caption" || layer.kind === "text") {
      color = "#FACC15";
      const snippet = (layer.text || label).slice(0, 14);
      code = `captions.add("${snippet}…", at=${startSec}s)`;
      tag = layer.id.slice(0, 12);
      panelTab = "flower";
    } else if (layer.kind === "motion-component") {
      color = "#FB923C";
      code = `card.mount("${layer.componentId ?? "MotionCard"}", at=${startSec}s)`;
      tag = (layer.componentId ?? layer.id).slice(0, 14);
      panelTab = "stickers";
    }

    return {
      t: syncedT,
      code,
      log: `[REAL LAYER] ${label} (${startSec}s → ${(startSec + durSec).toFixed(1)}s)`,
      tag,
      color,
      trackId,
      clipId: layer.id,
      layerId: layer.id,
      startFrame: layer.startFrame,
      durationFrames: layer.durationFrames,
      clipLabel: label,
      clipStartPct: startPct,
      clipWidthPct: widthPct,
      videoSeekSec: startSec,
      sliderPatch: {
        volume: -14.0 - (idx % 3) * 0.1,
        scale: 100 + (idx % 4) * 3,
        glow: Math.min(100, 68 + idx * 2),
        captionSize: 42 + (idx % 3) * 2,
      },
      panelTab,
    };
  }).sort((a, b) => a.t - b.t);
}

function stagePoint(stage: HTMLElement, el: Element | null, ax = 0.5, ay = 0.5): { x: number; y: number } | null {
  if (!el) return null;
  const sr = stage.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return {
    x: r.left - sr.left + r.width * ax,
    y: r.top - sr.top + r.height * ay,
  };
}

function layerPointOnMonitor(
  stage: HTMLElement,
  layer: EditableLayer | undefined,
  canvasW: number,
  canvasH: number,
): { x: number; y: number } | null {
  const box = layer ? stage.querySelector<HTMLElement>(`.artifact-layer-box[data-layer-id="${layer.id}"]`) : null;
  const fromBox = stagePoint(stage, box, 0.5, 0.42);
  if (fromBox) return fromBox;
  const monitor = stage.querySelector(".ks-monitor-stage");
  if (!monitor) return null;
  const sr = stage.getBoundingClientRect();
  const mr = monitor.getBoundingClientRect();
  if (!layer) {
    return { x: mr.left - sr.left + mr.width * 0.5, y: mr.top - sr.top + mr.height * 0.46 };
  }
  const sx = mr.width / Math.max(1, canvasW);
  const sy = mr.height / Math.max(1, canvasH);
  return {
    x: mr.left - sr.left + (layer.x + layer.width / 2) * sx,
    y: mr.top - sr.top + (layer.y + layer.height / 2) * sy,
  };
}

function resolveCodeCursorTarget(
  stage: HTMLElement,
  step: ScriptStep | undefined,
  gestureSec: number,
  artifact: VisualArtifact,
): CodeCursorPose {
  const playhead = stagePoint(stage, stage.querySelector(".ks-playhead"), 0.5, 0)
    ?? { x: stage.clientWidth * 0.46, y: stage.clientHeight * 0.72 };
  const fallback: CodeCursorPose = {
    x: playhead.x + 18,
    y: playhead.y - 6,
    ax: playhead.x,
    ay: playhead.y,
    clicking: false,
    grabbing: true,
    label: "拖动播放头",
    color: "#FACC15",
  };
  if (!step) return fallback;

  const layer = artifact.editableLayers.find((item) => item.id === step.layerId);
  const codePt = stagePoint(stage, stage.querySelector(`[data-beam-node="${step.clipId}"]`), 0.92, 0.5)
    ?? { x: 168, y: 150 };
  const clipPt = stagePoint(stage, stage.querySelector(`[data-beam-clip="${step.clipId}"]`), 0.5, 0.55)
    ?? playhead;
  const layerPt = layerPointOnMonitor(stage, layer, artifact.canvas?.width ?? 1920, artifact.canvas?.height ?? 1080)
    ?? { x: stage.clientWidth * 0.5, y: stage.clientHeight * 0.36 };
  const color = step.color || "#FACC15";

  if (gestureSec < 0.22) {
    return { x: codePt.x, y: codePt.y, ax: playhead.x, ay: playhead.y, clicking: false, grabbing: false, label: "读取代码", color };
  }
  if (gestureSec < 0.85) {
    return {
      x: layerPt.x,
      y: layerPt.y,
      ax: playhead.x,
      ay: playhead.y,
      clicking: gestureSec > 0.52 && gestureSec < 0.78,
      grabbing: gestureSec > 0.6,
      label: "放到画面",
      color,
    };
  }
  if (gestureSec < 1.25) {
    return {
      x: clipPt.x + 10,
      y: clipPt.y,
      ax: playhead.x,
      ay: playhead.y,
      clicking: gestureSec > 1.05,
      grabbing: true,
      label: "写入轨道",
      color,
    };
  }
  return { ...fallback, color, label: "拖动播放头" };
}

function formatTimecode(sec: number, fps = 30): string {
  const s = Math.max(0, sec);
  const mm = Math.floor(s / 60).toString().padStart(2, "0");
  const ss = Math.floor(s % 60).toString().padStart(2, "0");
  const ff = Math.floor((s % 1) * fps).toString().padStart(2, "0");
  return `00:${mm}:${ss}:${ff}`;
}

export function AIShowcaseModal({
  open,
  onClose,
  artifact,
  fallbackVideoSrc,
  onHandoverToManual,
}: {
  open: boolean;
  onClose: () => void;
  artifact: VisualArtifact;
  fallbackVideoSrc?: string;
  onHandoverToManual?: (layerId: string, frame: number) => void;
}) {
  const exportParams = useMemo(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const isExport = sp.get("export") === "1";
      const modeParam = sp.get("mode");
      const speedParam = Number(sp.get("speed") || "1");
      const videoParam = sp.get("video") || "";
      return {
        isExport,
        mode: (modeParam === "fusion" || modeParam === "swarm" || modeParam === "beams" ? modeParam : "fusion") as ShowcaseVisualMode,
        speed: (speedParam === 1.5 ? 1.5 : speedParam === 2 ? 2 : 1) as 1 | 1.5 | 2,
        videoUrl: videoParam,
      };
    } catch {
      return { isExport: false, mode: "fusion" as ShowcaseVisualMode, speed: 1 as 1 | 1.5 | 2, videoUrl: "" };
    }
  }, []);

  const [visualMode, setVisualMode] = useState<ShowcaseVisualMode>(exportParams.mode);
  const [videos, setVideos] = useState<ShowcaseVideoItem[]>([]);
  const [selectedVideoUrl, setSelectedVideoUrl] = useState<string>(exportParams.videoUrl);
  const [selectedVideoName, setSelectedVideoName] = useState<string>(artifact.artifactId);
  const [running, setRunning] = useState(!exportParams.isExport);
  const [loop, setLoop] = useState(!exportParams.isExport);
  const [speed, setSpeed] = useState<1 | 2 | 4>(exportParams.speed === 2 ? 2 : 2);
  const [muted, setMuted] = useState(true);
  const [cleanRecordMode, setCleanRecordMode] = useState(exportParams.isExport);
  const [elapsed, setElapsed] = useState(0);
  const [stageSize, setStageSize] = useState({ width: 1440, height: 860 });
  const [beams, setBeams] = useState<Array<{ id: string; x1: number; y1: number; x2: number; y2: number; color: string }>>([]);
  const [exportState, setExportState] = useState<{ status: "idle" | "running" | "done" | "error"; progress: number; message?: string }>({ status: "idle", progress: 0 });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastStepIndexRef = useRef(-1);
  const lastLiveSeekMsRef = useRef(0);
  const seekInFlightRef = useRef(false);
  const cursorSmoothRef = useRef({ x: 220, y: 180 });
  const cursorGestureRef = useRef<{ step: ScriptStep | undefined; startedAt: number }>({ step: undefined, startedAt: 0 });
  const [codeCursor, setCodeCursor] = useState<CodeCursorPose>({
    x: 220,
    y: 180,
    ax: 220,
    ay: 180,
    clicking: false,
    grabbing: false,
    label: "读取代码",
    color: "#FACC15",
  });

  const steps = useMemo(() => buildStepsFromArtifact(artifact), [artifact]);
  const packedTracks = useMemo(() => packShowcaseTracks(steps, TRACK_DEFS), [steps]);
  const canvasW = artifact.canvas?.width ?? 1920;
  const canvasH = artifact.canvas?.height ?? 1080;
  const canvasFps = Math.max(1, artifact.canvas?.fps ?? 30);
  const durationFrames = Math.max(1, artifact.canvas?.durationFrames ?? 900);
  const totalSec = Math.max(1, durationFrames / canvasFps);
  const project = useEditorStore((state) => state.project);
  const liveFrame = Math.min(durationFrames - 1, Math.round((elapsed / SHOWCASE_DURATION) * (durationFrames - 1)));

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const projectVideoItem: ShowcaseVideoItem | null = fallbackVideoSrc
      ? {
          id: "current-project-video",
          name: `当前真实工程 · ${artifact.outputs[0]?.relativePath.split(/[\\/]/).at(-1) ?? artifact.artifactId}`,
          folder: "current",
          sizeMb: 0,
          aspect: canvasW >= canvasH ? "landscape" : "portrait",
          url: `${fallbackVideoSrc}${fallbackVideoSrc.includes("?") ? "&" : "?"}showcase=1`,
        }
      : null;

    if (projectVideoItem && !exportParams.videoUrl) {
      setSelectedVideoUrl(projectVideoItem.url);
      setSelectedVideoName(projectVideoItem.name);
    }

    void fetch("/api/showcase/videos")
      .then((res) => (res.ok ? res.json() : { videos: [] }))
      .then((data: { videos?: ShowcaseVideoItem[] }) => {
        if (!alive) return;
        const list = data.videos ?? [];
        const merged = projectVideoItem ? [projectVideoItem, ...list] : list;
        setVideos(merged);
        if (!projectVideoItem && merged.length > 0 && merged[0]) {
          setSelectedVideoUrl(merged[0].url);
          setSelectedVideoName(merged[0].name);
        }
      })
      .catch(() => {
        if (alive && projectVideoItem) setVideos([projectVideoItem]);
      });
    return () => {
      alive = false;
    };
  }, [open, fallbackVideoSrc, artifact.artifactId, canvasW, canvasH, artifact.outputs]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (cleanRecordMode) setCleanRecordMode(false);
        else onClose();
      } else if (event.code === "Space") {
        event.preventDefault();
        setRunning((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, cleanRecordMode, onClose]);

  useEffect(() => {
    if (!open) return;
    const el = stageRef.current;
    if (!el) return;
    const sync = () => setStageSize({ width: el.clientWidth || 1440, height: el.clientHeight || 860 });
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  // Live playback: <video> is the master clock so video motion is 100% silky-smooth
  // and the golden playhead, beams, and timeline clips stay 0-frame-locked to vid.currentTime!
  useEffect(() => {
    if (!open || exportParams.isExport) return;
    const vid = videoRef.current;
    if (!vid || !selectedVideoUrl) return;
    vid.muted = muted;
    try {
      vid.playbackRate = speed;
    } catch {
      // ignore unsupported playbackRate
    }
    if (running) {
      if (vid.paused) void vid.play().catch(() => undefined);
    } else if (!vid.paused) {
      vid.pause();
    }
  }, [open, exportParams.isExport, running, muted, speed, selectedVideoUrl]);

  useEffect(() => {
    if (!open || !running || exportParams.isExport) return;
    let rafId = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const vid = videoRef.current;
      if (vid && vid.readyState >= 1 && Number.isFinite(vid.duration) && vid.duration > 0.5) {
        const dur = vid.duration;
        if (vid.ended || vid.currentTime >= dur - 0.08) {
          if (loop) {
            vid.currentTime = 0;
            void vid.play().catch(() => undefined);
            setElapsed(0);
          } else {
            vid.pause();
            setRunning(false);
            setElapsed(SHOWCASE_DURATION);
          }
        } else {
          if (vid.paused) void vid.play().catch(() => undefined);
          setElapsed((vid.currentTime / dur) * SHOWCASE_DURATION);
        }
      } else {
        const dt = Math.min(0.08, (now - prev) / 1000) * speed;
        setElapsed((cur) => {
          const next = cur + dt;
          if (next >= SHOWCASE_DURATION) return loop ? 0 : SHOWCASE_DURATION;
          return next;
        });
      }
      prev = now;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open, running, speed, loop, exportParams.isExport]);

  const activeSteps = useMemo(() => steps.filter((step) => step.t <= elapsed), [steps, elapsed]);
  const latestStep = activeSteps[activeSteps.length - 1] ?? steps[0];
  const recentSteps = useMemo(() => activeSteps.slice(-6), [activeSteps]);

  useLayoutEffect(() => {
    if (!open) return;
    const stage = stageRef.current;
    if (!stage) return;
    const now = performance.now();
    const active = cursorGestureRef.current;
    const gestureDone = !active.step || now - active.startedAt > 1700;
    if (gestureDone && latestStep && latestStep.clipId !== active.step?.clipId) {
      cursorGestureRef.current = { step: latestStep, startedAt: now };
    }
    const gesture = cursorGestureRef.current;
    const gestureSec = (now - gesture.startedAt) / 1000;
    const target = resolveCodeCursorTarget(stage, gesture.step ?? latestStep, gestureSec, artifact);
    const prev = cursorSmoothRef.current;
    const dist = Math.hypot(target.x - prev.x, target.y - prev.y);
    const follow = target.grabbing && dist < 80 ? 0.62 : dist > 240 ? 0.32 : 0.22;
    const next = {
      x: prev.x + (target.x - prev.x) * follow,
      y: prev.y + (target.y - prev.y) * follow,
    };
    cursorSmoothRef.current = next;
    setCodeCursor({ ...target, x: next.x, y: next.y });
  }, [open, elapsed, latestStep, artifact, stageSize]);

  // Export-only video sync is handled deterministically by window.__kanvisShowcaseSeek.

  useEffect(() => {
    if (!open || visualMode === "swarm") {
      setBeams([]);
      return;
    }
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const nextBeams: Array<{ id: string; x1: number; y1: number; x2: number; y2: number; color: string }> = [];
    for (const step of recentSteps) {
      const nodeEl = stage.querySelector<HTMLElement>(`[data-beam-node="${step.clipId}"]`);
      const clipEl = stage.querySelector<HTMLElement>(`[data-beam-clip="${step.clipId}"]`);
      if (!nodeEl || !clipEl) continue;
      const nRect = nodeEl.getBoundingClientRect();
      const cRect = clipEl.getBoundingClientRect();
      nextBeams.push({
        id: step.clipId,
        x1: nRect.right - stageRect.left,
        y1: nRect.top + nRect.height * 0.5 - stageRect.top,
        x2: cRect.left + cRect.width * 0.5 - stageRect.left,
        y2: cRect.top + cRect.height * 0.35 - stageRect.top,
        color: step.color,
      });
    }
    setBeams(nextBeams);
  }, [open, visualMode, recentSteps, stageSize]);

  useEffect(() => {
    if (!open || !exportParams.isExport) return;
    const win = window as unknown as {
      __kanvisShowcaseSeek?: (t: number) => Promise<void>;
      __kanvisShowcaseMeta?: { ready: boolean; duration: number };
    };
    win.__kanvisShowcaseMeta = { ready: true, duration: SHOWCASE_DURATION };
    win.__kanvisShowcaseSeek = async (tSec: number) => {
      const clamped = Math.max(0, Math.min(SHOWCASE_DURATION, tSec));
      setElapsed(clamped);
      const deadline = performance.now() + 500;
      while (performance.now() < deadline) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const videos = [...(stageRef.current?.querySelectorAll("video") ?? [])];
        const pending = videos.some((video) => video.seeking || (video.readyState > 0 && video.readyState < 2));
        if (!pending) break;
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    };
    return () => {
      delete win.__kanvisShowcaseSeek;
      delete win.__kanvisShowcaseMeta;
    };
  }, [open, exportParams.isExport, totalSec, selectedVideoUrl]);

  const handleDirectExportMp4 = async () => {
    if (exportState.status === "running") return;
    setExportState({ status: "running", progress: 2, message: "启动 1080p30 渲染..." });
    try {
      const startRes = await fetch("/api/showcase/export", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          visualMode,
          speed,
          videoUrl: "",
          durationSec: SHOWCASE_DURATION,
          fps: 30,
          width: 1920,
          height: 1080,
        }),
      });
      if (!startRes.ok) {
        const err = (await startRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `HTTP ${startRes.status}`);
      }
      const { job } = (await startRes.json()) as { job: { jobId: string } };
      while (true) {
        await new Promise((r) => setTimeout(r, 600));
        const stRes = await fetch(`/api/showcase/export/status?jobId=${encodeURIComponent(job.jobId)}`);
        if (!stRes.ok) throw new Error(`查询导出状态失败 (${stRes.status})`);
        const { job: cur } = (await stRes.json()) as {
          job: { status: string; progress: number; fileName?: string; downloadUrl?: string; error?: string };
        };
        if (cur.status === "completed" && cur.downloadUrl) {
          setExportState({ status: "done", progress: 100, message: `已导出 ${cur.fileName ?? "MP4"}` });
          const a = document.createElement("a");
          a.href = cur.downloadUrl;
          a.download = cur.fileName ?? "kanvis_showcase.mp4";
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => setExportState({ status: "idle", progress: 0 }), 6000);
          return;
        }
        if (cur.status === "failed") {
          throw new Error(cur.error ?? "导出失败");
        }
        setExportState({ status: "running", progress: cur.progress ?? 0 });
      }
    } catch (error) {
      setExportState({
        status: "error",
        progress: 0,
        message: error instanceof Error ? error.message : String(error),
      });
      window.setTimeout(() => setExportState({ status: "idle", progress: 0 }), 7000);
    }
  };

  if (!open || !latestStep) return null;

  const progressPct = Math.min(100, (elapsed / SHOWCASE_DURATION) * 100);
  const currentSliders = activeSteps.reduce(
    (acc, step) => ({
      volume: step.sliderPatch?.volume ?? acc.volume,
      scale: step.sliderPatch?.scale ?? acc.scale,
      glow: step.sliderPatch?.glow ?? acc.glow,
      captionSize: step.sliderPatch?.captionSize ?? acc.captionSize,
    }),
    { volume: -14.0, scale: 100, glow: 68, captionSize: 42 },
  );
  const activeTab = latestStep.panelTab ?? "effects";

  const resetReplay = () => {
    lastStepIndexRef.current = -1;
    cursorSmoothRef.current = { x: 220, y: 180 };
    cursorGestureRef.current = { step: undefined, startedAt: 0 };
    const vid = videoRef.current;
    if (vid) {
      try {
        vid.currentTime = 0;
        void vid.play().catch(() => undefined);
      } catch {
        // ignore
      }
    }
    setElapsed(0);
    setRunning(true);
  };

  const handover = (layerId: string, frame: number) => {
    setRunning(false);
    if (onHandoverToManual) onHandoverToManual(layerId, frame);
    onClose();
  };

  return (
    <div className={`ks-showcase-backdrop ${cleanRecordMode ? "clean-record" : ""}`}>
      <div className="ks-showcase-shell" ref={stageRef}>
        {!cleanRecordMode ? (
          <header className="ks-showcase-topbar">
            <div className="ks-showcase-brand">
              <span className="ks-brand-badge"><Zap size={13} /> KANVIS AUTO-CUT</span>
              <span className="ks-project-chip">当前工程实时预览</span>
              <span className={`ks-auto-pill ${running ? "live" : ""}`}>
                <i /> {running ? "REAL TIMELINE SYNC" : "PAUSED"}
              </span>
            </div>

            <div className="ks-showcase-controls">
              <div className="ks-mode-switch" role="group" aria-label="视觉特效模式">
                <button className={visualMode === "fusion" ? "active" : ""} onClick={() => setVisualMode("fusion")} type="button">代码拖拽</button>
                <button className={visualMode === "beams" ? "active" : ""} onClick={() => setVisualMode("beams")} type="button">仅光束</button>
              </div>

              <button
                className="ks-ctrl-btn ks-handover-btn"
                onClick={() => handover(latestStep.layerId, latestStep.startFrame)}
                title="暂停演播并直接选中当前真实图层进入人工精修"
                type="button"
              >
                <Hand size={13} /> 接管精修
              </button>
              <button className="ks-ctrl-btn" onClick={() => setRunning((v) => !v)} title="播放/暂停 (Space)" type="button">
                {running ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <button className="ks-ctrl-btn" onClick={resetReplay} title="重新演示" type="button">
                <RotateCcw size={14} />
              </button>
              <button
                className="ks-ctrl-btn"
                onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
                title="切换流畅播放倍速 (1x原速 / 2x快放 / 4x极速)"
                type="button"
              >
                {speed}x
              </button>
              <button className="ks-ctrl-btn" onClick={() => setMuted((m) => !m)} title="声音开关" type="button">
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <button
                className={`ks-ctrl-btn ${loop ? "active" : ""}`}
                onClick={() => setLoop((v) => !v)}
                title="循环演播"
                type="button"
              >
                循环
              </button>
              <button
                className="ks-ctrl-btn ks-handover-btn"
                disabled={exportState.status === "running"}
                onClick={() => void handleDirectExportMp4()}
                title={exportState.message ?? "将本页 AI 代码光束演示动画直接导出为 1080p30 MP4 并下载到本地（独立于原片导出）"}
                type="button"
                style={{ background: exportState.status === "done" ? "#16A34A" : "linear-gradient(135deg,#7C3AED,#EC4899)", borderColor: "rgba(244,114,182,.65)", color: "#FFF" }}
              >
                <Download size={13} />{" "}
                {exportState.status === "running"
                  ? `导出中 ${exportState.progress}%`
                  : exportState.status === "done"
                    ? "✓ 已下载动画"
                    : exportState.status === "error"
                      ? "导出失败"
                      : "导出动画 MP4"}
              </button>
              <button
                className="ks-ctrl-btn ks-record-btn"
                onClick={() => setCleanRecordMode(true)}
                title="隐藏控制条，进入直播/录屏纯净模式 (Esc 恢复)"
                type="button"
              >
                <EyeOff size={13} /> 纯净录屏
              </button>
              <button className="ks-ctrl-btn ks-close-btn" onClick={onClose} title="退出展示 (Esc)" type="button">
                <X size={15} />
              </button>
            </div>
          </header>
        ) : exportParams.isExport ? null : (
          <button
            className="ks-clean-exit-hint"
            onClick={() => setCleanRecordMode(false)}
            title="点击或按 Esc 恢复控制栏"
            type="button"
          >
            <Eye size={12} /> KANVIS AUTO-CUT LIVE · Esc 恢复工具栏
          </button>
        )}

        <div className="ks-showcase-upper">
          <aside className="ks-panel ks-panel-left">
            {visualMode === "swarm" ? (
              <>
                <div className="ks-panel-head">
                  <Sparkles size={13} />
                  <span>智能特效 / 花字 / 贴图库</span>
                  <em>{activeTab.toUpperCase()}</em>
                </div>
                <div className="ks-flower-grid">
                  {FLOWER_PRESETS.map((preset, idx) => {
                    const active = idx === activeSteps.length % FLOWER_PRESETS.length;
                    return (
                      <div
                        key={preset.label}
                        className={`ks-flower-card ${active ? "active" : ""}`}
                        style={{ background: preset.bg, color: preset.text }}
                      >
                        <span>{preset.label}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="ks-panel-head">
                  <Cpu size={13} />
                  <span>REAL ARTIFACT · {artifact.artifactId}</span>
                  <em>{activeSteps.length}/{steps.length} LAYERS</em>
                </div>
                <div className="ks-script-list">
                  {steps.slice(0, Math.max(7, activeSteps.length + 1)).slice(-9).map((step) => {
                    const done = step.t <= elapsed;
                    const isRecent = recentSteps.some((r) => r.clipId === step.clipId);
                    return (
                      <div
                        key={step.clipId}
                        className={`ks-script-line ${done ? "done" : "pending"} ${isRecent ? "firing" : ""}`}
                      >
                        <code className="ks-script-code">{step.code}</code>
                        {done ? (
                          <span
                            className="ks-node-pill"
                            data-beam-node={step.clipId}
                            style={{ background: step.color }}
                          >
                            {step.tag}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </aside>

          <section className="ks-panel ks-panel-monitor">
            <div className="ks-panel-head">
              <Film size={13} />
              <span>PROGRAM MONITOR · 真实工程实时监视器</span>
              <em>{canvasW} × {canvasH} | {canvasFps} FPS · {formatTimecode((progressPct / 100) * totalSec, canvasFps)}</em>
            </div>
            <div className="ks-monitor-stage">
              <ArtifactCanvas
                artifact={artifact}
                assets={project.assets}
                captions={project.captions}
                currentFrame={liveFrame}
                hoverPreviewFrame={null}
                onCaptionCommit={async () => false}
                onCommit={async () => false}
                onPlayingChange={() => undefined}
                onSelect={() => undefined}
                onSelectMany={() => undefined}
                onTimeChange={() => undefined}
                playing={false}
                previewDraft={null}
                previewUrl=""
                selectedLayerId=""
                selectedLayerIds={[]}
                videoSrc={fallbackVideoSrc || null}
              />
              <div key={`sweep-${latestStep.clipId}`} className="ks-monitor-sweep" aria-hidden="true" />
              <div className="ks-monitor-hud-tl">
                <span className="ks-rec-dot" /> AI LIVE EDITING · {latestStep.clipLabel}
              </div>
              <div className="ks-monitor-hud-br">
                <span>ENGINE: CODE-DRIVEN</span>
                <span>REAL LAYERS: {activeSteps.length}/{steps.length}</span>
              </div>
            </div>
          </section>

          <aside className="ks-panel ks-panel-right">
            <div className="ks-panel-head">
              <Maximize2 size={13} />
              <span>EXECUTION LOG · 实时参数引擎</span>
              <em>-14.0 LUFS</em>
            </div>
            <div className="ks-sliders-box">
              <div className="ks-slider-row">
                <span>人声响度</span>
                <div className="ks-bar"><i style={{ width: `${Math.min(100, (currentSliders.volume + 24) * 8)}%`, background: "#A855F7" }} /></div>
                <b>{currentSliders.volume.toFixed(1)}dB</b>
              </div>
              <div className="ks-slider-row">
                <span>镜头缩放</span>
                <div className="ks-bar"><i style={{ width: `${Math.min(100, (currentSliders.scale - 80) * 2.5)}%`, background: "#38BDF8" }} /></div>
                <b>{currentSliders.scale}%</b>
              </div>
              <div className="ks-slider-row">
                <span>动效辉光</span>
                <div className="ks-bar"><i style={{ width: `${currentSliders.glow}%`, background: "#10B981" }} /></div>
                <b>{currentSliders.glow}%</b>
              </div>
              <div className="ks-slider-row">
                <span>字幕字号</span>
                <div className="ks-bar"><i style={{ width: `${(currentSliders.captionSize / 60) * 100}%`, background: "#FACC15" }} /></div>
                <b>{currentSliders.captionSize}px</b>
              </div>
            </div>
            <div className="ks-log-feed">
              {activeSteps.slice(-7).reverse().map((step) => (
                <div key={step.clipId} className="ks-log-row">
                  <span className="ks-log-dot" style={{ background: step.color }} />
                  <div>
                    <strong style={{ color: step.color }}>[{formatTimecode(step.videoSeekSec, canvasFps)}] {step.tag}</strong>
                    <p>{step.log}</p>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>

        <section className="ks-showcase-timeline">
          <div
            className="ks-tl-ruler"
            style={{ cursor: "ew-resize" }}
            title="点击或拖动时间标尺，立即精准定位播放头与监视器画面"
            onPointerDown={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const laneLeft = rect.left + 104;
              const laneW = Math.max(1, rect.width - 116);
              const seekFromClientX = (clientX: number) => {
                const ratio = Math.max(0, Math.min(1, (clientX - laneLeft) / laneW));
                setElapsed(ratio * SHOWCASE_DURATION);
                const vid = videoRef.current;
                if (vid && vid.readyState >= 1) {
                  const dur = Number.isFinite(vid.duration) && vid.duration > 0.5 ? vid.duration : totalSec;
                  try {
                    vid.currentTime = Math.min(Math.max(0, dur - 0.12), ratio * dur);
                  } catch {
                    // ignore
                  }
                }
              };
              seekFromClientX(e.clientX);
              const onMove = (ev: PointerEvent) => seekFromClientX(ev.clientX);
              const onUp = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
            }}
          >
            <span>REAL TIMELINE · 点击标尺拖动定位 / 点击模块接管精修</span>
            <div className="ks-tl-ticks">
              {Array.from({ length: 11 }, (_, idx) => {
                const sec = Math.round((totalSec / 10) * idx);
                const mm = Math.floor(sec / 60).toString().padStart(2, "0");
                const ss = (sec % 60).toString().padStart(2, "0");
                return <span key={idx}>{`${mm}:${ss}`}</span>;
              })}
            </div>
          </div>
          <div className="ks-tl-tracks">
            <div className="ks-playhead" style={{ left: `calc(104px + (100% - 116px) * ${progressPct / 100})` }} />
            {packedTracks.map((track) => {
              const clips = activeSteps.filter((s) => track.clips.some((clip) => clip.clipId === s.clipId));
              const isAudio = track.id.startsWith("A");
              return (
                <div key={track.id} className={`ks-tl-row ${isAudio ? "audio" : ""}`}>
                  <div className="ks-tl-header">
                    <i style={{ background: track.accent }} />
                    <span>{track.label}</span>
                  </div>
                  <div className="ks-tl-lane">
                    {clips.map((clip) => {
                      const isFresh = elapsed - clip.t < 1.25;
                      return (
                        <div
                          key={clip.clipId}
                          data-beam-clip={clip.clipId}
                          className={`ks-tl-clip ${isFresh ? "fresh" : ""} ${isAudio ? "waveform" : ""}`}
                          onClick={() => handover(clip.layerId, clip.startFrame)}
                          role="button"
                          tabIndex={0}
                          title={`${clip.clipLabel}（点击在真实工作台选中并精修）`}
                          style={{
                            left: `calc(${clip.clipStartPct}% + 1.5px)`,
                            width: `calc(${clip.clipWidthPct}% - 3px)`,
                            borderColor: clip.color,
                            background: `${clip.color}28`,
                            boxShadow: isFresh ? `0 0 18px ${clip.color}99` : "none",
                            cursor: "pointer",
                          }}
                        >
                          <span className="ks-clip-title">{clip.clipLabel}</span>
                          {isAudio ? (
                            <div className="ks-wave-bars" aria-hidden="true">
                              {Array.from({ length: 24 }, (_, i) => (
                                <i
                                  key={i}
                                  style={{
                                    height: `${28 + ((i * 37 + Math.round(clip.clipStartPct) * 7) % 66)}%`,
                                    background: clip.color,
                                  }}
                                />
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {visualMode !== "swarm" && beams.length > 0 ? (
          <svg
            className="ks-beam-svg"
            width={stageSize.width}
            height={stageSize.height}
            viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}
            aria-hidden="true"
          >
            <defs>
              <filter id="ks-neon-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {beams.map((b, idx) => {
              const midX = b.x1 + (b.x2 - b.x1) * 0.45;
              const d = `M ${b.x1} ${b.y1} C ${midX} ${b.y1}, ${midX} ${b.y2}, ${b.x2} ${b.y2}`;
              const isLatest = idx === beams.length - 1;
              return (
                <g key={b.id} filter="url(#ks-neon-glow)">
                  <path d={d} fill="none" stroke={b.color} strokeOpacity={isLatest ? "0.42" : "0.24"} strokeWidth={isLatest ? "7" : "4.5"} />
                  <path
                    d={d}
                    className="ks-beam-flow"
                    fill="none"
                    stroke={isLatest ? "#FEF08A" : b.color}
                    strokeWidth={isLatest ? "3" : "2.2"}
                    strokeDasharray={isLatest ? "14 8" : "10 8"}
                  />
                  <circle cx={b.x1} cy={b.y1} r={isLatest ? "5.5" : "4"} fill={isLatest ? "#FEF08A" : b.color} />
                  <circle cx={b.x2} cy={b.y2} r={isLatest ? "6.5" : "5"} fill={isLatest ? "#FACC15" : b.color} />
                  {isLatest ? (
                    <circle
                      cx={b.x2}
                      cy={b.y2}
                      r="14"
                      fill="none"
                      stroke="#FEF08A"
                      strokeWidth="2.2"
                      className="ks-beam-impact-ring"
                    />
                  ) : null}
                </g>
              );
            })}
          </svg>
        ) : null}

        {visualMode !== "beams" ? (
          <div className="ks-swarm-layer" aria-hidden="true">
            <svg className="ks-cursor-tether" width={stageSize.width} height={stageSize.height} viewBox={`0 0 ${stageSize.width} ${stageSize.height}`}>
              <line
                x1={codeCursor.x + 6}
                y1={codeCursor.y + 8}
                x2={codeCursor.ax}
                y2={codeCursor.ay}
                stroke={codeCursor.color}
                strokeOpacity={codeCursor.grabbing ? 0.55 : 0.22}
                strokeWidth="1.6"
                strokeDasharray={codeCursor.grabbing ? "5 4" : "3 6"}
              />
            </svg>
            <div
              className={`ks-code-cursor ${codeCursor.clicking ? "clicking" : ""} ${codeCursor.grabbing ? "grabbing" : ""}`}
              style={{
                transform: `translate3d(${codeCursor.x.toFixed(1)}px, ${codeCursor.y.toFixed(1)}px, 0)`,
                color: codeCursor.color,
              }}
            >
              {codeCursor.clicking ? <span className="ks-click-ripple" style={{ borderColor: codeCursor.color }} /> : null}
              <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor">
                <path d="M4.2 1.8 4.2 17.6 8.6 13.7 11.8 21.4 15 20 11.9 12.4 18.2 12.2Z" stroke="#fff" strokeWidth="1.7" strokeLinejoin="round" />
              </svg>
              <em style={{ background: codeCursor.color }}>{codeCursor.label}</em>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Docked AI Code-to-Timeline Generator Panel (mounted inside left Resource Panel -> "代码流" tab).
 * Shows authentic syntax-highlighted motion/PIP/caption generation commands streaming into the real timeline.
 */
export function AICodeStreamPanel({
  artifact,
  currentFrame,
  replaying,
  replaySpeed,
  revealedCount,
  onToggleReplay,
  onChangeSpeed,
  onSelectStep,
  onOpenFullscreenShowcase,
}: {
  artifact: VisualArtifact;
  currentFrame: number;
  replaying: boolean;
  replaySpeed: 1 | 2 | 4;
  revealedCount: number;
  onToggleReplay: () => void;
  onChangeSpeed: (speed: 1 | 2 | 4) => void;
  onSelectStep: (layerId: string, startFrame: number) => void;
  onOpenFullscreenShowcase: () => void;
}) {
  const steps = useMemo(() => {
    const raw = buildStepsFromArtifact(artifact);
    return [...raw].sort((a, b) => a.startFrame - b.startFrame);
  }, [artifact]);

  const activeIdx = useMemo(() => {
    let idx = 0;
    for (let i = 0; i < steps.length; i++) {
      if ((steps[i]?.startFrame ?? 0) <= currentFrame) idx = i;
    }
    return idx;
  }, [steps, currentFrame]);

  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRowRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeIdx]);

  const progressPct = steps.length > 0 ? Math.round(((replaying ? revealedCount : activeIdx + 1) / steps.length) * 100) : 0;

  return (
    <div className="kanvis-code-stream-panel">
      <div className="kcs-header">
        <div className="kcs-file-row">
          <span className={`kcs-dot ${replaying ? "live" : ""}`} />
          <strong>autocut.motion.ts</strong>
          <em>{replaying ? `${revealedCount}/${steps.length}` : `${steps.length} 轨`}</em>
        </div>
        <div className="kcs-progress-bar">
          <i style={{ width: `${Math.min(100, Math.max(4, progressPct))}%` }} />
        </div>
        <div className="kcs-controls">
          <button
            type="button"
            className={`kcs-play-btn ${replaying ? "stop" : ""}`}
            onClick={onToggleReplay}
          >
            {replaying ? <><Pause size={12} /> 结束并接管</> : <><Play size={12} /> 代码建轨回放</>}
          </button>
          <div className="kcs-speed-group">
            {([1, 2, 4] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                className={replaySpeed === sp ? "active" : ""}
                onClick={() => onChangeSpeed(sp)}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="kcs-code-list">
        {steps.map((step, idx) => {
          const isCurrent = idx === activeIdx;
          const isDone = replaying ? step.startFrame <= currentFrame : idx < activeIdx;
          return (
            <button
              key={step.clipId}
              ref={isCurrent ? activeRowRef : undefined}
              data-code-origin-active={isCurrent ? "true" : undefined}
              data-code-layer-id={step.layerId}
              type="button"
              className={`kcs-code-row ${isCurrent ? "current" : isDone ? "done" : "pending"}`}
              onClick={() => onSelectStep(step.layerId, step.startFrame)}
              title={`${step.clipLabel} · 点击定位并精修该图层`}
            >
              <span className="kcs-ln">{String(idx + 1).padStart(2, "0")}</span>
              <div className="kcs-code-body">
                <code>{step.code}</code>
                <small>{step.clipLabel}</small>
              </div>
              <i className="kcs-tag-dot" style={{ background: step.color }} />
            </button>
          );
        })}
      </div>

      <div className="kcs-footer">
        <button type="button" className="kcs-fullscreen-btn" onClick={onOpenFullscreenShowcase}>
          <Sparkles size={13} /> 打开全屏演示并导出动画 MP4
        </button>
      </div>
    </div>
  );
}

/**
 * Real-time Code-to-Timeline Laser Arc FX mounted cleanly over EditorShell:
 * Launches a sleek curved laser arc FROM the active code line in the left Code Stream panel
 * INTO the newly materialized clip on the bottom timeline — NEVER covering top buttons or the speaker's face!
 */
export function LiveAIEditFX({
  active,
  triggerKey,
  label,
}: {
  active: boolean;
  triggerKey: number;
  label?: string;
}) {
  const [bursting, setBursting] = useState(false);
  const [arcs, setArcs] = useState<Array<{ id: string; sx: number; sy: number; tx: number; ty: number; color: string }>>([]);
  const prevKey = useRef(triggerKey);
  const stopTimerRef = useRef<number | null>(null);

  const resolveCodeOrigin = () => {
    if (typeof document === "undefined") return { x: 248, y: 320 };
    const activeCodeEl = document.querySelector<HTMLElement>('[data-code-origin-active="true"]');
    if (activeCodeEl) {
      const r = activeCodeEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return { x: r.right - 6, y: r.top + r.height * 0.5 };
      }
    }
    const leftPanel = document.querySelector<HTMLElement>(".resource-panel");
    if (leftPanel) {
      const r = leftPanel.getBoundingClientRect();
      if (r.width > 0) return { x: r.right - 4, y: Math.min(window.innerHeight - 310, r.top + 240) };
    }
    return { x: 28, y: window.innerHeight - 300 };
  };

  const fireBurst = (layerId?: string, color = "#38BDF8") => {
    if (typeof document === "undefined") return;
    if (layerId) {
      const clipEl = document.querySelector<HTMLElement>(`[data-layer-id="${layerId}"]`);
      if (clipEl) {
        clipEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
        const r = clipEl.getBoundingClientRect();
        const origin = resolveCodeOrigin();
        if (r.width > 0 && r.height > 0) {
          setBursting(true);
          setArcs((prev) => [
            ...prev.filter((item) => item.id !== layerId).slice(-2),
            {
              id: layerId,
              sx: origin.x,
              sy: origin.y,
              tx: r.left + Math.min(42, r.width * 0.45),
              ty: r.top + r.height * 0.5,
              color,
            },
          ]);
        }
      }
    }
    if (stopTimerRef.current !== null) window.clearTimeout(stopTimerRef.current);
    stopTimerRef.current = window.setTimeout(() => {
      setBursting(false);
      setArcs([]);
    }, 1_350);
  };

  useEffect(() => {
    if (!active) return;
    if (triggerKey === prevKey.current) return;
    prevKey.current = triggerKey;
  }, [active, triggerKey, label]);

  useEffect(() => {
    if (!active) return;
    const source = new EventSource("/api/events");
    const onTrace = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(String(ev.data)) as { layerId?: string; color?: string };
        fireBurst(data.layerId, data.color ?? "#38BDF8");
      } catch {
        // ignore malformed trace
      }
    };
    const onCustomTrace = (ev: Event) => {
      const detail = (ev as CustomEvent<{ layerId?: string; color?: string }>).detail;
      if (detail?.layerId) {
        fireBurst(detail.layerId, detail.color ?? "#38BDF8");
      }
    };
    source.addEventListener("ai-trace", onTrace as EventListener);
    window.addEventListener("kanvis:live-trace", onCustomTrace);
    source.onerror = () => source.close();
    return () => {
      source.close();
      window.removeEventListener("kanvis:live-trace", onCustomTrace);
      if (stopTimerRef.current !== null) window.clearTimeout(stopTimerRef.current);
    };
  }, [active]);

  if (!active || !bursting || arcs.length === 0) return null;

  const w = typeof window !== "undefined" ? window.innerWidth : 1440;
  const h = typeof window !== "undefined" ? window.innerHeight : 900;

  return (
    <div className="ks-live-fx-overlay" aria-hidden="true">
      <svg className="ks-beam-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <filter id="kanvis-code-arc-glow" x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {arcs.map((arc, idx) => {
          const isLatest = idx === arcs.length - 1;
          // Route smoothly down the left gutter into the timeline row — never cutting across the center preview face!
          const gutterY = Math.max(arc.sy + 90, arc.ty - 48);
          const c1x = arc.sx + 44;
          const c1y = gutterY;
          const c2x = Math.max(arc.sx + 60, arc.tx - 72);
          const c2y = arc.ty - 22;
          const d = `M ${arc.sx} ${arc.sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${arc.tx} ${arc.ty}`;
          return (
            <g key={`${arc.id}-${idx}`} filter="url(#kanvis-code-arc-glow)">
              <path d={d} fill="none" stroke={arc.color} strokeOpacity={isLatest ? "0.35" : "0.14"} strokeWidth={isLatest ? "5.5" : "3"} />
              <path
                d={d}
                className="ks-beam-flow"
                fill="none"
                stroke={isLatest ? "#FEF08A" : arc.color}
                strokeWidth={isLatest ? "2.4" : "1.6"}
                strokeOpacity={isLatest ? "0.95" : "0.45"}
                strokeDasharray="10 7"
              />
              <circle cx={arc.sx} cy={arc.sy} r={isLatest ? "4.5" : "3"} fill={isLatest ? "#FEF08A" : arc.color} />
              <circle cx={arc.tx} cy={arc.ty} r={isLatest ? "6" : "4"} fill={isLatest ? "#FEF08A" : arc.color} />
              {isLatest ? (
                <circle cx={arc.tx} cy={arc.ty} r="13" fill="none" stroke="#FEF08A" strokeWidth="2" className="ks-beam-impact-ring" />
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
