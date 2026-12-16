import { Maximize2, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Rnd } from "react-rnd";

import { getMotionCatalogItem, renderMotionComponentSvg, type Asset, type Caption, type EditableLayer, type EditableLayerPatch, type VisualArtifact } from "@visualhyper/core";

import { hasTextDraftChanged, isTextEditCancelShortcut, isTextEditSaveShortcut } from "./text-editing";
import { resolveTrackControls, useEditorStore } from "../store";

export type LayerPreviewDraft = {
  sequence: number;
  layerId: string;
  patch: EditableLayerPatch;
};

export function ArtifactCanvas({
  artifact,
  assets,
  videoSrc,
  previewUrl,
  selectedLayerId,
  selectedLayerIds,
  onSelect,
  onSelectMany,
  onCommit,
  currentFrame,
  playing,
  previewDraft,
  captions,
  onCaptionCommit,
  onTimeChange,
  onPlayingChange,
  // M4 任务 4：hover 预览帧（来自时间线标尺 hover）。非 null 时，预览 iframe/video 临时 SEEK
  // 到该帧且强制暂停；null 时恢复到 currentFrame。播放头位置不受影响（剪映语义：hover 预览
  // 不移动播放头，离开标尺自动回到当前帧）。
  hoverPreviewFrame,
}: {
  artifact: VisualArtifact;
  assets: Asset[];
  videoSrc: string | null;
  previewUrl: string;
  selectedLayerId: string;
  selectedLayerIds: string[];
  onSelect: (layerId: string) => void;
  onSelectMany: (layerIds: string[]) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
  currentFrame: number;
  playing: boolean;
  previewDraft: LayerPreviewDraft | null;
  captions: Caption[];
  onCaptionCommit: (captionId: string, text: string) => Promise<boolean>;
  onTimeChange: (frame: number) => void;
  onPlayingChange: (playing: boolean) => void;
  hoverPreviewFrame?: number | null;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewRef = useRef<HTMLIFrameElement>(null);
  const previewAudioRef = useRef<HTMLVideoElement>(null);
  const previewAudioStarting = useRef(false);
  // 预览缩放模式：'fit'=适配窗口，'actual'=100% 实际尺寸，或具体数值
  const [scaleMode, setScaleMode] = useState<"fit" | "actual">("fit");
  const [userScale, setUserScale] = useState(1);
  const [scale, setScale] = useState(1);
  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [previewAudioSrc, setPreviewAudioSrc] = useState("");
  // Preview bridge 版本协商：0=未知，3=支持 transition/effects
  // iframe 加载后通过 BRIDGE_READY/PONG 上报版本，UI 侧据此判断能力
  const [bridgeVersion, setBridgeVersion] = useState(0);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const canvas = artifact.canvas;
  // M4 任务 4：hover 预览帧优先于 currentFrame。预览 iframe/video SEEK 到该帧；
  // 播放头位置（currentFrame）不受影响，hover 离开后回到 currentFrame。
  const effectiveFrame = hoverPreviewFrame ?? currentFrame;
  // SRT 导入提交后的 project 更新可能与外层 artifact 刷新交错。直接订阅项目字幕，
  // 在父组件传入的快照尚未刷新时仍可立即显示当前字幕；两者一致时优先用显式 prop。
  const storeCaptions = useEditorStore((store) => store.project.captions);
  const captionSource = captions.length ? captions : storeCaptions;
  const captionTimeMs = canvas ? effectiveFrame / canvas.fps * 1_000 : -1;
  const activeCaption = canvas
    ? captionSource.find((caption) => captionTimeMs >= Number(caption.startMs) && captionTimeMs < Number(caption.endMs))
    : undefined;
  // 严格 guard：previewUrl 必须为有效 http(s) URL 才允许计算 origin 并 postMessage
  const safePreviewUrl = previewUrl && /^https?:\/\//.test(previewUrl) ? previewUrl : "";
  const previewOrigin = safePreviewUrl ? new URL(safePreviewUrl).origin : "*";
  // 轨道控件状态（mute/hide/solo）：从全局 store 读取，影响预览显示与音频
  const trackControls = useEditorStore((store) => store.trackControls);
  // 若任一音频轨道被静音，预览音频也静音（粗粒度，单轨静音需要 preview iframe 支持）
  const anyAudioMuted = artifact.editableLayers.some((layer) => layer.kind === "audio" && resolveTrackControls(layer.id, layer.kind, trackControls).muted);
  const baseUnderlayLayerId = videoSrc && canvas
    ? artifact.editableLayers.find((layer) => !layer.deleted && layer.kind === "video" && layer.startFrame === 0 && !layer.borderRadius && layer.width >= canvas.width && layer.height >= canvas.height)?.id
    : undefined;
  const activeImportedAudio = artifact.editableLayers.filter((layer) => !layer.deleted && layer.visible && layer.assetId
    && effectiveFrame >= layer.startFrame && effectiveFrame < layer.startFrame + layer.durationFrames)
    .map((layer) => ({ layer, asset: assets.find((asset) => asset.id === layer.assetId) }))
    .filter((entry): entry is { layer: EditableLayer; asset: Asset } => Boolean(entry.asset) && entry.asset!.kind === "audio");
  const activeBackdropBlur = artifact.editableLayers.reduce((maxBlur, layer) => {
    if (layer.deleted || !layer.visible || layer.kind !== "motion-component") return maxBlur;
    if (effectiveFrame < layer.startFrame || effectiveFrame >= layer.startFrame + layer.durationFrames) return maxBlur;
    const blur = Number((layer.motionProps as Record<string, unknown> | undefined)?.backdropBlur ?? 0);
    return Number.isFinite(blur) && blur > maxBlur ? blur : maxBlur;
  }, 0);

  // 滚轮缩放：Ctrl/Cmd + 滚轮 = 以鼠标位置为中心缩放
  // 标记用户主动缩放，避免 ResizeObserver 在用户缩放后被 fit 计算覆盖
  const userZoomed = useRef(false);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || !canvas) return;
    // fit 模式：按窗口比例自动缩放，去掉旧版 Math.max(1, ...) 下限避免竖屏视频溢出
    // 但用户主动 Ctrl+滚轮缩放过的话，保留用户缩放值，不被 resize 覆盖
    const update = () => {
      if (scaleMode === "fit") {
        const fitScale = Math.min(
          (shell.clientWidth - 32) / canvas.width,
          (shell.clientHeight - 54) / canvas.height,
        );
        const safeFit = fitScale > 0 ? fitScale : 0.1;
        if (userZoomed.current) {
          // 用户已主动缩放：保留 scale，不被 fit 计算覆盖
          return;
        }
        setScale(safeFit);
        setUserScale(safeFit);
      } else {
        // actual 模式：100% 实际尺寸，由用户通过拖拽平移查看
        setScale(1);
        setUserScale(1);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [canvas, scaleMode]);

  const onWheelZoom = (event: WheelEvent) => {
    if (!canvas || !shellRef.current) return;
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const delta = event.deltaY > 0 ? 0.9 : 1.1;
    setUserScale((prev) => {
      const next = Math.max(0.1, Math.min(4, prev * delta));
      setScale(next);
      return next;
    });
    userZoomed.current = true;
  };
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    shell.addEventListener("wheel", onWheelZoom, { passive: false });
    return () => shell.removeEventListener("wheel", onWheelZoom);
  }, [canvas]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !canvas) return;
    // M4 任务 4：video fallback 路径也跟随 hover 预览帧
    const time = effectiveFrame / canvas.fps;
    if (Math.abs(video.currentTime - time) > .08) video.currentTime = time;
  }, [canvas, effectiveFrame]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      onPlayingChange(!playing);
      return;
    }
    if (playing) void video.play().catch(() => onPlayingChange(false));
    else video.pause();
  }, [onPlayingChange, playing]);
  useEffect(() => {
    setPreviewAudioSrc("");
    setBridgeVersion(0);
    if (!safePreviewUrl) return;
    const receive = (event: MessageEvent) => {
      if (event.source !== previewRef.current?.contentWindow || event.origin !== previewOrigin) return;
      const message = event.data as { type?: unknown; audioSrc?: unknown; bridgeVersion?: unknown } | null;
      if (!message) return;
      // 版本协商：BRIDGE_READY（iframe 主动上报）和 PONG（响应 PING）
      if ((message.type === "KANVIS_PREVIEW_BRIDGE_READY" || message.type === "KANVIS_PREVIEW_PONG") && typeof message.bridgeVersion === "number") {
        setBridgeVersion(message.bridgeVersion);
      }
      if (message.type !== "KANVIS_PREVIEW_MEDIA" || typeof message.audioSrc !== "string") return;
      setAudioBlocked(false);
      setPreviewAudioSrc(resolvePreviewMediaUrl(safePreviewUrl, message.audioSrc));
    };
    window.addEventListener("message", receive);
    // 主动探测 bridge 版本（iframe 可能已加载，PING 触发 PONG 响应）
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_PING" }, previewOrigin);
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_DISCOVER_MEDIA" }, previewOrigin);
    return () => window.removeEventListener("message", receive);
  }, [previewOrigin, safePreviewUrl]);
  // 版本协商结果：bridgeVersion < 3 时不支持转场/特效预览，输出开发警告
  useEffect(() => {
    if (bridgeVersion > 0 && bridgeVersion < 3) {
      console.warn(`[Kanvis] Preview bridge v${bridgeVersion} 不支持转场/特效实时预览，请刷新预览或更新 HyperFrames 引擎。`);
    }
  }, [bridgeVersion]);
  useEffect(() => {
    const audio = previewAudioRef.current;
    if (!audio || !canvas) return;
    const time = currentFrame / canvas.fps;
    // 任一音频轨道被静音时，预览整体静音（单轨静音需 preview iframe 支持）
    const effectiveMuted = muted || anyAudioMuted;
    audio.muted = effectiveMuted;
    if (Math.abs(audio.currentTime - time) > (playing ? .22 : .04)) audio.currentTime = time;
    if (!playing) { previewAudioStarting.current = false; audio.pause(); return; }
    if (audio.paused && !previewAudioStarting.current && !audioBlocked) {
      previewAudioStarting.current = true;
      void audio.play().then(() => { previewAudioStarting.current = false; setAudioBlocked(false); }).catch((error: unknown) => {
        previewAudioStarting.current = false;
        console.warn("KANVIS_PREVIEW_AUDIO_PLAY_FAILED", error);
        setAudioBlocked(true);
      });
    }
  }, [anyAudioMuted, audioBlocked, canvas, currentFrame, muted, playing, previewAudioSrc]);
  useEffect(() => {
    if (!canvas || !playing) return;
    if (!previewUrl && videoRef.current) return;
    const startedAt = performance.now();
    const startFrame = currentFrame;
    let animationFrame = 0;
    const tick = (now: number) => {
      const nextFrame = Math.min(canvas.durationFrames - 1, startFrame + Math.floor((now - startedAt) * canvas.fps / 1_000));
      onTimeChange(nextFrame);
      if (nextFrame >= canvas.durationFrames - 1) { onPlayingChange(false); return; }
      animationFrame = requestAnimationFrame(tick);
    };
    animationFrame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrame);
  // currentFrame is intentionally captured only when playback starts.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas, onPlayingChange, onTimeChange, playing, previewUrl]);
  useEffect(() => {
    if (!safePreviewUrl || !canvas) return;
    // M4 任务 4：hover 预览帧优先。effectiveFrame = hoverPreviewFrame ?? currentFrame，
    // hover 时 iframe SEEK 到 hover 帧（playing 由 EditorShell 在 onHoverPreview 中置 false）。
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SEEK", time: effectiveFrame / canvas.fps, playing, muted: muted || anyAudioMuted }, previewOrigin);
  }, [anyAudioMuted, canvas, effectiveFrame, muted, playing, previewOrigin, safePreviewUrl]);
  useEffect(() => {
    if (!canvas) return;
    const media = shellRef.current?.querySelectorAll<HTMLMediaElement>(".kanvis-imported-media") ?? [];
    media.forEach((element) => {
      const startFrame = Number(element.dataset.startFrame ?? 0);
      const mediaStartFrame = Number(element.dataset.mediaStartFrame ?? 0);
      const target = Math.max(0, (effectiveFrame - startFrame + mediaStartFrame) / canvas.fps);
      if (Math.abs(element.currentTime - target) > (playing ? 0.2 : 0.04)) { try { element.currentTime = target; } catch {} }
      element.muted = muted || anyAudioMuted;
      if (playing) void element.play().catch(() => undefined); else element.pause();
    });
  }, [activeImportedAudio.length, anyAudioMuted, canvas, effectiveFrame, muted, playing]);
  useEffect(() => {
    if (!safePreviewUrl) return;
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SYNC_LAYERS", layers: artifact.editableLayers }, previewOrigin);
  }, [artifact.editRevision, artifact.editableLayers, previewOrigin, safePreviewUrl]);
  // B3 修复:把 UI 层的 trackControls(hidden/muted)同步给 preview iframe，
  // 不然小眼睛在 UI 上变了但 engine 里的元素不会消失
  useEffect(() => {
    if (!safePreviewUrl) return;
    const serialized: Record<string, { hidden: boolean; muted: boolean }> = {};
    artifact.editableLayers.forEach((layer) => {
      const resolved = resolveTrackControls(layer.id, layer.kind, trackControls);
      if (resolved.hidden || resolved.muted) serialized[layer.id] = resolved;
    });
    previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SYNC_TRACK_CONTROLS", trackControls: serialized }, previewOrigin);
  }, [artifact.editableLayers, previewOrigin, safePreviewUrl, trackControls]);
  useEffect(() => {
    if (!safePreviewUrl || !previewDraft) return;
    previewRef.current?.contentWindow?.postMessage({
      type: "KANVIS_PREVIEW_LAYER_DRAFT",
      layer: { id: previewDraft.layerId, ...previewDraft.patch },
    }, previewOrigin);
  }, [previewDraft, previewOrigin, safePreviewUrl]);

  if (!canvas) return <div className="artifact-canvas-empty">该视频没有声明可编辑画布。</div>;
  const stagePoint = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
  };
  const finishMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!marquee) return;
    const point = stagePoint(event);
    const left = Math.min(marquee.x0, point.x), right = Math.max(marquee.x0, point.x);
    const top = Math.min(marquee.y0, point.y), bottom = Math.max(marquee.y0, point.y);
    if (right - left < 4 && bottom - top < 4) onSelectMany([]);
    else onSelectMany(artifact.editableLayers.filter((layer) => !layer.deleted && layer.visible && currentFrame >= layer.startFrame && currentFrame < layer.startFrame + layer.durationFrames && layer.x < right && layer.x + layer.width > left && layer.y < bottom && layer.y + layer.height > top).map((layer) => layer.id));
    setMarquee(null);
    event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const togglePlayback = () => {
    if (safePreviewUrl) {
      const nextPlaying = !playing;
      const audio = previewAudioRef.current;
      if (audio) {
        audio.currentTime = currentFrame / canvas.fps;
        if (nextPlaying && audio.paused) {
          previewAudioStarting.current = true;
          audio.muted = muted;
          void audio.play().then(() => { previewAudioStarting.current = false; setAudioBlocked(false); }).catch((error: unknown) => {
            previewAudioStarting.current = false;
            console.warn("KANVIS_PREVIEW_AUDIO_PLAY_FAILED", error);
            setAudioBlocked(true);
          });
        } else if (!nextPlaying) { previewAudioStarting.current = false; audio.pause(); }
      }
      previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SEEK", time: currentFrame / canvas.fps, playing: nextPlaying, muted }, previewOrigin);
      onPlayingChange(nextPlaying);
      return;
    }
    const video = videoRef.current;
    if (!video) {
      onPlayingChange(!playing);
      return;
    }
    if (video.paused) {
      void video.play().then(() => onPlayingChange(true)).catch(() => onPlayingChange(false));
    } else {
      video.pause();
      onPlayingChange(false);
    }
  };
  const toggleAudio = () => {
    const audio = previewAudioRef.current;
    if (audioBlocked && !muted && audio) {
      previewAudioStarting.current = true;
      audio.muted = false;
      void audio.play().then(() => { previewAudioStarting.current = false; setAudioBlocked(false); }).catch((error: unknown) => {
        previewAudioStarting.current = false;
        console.warn("KANVIS_PREVIEW_AUDIO_PLAY_FAILED", error);
        setAudioBlocked(true);
      });
      return;
    }
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (audio) audio.muted = nextMuted;
  };
  return (
    <div className="artifact-canvas-shell" ref={shellRef}>
      <div
        className="artifact-canvas-stage"
        onPointerDown={(event) => { if (event.target !== event.currentTarget && !(event.target as HTMLElement).classList.contains("artifact-canvas-dim")) return; const point = stagePoint(event); setMarquee({ x0: point.x, y0: point.y, x1: point.x, y1: point.y }); event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerMove={(event) => { if (!marquee) return; const point = stagePoint(event); setMarquee((current) => current ? { ...current, x1: point.x, y1: point.y } : null); }}
        onPointerUp={finishMarquee}
        style={{ width: canvas.width, height: canvas.height, transform: `translate(-50%, -50%) scale(${scale})` }}
      >
        {/* 互斥渲染：safePreviewUrl（实时引擎 iframe，http 已校验）优先，videoSrc（成片播放 video）兜底。
         * 关键：即使 prop 为空字符串也不能挂元素——<video src=""> 会让浏览器解析为相对路径，
         * 发起 /api/artifact-output?index=0 这种无效请求并以 ERR_ABORTED 结束。
         */}
        {safePreviewUrl ? (
          <iframe
            allow="autoplay"
            className="artifact-canvas-video artifact-live-composition"
            onLoad={() => {
              previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_DISCOVER_MEDIA" }, previewOrigin);
              previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SYNC_LAYERS", layers: artifact.editableLayers }, previewOrigin);
              previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_SEEK", time: currentFrame / canvas.fps, playing, muted }, previewOrigin);
              if (previewDraft) previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_LAYER_DRAFT", layer: { id: previewDraft.layerId, ...previewDraft.patch } }, previewOrigin);
            }}
            ref={previewRef}
            src={safePreviewUrl}
            title="HyperFrames 实时特效画布"
          />
        ) : null}
        {/* 口播底片始终叠在实时监视器底层：即使 HyperFrames iframe 404/黑屏，也能看见人像 + SVG 动效。 */}
        {videoSrc && (videoSrc.startsWith("http") || videoSrc.startsWith("/api/")) ? (
          <video
            className={safePreviewUrl ? "kanvis-base-underlay" : "artifact-canvas-video"}
            controls={false}
            muted={muted}
            onEnded={() => onPlayingChange(false)}
            onPause={() => onPlayingChange(false)}
            onPlay={() => onPlayingChange(true)}
            onTimeUpdate={(event) => { if (!safePreviewUrl) onTimeChange(Math.round(event.currentTarget.currentTime * canvas.fps)); }}
            preload="auto"
            ref={videoRef}
            src={videoSrc}
            style={activeBackdropBlur > 0 ? { filter: `blur(${activeBackdropBlur}px)`, transform: "scale(1.03)" } : undefined}
          />
        ) : null}
        {/* previewAudioSrc 同样禁止空字符串挂载；http/https 同源或本引擎相对路径才允许 */}
        {previewAudioSrc && (previewAudioSrc.startsWith("http") || previewAudioSrc.startsWith("/")) ? (
          <video aria-hidden="true" className="artifact-preview-audio-source" muted={muted} playsInline preload="auto" ref={previewAudioRef} src={previewAudioSrc} />
        ) : null}
        {activeImportedAudio.map(({ layer, asset }) => (
          <audio className="kanvis-imported-media" data-media-start-frame={layer.mediaStartFrame ?? 0} data-start-frame={layer.startFrame} key={layer.id} preload="metadata" src={`/api/assets/file?id=${encodeURIComponent(asset.id)}`} />
        ))}
        <div className="artifact-canvas-dim" />
        {artifact.editableLayers
          .map((layer, orderIndex) => ({ layer, orderIndex }))
          .filter(({ layer }) => !layer.deleted && layer.visible
            && !resolveTrackControls(layer.id, layer.kind, trackControls).hidden
            && layer.allowedEdits.some((property) => ["x", "y", "width", "height", "rotation", "opacity", "visible", "locked", "text", "motionProps"].includes(property))
            && effectiveFrame >= layer.startFrame
            && effectiveFrame < layer.startFrame + layer.durationFrames)
          .map(({ layer, orderIndex }) => {
            const layerAsset = layer.assetId ? assets.find((asset) => asset.id === layer.assetId) : undefined;
            const zIndex = layer.id === baseUnderlayLayerId
              ? 2
              : layer.kind === "caption"
                ? 90 + orderIndex
                : 10 + orderIndex;
            return (
          <LayerBox
            key={layer.id}
            layer={layer}
            asset={layer.id === baseUnderlayLayerId ? undefined : layerAsset}
            zIndex={zIndex}
            currentFrame={effectiveFrame}
            playing={playing}
            fps={canvas.fps}
            scale={scale}
            isLiveEngine={Boolean(safePreviewUrl)}
            selected={layer.id === selectedLayerId}
            activeCaption={layer.kind === "caption" ? activeCaption : undefined}
            onSelect={() => onSelect(layer.id)}
            onDraft={(patch) => previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_LAYER_DRAFT", layer: { id: layer.id, ...patch } }, previewOrigin)}
            onCommit={(patch) => onCommit(layer.id, patch)}
            onCaptionDraft={(caption) => previewRef.current?.contentWindow?.postMessage({ type: "KANVIS_PREVIEW_CAPTION_DRAFT", caption }, previewOrigin)}
            onCaptionCommit={onCaptionCommit}
            onBeginCaptionEdit={() => onPlayingChange(false)}
          />
            );
          })}
        {marquee ? <div className="artifact-canvas-marquee" style={{ left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }}><span>{selectedLayerIds.length ? `${selectedLayerIds.length} 个已选` : "框选图层"}</span></div> : null}
      </div>
      <div className="artifact-playback-controls">
        <button aria-label="后退五秒" onClick={() => { onPlayingChange(false); onTimeChange(Math.max(0, currentFrame - canvas.fps * 5)); }} type="button"><SkipBack size={14} /></button>
        <button aria-label={playing ? "暂停预览" : "播放预览"} className="primary" onClick={togglePlayback} type="button">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <button aria-label="前进五秒" onClick={() => { onPlayingChange(false); onTimeChange(Math.min(canvas.durationFrames - 1, currentFrame + canvas.fps * 5)); }} type="button"><SkipForward size={14} /></button>
        <span>{formatPlaybackTime(currentFrame / canvas.fps)} / {formatPlaybackTime(canvas.durationFrames / canvas.fps)}</span>
        <input aria-label="预览进度" max={canvas.durationFrames - 1} min={0} onChange={(event) => { onPlayingChange(false); onTimeChange(Number(event.target.value)); }} type="range" value={currentFrame} />
        <button aria-label={audioBlocked && !muted ? "启用声音" : muted ? "打开声音" : "静音"} onClick={toggleAudio} type="button">{muted || audioBlocked ? <VolumeX size={14} /> : <Volume2 size={14} />}</button>
        <button aria-label="全屏预览" onClick={() => void shellRef.current?.requestFullscreen()} type="button"><Maximize2 size={14} /></button>
        <span className="preview-zoom-divider" />
        <button aria-label={scaleMode === "fit" ? "当前适配窗口，点击切换到实际尺寸" : "当前实际尺寸，点击切换到适配窗口"} className={`preview-zoom-toggle ${scaleMode === "fit" ? "active" : ""}`} onClick={() => { setScaleMode((m) => { const next = m === "fit" ? "actual" : "fit"; if (next === "fit") userZoomed.current = false; return next; }); }} title="切换适配/实际尺寸（Ctrl+滚轮缩放）" type="button">{Math.round(scale * 100)}%</button>
      </div>
      {previewUrl ? <div className="artifact-live-badge">实时特效编辑 · {audioBlocked && !muted ? "点击启用声音" : muted ? "已静音" : "原声开启"}</div> : null}
    </div>
  );
}

export function resolvePreviewMediaUrl(previewUrl: string, candidate: string) {
  try {
    const base = new URL(previewUrl);
    const resolved = new URL(candidate, base);
    return resolved.origin === base.origin && ["http:", "https:"].includes(resolved.protocol) ? resolved.href : "";
  } catch { return ""; }
}

export function activeCaptionAtFrame(captions: Caption[], currentFrame: number, fps: number): Caption | undefined {
  if (!Number.isFinite(currentFrame) || !Number.isFinite(fps) || fps <= 0) return undefined;
  const timeMs = currentFrame / fps * 1_000;
  return captions.find((caption) => timeMs >= caption.startMs && timeMs < caption.endMs);
}

function formatPlaybackTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
}

function LayerBox({ layer, asset, zIndex, currentFrame, playing, fps, scale, isLiveEngine, selected, activeCaption, onSelect, onDraft, onCommit, onCaptionDraft, onCaptionCommit, onBeginCaptionEdit }: {
  layer: EditableLayer;
  asset?: Asset | undefined;
  zIndex: number;
  currentFrame: number;
  playing: boolean;
  fps: number;
  scale: number;
  isLiveEngine: boolean;
  selected: boolean;
  activeCaption?: Caption | undefined;
  onSelect: () => void;
  onDraft: (patch: EditableLayerPatch) => void;
  onCommit: (patch: EditableLayerPatch) => Promise<boolean>;
  onCaptionDraft: (caption: Pick<Caption, "id" | "text">) => void;
  onCaptionCommit: (captionId: string, text: string) => Promise<boolean>;
  onBeginCaptionEdit: () => void;
}) {
  const [draft, setDraft] = useState({ x: layer.x, y: layer.y, width: layer.width, height: layer.height });
  const [editingText, setEditingText] = useState(false);
  const [textDraft, setTextDraft] = useState(layer.text ?? "");
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null);
  const [captionDraft, setCaptionDraft] = useState("");
  const [savingText, setSavingText] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const savingTextRef = useRef(false);
  const textDraftRef = useRef(layer.text ?? "");
  const originalTextRef = useRef(layer.text ?? "");
  const editingTextRef = useRef(false);
  const editingCaptionIdRef = useRef<string | null>(null);
  const captionDraftRef = useRef("");
  const originalCaptionTextRef = useRef("");
  const onDraftRef = useRef(onDraft);
  const onCaptionDraftRef = useRef(onCaptionDraft);
  const interacting = useRef(false);
  onDraftRef.current = onDraft;
  onCaptionDraftRef.current = onCaptionDraft;
  useEffect(() => {
    if (!interacting.current) setDraft({ x: layer.x, y: layer.y, width: layer.width, height: layer.height });
  }, [layer.height, layer.width, layer.x, layer.y]);
  useEffect(() => {
    if (editingTextRef.current) return;
    const next = layer.text ?? "";
    originalTextRef.current = next;
    textDraftRef.current = next;
    setTextDraft(next);
  }, [layer.text]);
  useEffect(() => {
    if (!editingText && !editingCaptionId) return;
    const editor = textAreaRef.current;
    if (!editor) return;
    editor.focus();
    const end = editor.value.length;
    editor.setSelectionRange(end, end);
  }, [editingCaptionId, editingText]);
  useEffect(() => () => {
    if (editingTextRef.current) onDraftRef.current({ text: originalTextRef.current });
    if (editingCaptionIdRef.current) onCaptionDraftRef.current({ id: editingCaptionIdRef.current, text: originalCaptionTextRef.current });
  }, []);
  const canMove = !layer.locked && layer.allowedEdits.includes("x") && layer.allowedEdits.includes("y");
  const canResize = !layer.locked && layer.allowedEdits.includes("width") && layer.allowedEdits.includes("height");
  const canEditText = !layer.locked && typeof layer.text === "string" && layer.allowedEdits.includes("text");
  const canEditCaption = !layer.locked && layer.kind === "caption" && Boolean(activeCaption);
  const beginTextEdit = () => {
    if (!canEditText) return;
    onSelect();
    originalTextRef.current = layer.text ?? "";
    textDraftRef.current = layer.text ?? "";
    setTextDraft(layer.text ?? "");
    editingTextRef.current = true;
    setEditingText(true);
  };
  const beginCaptionEdit = () => {
    if (!canEditCaption || !activeCaption) return;
    onBeginCaptionEdit();
    onSelect();
    originalCaptionTextRef.current = activeCaption.text;
    captionDraftRef.current = activeCaption.text;
    setCaptionDraft(activeCaption.text);
    editingCaptionIdRef.current = activeCaption.id;
    setEditingCaptionId(activeCaption.id);
  };
  const cancelTextEdit = () => {
    if (savingTextRef.current) return;
    editingTextRef.current = false;
    setEditingText(false);
    setSavingText(false);
    textDraftRef.current = originalTextRef.current;
    setTextDraft(originalTextRef.current);
    onDraft({ text: originalTextRef.current });
  };
  const cancelCaptionEdit = () => {
    const id = editingCaptionIdRef.current;
    if (!id || savingTextRef.current) return;
    editingCaptionIdRef.current = null;
    setEditingCaptionId(null);
    setSavingText(false);
    captionDraftRef.current = originalCaptionTextRef.current;
    setCaptionDraft(originalCaptionTextRef.current);
    onCaptionDraft({ id, text: originalCaptionTextRef.current });
  };
  const saveTextEdit = async () => {
    if (savingTextRef.current) return;
    const next = textDraftRef.current;
    if (!hasTextDraftChanged(originalTextRef.current, next)) {
      cancelTextEdit();
      return;
    }
    savingTextRef.current = true;
    setSavingText(true);
    const saved = await onCommit({ text: next });
    savingTextRef.current = false;
    setSavingText(false);
    if (!saved) return;
    originalTextRef.current = next;
    editingTextRef.current = false;
    setEditingText(false);
  };
  const saveCaptionEdit = async () => {
    const id = editingCaptionIdRef.current;
    if (!id || savingTextRef.current) return;
    const next = captionDraftRef.current;
    if (!hasTextDraftChanged(originalCaptionTextRef.current, next)) {
      cancelCaptionEdit();
      return;
    }
    savingTextRef.current = true;
    setSavingText(true);
    const saved = await onCaptionCommit(id, next);
    savingTextRef.current = false;
    setSavingText(false);
    if (!saved) return;
    originalCaptionTextRef.current = next;
    editingCaptionIdRef.current = null;
    setEditingCaptionId(null);
  };
  const editing = editingText || Boolean(editingCaptionId);
  useEffect(() => {
    if (!editing) return;
    const saveWhenClickingOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && editorRef.current?.contains(target)) return;
      if (editingCaptionIdRef.current) void saveCaptionEdit();
      else if (editingTextRef.current) void saveTextEdit();
    };
    window.addEventListener("pointerdown", saveWhenClickingOutside, true);
    return () => window.removeEventListener("pointerdown", saveWhenClickingOutside, true);
  }, [captionDraft, editing, textDraft]);
  return (
    <Rnd
      bounds="parent"
      className={`artifact-layer-box kind-${layer.kind} ${selected ? "selected" : ""} ${layer.locked ? "locked" : ""} ${canEditText || canEditCaption ? "text-editable" : ""} ${editing ? "text-editing" : ""}`}
      data-layer-id={layer.id}
      {...(selected ? {
        resizeHandleClasses: {
          topLeft: "kanvis-rnd-handle corner tl",
          topRight: "kanvis-rnd-handle corner tr",
          bottomLeft: "kanvis-rnd-handle corner bl",
          bottomRight: "kanvis-rnd-handle corner br",
          top: "kanvis-rnd-handle edge top",
          bottom: "kanvis-rnd-handle edge bottom",
          left: "kanvis-rnd-handle edge left",
          right: "kanvis-rnd-handle edge right",
        },
      } : {})}
      disableDragging={!canMove || editing}
      enableResizing={canResize && selected && !editing}
      onClick={onSelect}
      onDoubleClick={(event: MouseEvent) => { event.stopPropagation(); if (canEditCaption) beginCaptionEdit(); else beginTextEdit(); }}
      onDrag={(_event, data) => { setDraft((value) => ({ ...value, x: data.x, y: data.y })); onDraft({ x: data.x, y: data.y }); }}
      onDragStart={() => { interacting.current = true; onSelect(); }}
      onDragStop={(_event, data) => { interacting.current = false; setDraft((value) => ({ ...value, x: data.x, y: data.y })); onCommit({ x: Math.round(data.x), y: Math.round(data.y) }); }}
      onResize={(_event, _direction, element, _delta, position) => { const next = { x: position.x, y: position.y, width: element.offsetWidth, height: element.offsetHeight }; setDraft(next); onDraft(next); }}
      onResizeStart={() => { interacting.current = true; onSelect(); }}
      onResizeStop={(_event, _direction, element, _delta, position) => { interacting.current = false; setDraft({ x: position.x, y: position.y, width: element.offsetWidth, height: element.offsetHeight }); onCommit({
        x: Math.round(position.x),
        y: Math.round(position.y),
        width: Math.round(element.offsetWidth),
        height: Math.round(element.offsetHeight),
      }); }}
      position={{ x: draft.x, y: draft.y }}
      scale={scale}
      size={{ width: draft.width, height: draft.height }}
      style={{ zIndex: editing ? 120 : zIndex }}
    >
      {editing ? <div className="artifact-layer-inline-editor" onDoubleClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} ref={editorRef}>
        <div className="artifact-layer-inline-heading"><strong>{editingCaptionId ? "编辑当前字幕" : "编辑画面文字"}</strong><span>输入时实时预览</span></div>
        <textarea
          aria-label={editingCaptionId ? `修改当前字幕：${originalCaptionTextRef.current}` : `修改${layer.name ?? layer.id}文案`}
          disabled={savingText}
          onChange={(event) => {
            const next = event.target.value;
            if (editingCaptionId) {
              captionDraftRef.current = next;
              setCaptionDraft(next);
              onCaptionDraft({ id: editingCaptionId, text: next });
            } else {
              textDraftRef.current = next;
              setTextDraft(next);
              onDraft({ text: next });
            }
          }}
          onKeyDown={(event) => {
            const key = { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing };
            if (isTextEditCancelShortcut(key)) { event.preventDefault(); if (editingCaptionId) cancelCaptionEdit(); else cancelTextEdit(); }
            else if (isTextEditSaveShortcut(key)) { event.preventDefault(); if (editingCaptionId) void saveCaptionEdit(); else void saveTextEdit(); }
          }}
          onBlur={() => requestAnimationFrame(() => {
            if (editorRef.current?.contains(document.activeElement)) return;
            if (editingCaptionIdRef.current) void saveCaptionEdit();
            else if (editingTextRef.current) void saveTextEdit();
          })}
          ref={textAreaRef}
          value={editingCaptionId ? captionDraft : textDraft}
        />
        <div className="artifact-layer-inline-actions"><span>Enter 或点击空白处完成 · Shift+Enter 换行 · Esc 取消</span><button disabled={savingText} onClick={editingCaptionId ? cancelCaptionEdit : cancelTextEdit} type="button">取消</button><button className="primary" disabled={savingText} onClick={() => editingCaptionId ? void saveCaptionEdit() : void saveTextEdit()} type="button">{savingText ? "保存中…" : "完成"}</button></div>
      </div> : (layer.kind === "motion-component" && Boolean(getMotionCatalogItem(layer.componentId))) ? <MotionComponentPreview layer={layer} currentFrame={currentFrame} fps={fps} /> : (layer.kind === "video" && asset) ? <LayerVideoPreview layer={layer} asset={asset} currentFrame={currentFrame} playing={playing} fps={fps} /> : (layer.kind === "image" && asset) ? (
        <img
          alt={asset.name}
          className="kanvis-layer-media"
          src={`/api/assets/file?id=${encodeURIComponent(asset.id)}`}
          style={{
            borderRadius: layer.borderRadius,
            objectFit: layer.objectFit ?? "cover",
            objectPosition: layer.objectPosition ?? "50% 50%",
            opacity: layer.opacity,
          }}
        />
      ) : (layer.kind === "caption" && activeCaption && !isLiveEngine) ? (
        <div className="kanvis-live-caption-wrap">
          <div
            className="kanvis-live-caption-box"
            style={{
              fontFamily: layer.textStyle?.fontFamily,
              fontSize: layer.textStyle?.fontSize,
              fontWeight: layer.textStyle?.fontWeight,
              color: layer.textStyle?.color,
              backgroundColor: layer.textStyle?.backgroundColor,
              textAlign: layer.textStyle?.textAlign,
            }}
          >
            {activeCaption.text}
          </div>
        </div>
      ) : isLiveEngine ? (
        selected ? (
          <div className="artifact-layer-floating-tag">
            {layer.name ?? layer.id}
            {canEditCaption || canEditText ? " · 双击改字 / 拖拽移位" : canMove ? " · 拖拽移位" : ""}
          </div>
        ) : null
      ) : selected ? (
        <div className="artifact-layer-floating-tag">
          {layer.name ?? layer.id} (切换实时预览可编辑原片特效)
        </div>
      ) : null}
    </Rnd>
  );
}

function LayerVideoPreview({ layer, asset, currentFrame, playing, fps }: { layer: EditableLayer; asset: Asset; currentFrame: number; playing: boolean; fps: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const src = `/api/assets/file?id=${encodeURIComponent(asset.id)}`;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rawTarget = Math.max(0, (currentFrame - layer.startFrame + (layer.mediaStartFrame ?? 0)) / Math.max(1, fps));
    const applySeek = () => {
      const clamped = Number.isFinite(el.duration) && el.duration > 0 ? Math.min(Math.max(0, el.duration - 0.04), rawTarget) : rawTarget;
      if (Math.abs(el.currentTime - clamped) > (playing ? 0.16 : 0.02)) {
        try { el.currentTime = clamped; } catch {}
      }
      if (playing) void el.play().catch(() => undefined);
      else el.pause();
    };
    if (el.readyState >= 1) applySeek();
    el.addEventListener("loadedmetadata", applySeek, { once: true });
    return () => el.removeEventListener("loadedmetadata", applySeek);
  }, [currentFrame, fps, layer.mediaStartFrame, layer.startFrame, playing, src]);
  const hasFrame = Boolean(layer.borderRadius) && !asset.mimeType?.includes("webm");
  return (
    <video
      className="kanvis-layer-media"
      muted
      playsInline
      preload="auto"
      ref={ref}
      src={src}
      style={{
        background: "transparent",
        borderRadius: layer.borderRadius,
        objectFit: layer.objectFit ?? "cover",
        objectPosition: layer.objectPosition ?? "50% 20%",
        opacity: layer.opacity,
        boxShadow: hasFrame ? "0 18px 46px rgba(15, 23, 42, 0.24)" : "none",
      }}
    />
  );
}

function MotionComponentPreview({ layer, currentFrame, fps }: { layer: EditableLayer; currentFrame: number; fps: number }) {
  const localFrame = Math.max(0, currentFrame - layer.startFrame);
  const markup = renderMotionComponentSvg({ componentId: layer.componentId ?? "TitleReveal", props: { ...(layer.motionProps ?? {}), fps, backgroundOpacity: layer.backgroundOpacity ?? .82 }, frame: localFrame, width: layer.width, height: layer.height });
  return <div className="kanvis-motion-component-svg" dangerouslySetInnerHTML={{ __html: markup }} />;
}
