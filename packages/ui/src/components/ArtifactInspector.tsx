// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

import { useEffect, useMemo, useRef, useState } from "react";

import type { AudioItem, EditableLayer, EditableLayerPatch, LayerEffects, LayerTransition, VisualArtifact } from "@visualhyper/core";
import { getMotionCatalogItem } from "@visualhyper/core";

import { ArrowRightLeft, Layers, Move, Sparkles, Type, Volume2 } from "lucide-react";

import { hasTextDraftChanged, isTextEditCancelShortcut, isTextEditSaveShortcut } from "./text-editing";
import { CaptionStyleEditor } from "./CaptionStyleEditor";
import { useEditorStore } from "../store";

/** Inspector 可折叠分组 ID。 */
type SectionId = "transform" | "caption-style" | "text" | "transition" | "effects" | "audio" | "keyframes" | "layer";

/** 默认全部展开 —— 与剪映「属性直接可见」对齐。 */
const DEFAULT_OPEN: Record<SectionId, boolean> = {
  transform: true,
  "caption-style": true,
  text: true,
  transition: true,
  effects: true,
  audio: true,
  keyframes: true,
  layer: true,
};

const SECTION_STORAGE_KEY = "kanvis-inspector-sections";

function loadOpenSections(): Record<SectionId, boolean> {
  try {
    const raw = localStorage.getItem(SECTION_STORAGE_KEY);
    if (!raw) return DEFAULT_OPEN;
    return { ...DEFAULT_OPEN, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_OPEN;
  }
}

function saveOpenSections(state: Record<SectionId, boolean>) {
  try { localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
}

const TRANSITION_OPTIONS: Array<{ value: LayerTransition["type"]; label: string }> = [
  { value: "none", label: "无" },
  { value: "fade", label: "淡入淡出" },
  { value: "dissolve", label: "溶解" },
  { value: "push", label: "推入" },
  { value: "wipe", label: "擦除" },
];

const FONT_FAMILY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '"KanvisSans", "Noto Sans SC", "Microsoft YaHei UI", sans-serif', label: "思源黑体 · 现代无衬线 (默认)" },
  { value: '"KanvisYaHei", "Microsoft YaHei", sans-serif', label: "微软雅黑 · 清晰屏显黑体" },
  { value: '"KanvisImpact", "Impact", "Bahnschrift", "SimHei", sans-serif', label: "力量重黑 · 醒目大标题" },
  { value: '"KanvisKai", "KaiTi", "STKaiti", serif', label: "人文楷体 · 手写书卷风" },
  { value: '"KanvisSong", "SimSun", "NSimSun", serif', label: "古典宋体 · 严肃衬线风" },
  { value: '"KanvisFang", "FangSong", "STFangsong", serif', label: "仿宋刻本 · 杂志清雅风" },
  { value: '"KanvisDeng", "DengXian", "Microsoft YaHei Light", sans-serif', label: "等线纤巧 · 极简科技风" },
  { value: '"KanvisMono", "Consolas", "Bahnschrift", "SimHei", monospace', label: "极客代码 · 等宽终端体" },
];

const COLOR_SWATCHES = ["#FFFFFF", "#F5B841", "#FACC15", "#38BDF8", "#34D399", "#A78BFA", "#FB7185", "#0F172A"];

/**
 * 把 artifact layer 解析到 project.audio 中的对应 AudioItem。
 * 关联顺序：layer.id === audio.id → layer.sourceLayerId === audio.id → layer.id 后缀匹配。
 */
function resolveAudioItem(layer: EditableLayer, audioItems: AudioItem[]): AudioItem | undefined {
  return audioItems.find((item) => item.id === layer.id)
    ?? audioItems.find((item) => item.id === layer.sourceLayerId)
    ?? audioItems.find((item) => layer.id.endsWith(`-${item.id}`));
}

export function ArtifactInspector({ artifact, layer, selectedLayerCount, onDraft, onCommit }: {
  artifact: VisualArtifact;
  layer: EditableLayer | undefined;
  // M1 多选（spec 4.5）：选中 >1 个片段时显示多选状态条，隐藏属性编辑
  selectedLayerCount?: number;
  onDraft: (layerId: string, patch: EditableLayerPatch) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<EditableLayer | undefined>(layer);
  const [textDraft, setTextDraft] = useState(layer?.text ?? "");
  const [textDirty, setTextDirty] = useState(false);
  const [savingText, setSavingText] = useState(false);
  const draftRef = useRef<EditableLayer | undefined>(layer);
  const textDraftRef = useRef(layer?.text ?? "");
  const originalTextRef = useRef(layer?.text ?? "");
  const textDirtyRef = useRef(false);
  const editingNumber = useRef(false);
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  // 音频控件：从 project store 读取 audio items 和 commit
  const project = useEditorStore((store) => store.project);
  const commitProject = useEditorStore((store) => store.commit);
  const audioItem = layer?.kind === "audio" ? resolveAudioItem(layer, project.audio) : undefined;

  // 折叠状态持久化：切换图层时不重置，与剪映一致。
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>(loadOpenSections);
  const toggleSection = (id: SectionId) => {
    setOpenSections((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveOpenSections(next);
      return next;
    });
  };
  const section = (id: SectionId, className: string, icon: React.ReactNode | undefined, title: string, hint: string | undefined, children: React.ReactNode) => {
    const isOpen = openSections[id];
    return (
      <div key={id} className={`artifact-inspector-section ${className} ${isOpen ? "open" : ""}`}>
        <button type="button" className="artifact-inspector-section-header" onClick={() => toggleSection(id)}>
          <span className="artifact-inspector-section-caret">▸</span>
          {icon}
          <span className="artifact-inspector-section-title">{title}</span>
          {hint ? <small>{hint}</small> : null}
        </button>
        {isOpen ? <div className="artifact-inspector-section-body">{children}</div> : null}
      </div>
    );
  };

  useEffect(() => {
    if (!editingNumber.current) {
      draftRef.current = layer;
      setDraft(layer);
    }
    if (!textDirtyRef.current) {
      const next = layer?.text ?? "";
      originalTextRef.current = next;
      textDraftRef.current = next;
      setTextDraft(next);
      setTextDirty(false);
    }
  }, [layer]);
  useEffect(() => () => {
    if (layer && textDirtyRef.current) onDraftRef.current(layer.id, { text: originalTextRef.current });
  }, [layer?.id]);

  // 找到当前播放头对应的字幕（必须在任何早期 return 之前调用，保持 Hooks 顺序稳定）
  const activeCaption = useMemo(() => {
    if (!layer || layer.kind !== "caption") return undefined;
    const fps = artifact.canvas?.fps ?? 30;
    const timeMs = (layer.startFrame / fps) * 1000;
    return project.captions.find((c) => timeMs >= c.startMs && timeMs < c.endMs)
      ?? project.captions.find((c) => c.startMs >= timeMs)
      ?? project.captions[0];
  }, [layer, artifact.canvas?.fps, project.captions]);

  if (!layer || !draft) return <div className="artifact-no-parameters"><strong>选择一个画面图层</strong><span>然后调整大小、位置和文案。</span></div>;
  // M1 多选（spec 4.5）：多选状态条——隐藏单图层属性编辑，避免误操作
  if (selectedLayerCount && selectedLayerCount > 1) {
    return (
      <div className="artifact-multi-select-banner">
        <strong>已选中 {selectedLayerCount} 个片段</strong>
        <span>多选模式下属性编辑已隐藏；可按 Delete 批量删除，或在时间线批量拖动。</span>
      </div>
    );
  }
  const can = (property: EditableLayer["allowedEdits"][number]) => layer.allowedEdits.includes(property);
  const updateDraft = (next: EditableLayer) => { draftRef.current = next; setDraft(next); };
  const numberField = (label: string, property: "x" | "y" | "width" | "height" | "rotation" | "opacity", step = 1) => (
    <label className="artifact-layer-field"><span>{label}</span><input disabled={!can(property)} step={step} type="number" value={Number.isFinite(draft[property]) ? draft[property] : 0} onFocus={() => { editingNumber.current = true; }} onChange={(event) => { const v = Number(event.target.value); if (!Number.isFinite(v)) return; updateDraft({ ...draftRef.current!, [property]: v }); }} onBlur={() => { editingNumber.current = false; void onCommit(layer.id, { [property]: draftRef.current![property] }); }} /></label>
  );
  const parseBorderRadius = (value: string | undefined): number => {
    if (!value) return 0;
    const match = value.match(/^([\d.]+)/);
    return match ? Number(match[1]) : 0;
  };
  const borderRadiusValue = parseBorderRadius(draft.borderRadius);
  const cancelText = () => {
    const original = layer.text ?? originalTextRef.current;
    originalTextRef.current = original;
    textDraftRef.current = original;
    textDirtyRef.current = false;
    setTextDraft(original);
    setTextDirty(false);
    onDraft(layer.id, { text: original });
  };
  const saveText = async () => {
    if (!textDirty || savingText) return;
    const next = textDraftRef.current;
    setSavingText(true);
    const saved = await onCommit(layer.id, { text: next });
    setSavingText(false);
    if (!saved) return;
    originalTextRef.current = next;
    textDirtyRef.current = false;
    setTextDirty(false);
  };

  const supportsVisualControls = layer.kind === "text" || layer.kind === "shape" || layer.kind === "image" || layer.kind === "video" || layer.kind === "motion-graphic" || layer.kind === "motion-component";
  const isCaptionLayer = layer.kind === "caption";
  const motionItem = layer.kind === "motion-component" ? getMotionCatalogItem(layer.componentId) : undefined;

  return <div className="artifact-layer-inspector">
    <div className="artifact-layer-title"><strong>{layer.name ?? layer.id}</strong><small>{layer.kind}</small></div>

    {/* 变换 (Transform) — 默认展开 */}
    {section("transform", "artifact-transform-panel", <Move size={14} />, "变换", "位置 / 尺寸 / 透明度",
      <>
        <div className="artifact-layer-grid">{numberField("X", "x")}{numberField("Y", "y")}{numberField("宽", "width")}{numberField("高", "height")}{numberField("旋转", "rotation", .1)}{numberField("透明度", "opacity", .05)}</div>
        {can("borderRadius") ? (
          <label className="artifact-layer-field"><span>圆角</span><input disabled={!can("borderRadius")} max={9999} min={0} step={1} type="number" value={borderRadiusValue} onFocus={() => { editingNumber.current = true; }} onChange={(event) => { const raw = Number(event.target.value); if (!Number.isFinite(raw)) return; const v = Math.max(0, Math.min(9999, Math.round(raw))); updateDraft({ ...draftRef.current!, borderRadius: v > 0 ? v + "px" : undefined }); }} onBlur={() => { editingNumber.current = false; void onCommit(layer.id, { borderRadius: draftRef.current!.borderRadius ?? null }); }} /></label>
        ) : null}
        {can("objectFit") && (layer.kind === "video" || layer.kind === "image") ? (
          <label className="artifact-layer-field"><span>填充方式</span><select disabled={!can("objectFit")} value={draft.objectFit ?? "cover"} onChange={(event) => { const v = event.target.value as "contain" | "cover" | "fill" | "none" | "scale-down"; updateDraft({ ...draftRef.current!, objectFit: v }); void onCommit(layer.id, { objectFit: v }); }}><option value="cover">覆盖</option><option value="contain">包含</option><option value="fill">拉伸</option><option value="none">原始</option><option value="scale-down">缩小</option></select></label>
        ) : null}
        {can("x") && can("y") && can("width") && can("height") ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
            {[
              { label: "底部居中字幕", patch: { x: Math.round((artifact.canvas?.width ?? 1920) * 0.12), y: Math.round((artifact.canvas?.height ?? 1080) * 0.85), width: Math.round((artifact.canvas?.width ?? 1920) * 0.76), height: 110 } },
              { label: "右下画中画 PIP", patch: { x: Math.round((artifact.canvas?.width ?? 1920) * 0.765), y: Math.round((artifact.canvas?.height ?? 1080) * 0.625), width: 374, height: 210 } },
              { label: "右侧大画幅", patch: { x: Math.round((artifact.canvas?.width ?? 1920) * 0.59), y: 140, width: 730, height: 410 } },
              { label: "画面居中", patch: { x: Math.round(((artifact.canvas?.width ?? 1920) - draft.width) / 2), y: Math.round(((artifact.canvas?.height ?? 1080) - draft.height) / 2) } },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                style={{ fontSize: 11, padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(148,163,184,0.28)", background: "rgba(30,41,59,0.7)", color: "#e2e8f0", cursor: "pointer" }}
                onClick={() => {
                  const next = { ...draftRef.current!, ...preset.patch };
                  updateDraft(next);
                  onDraft(layer.id, preset.patch);
                  void onCommit(layer.id, preset.patch);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="artifact-layer-time"><span>开始 {(layer.startFrame / (artifact.canvas?.fps ?? 30)).toFixed(2)}s</span><span>持续 {(layer.durationFrames / (artifact.canvas?.fps ?? 30)).toFixed(2)}s</span></div>
      </>
    )}

    {/* 字体与排版 (Typography) — 支持人工调整任意字幕/文字/卡片图层的字体、字号、字重、颜色与对齐 */}
    {can("textStyle") && (layer.kind === "caption" || layer.kind === "text" || layer.kind === "motion-graphic" || layer.kind === "motion-component")
      ? section("caption-style", "artifact-caption-style-panel", <Type size={14} />, "字体与排版", draft.textStyle?.fontFamily ? "自定义字体" : "默认思源黑体",
        <div className="artifact-layer-field-stack" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label className="artifact-layer-field">
            <span>字体</span>
            <select
              aria-label="选择字体"
              value={draft.textStyle?.fontFamily ?? FONT_FAMILY_OPTIONS[0]!.value}
              onChange={(event) => {
                const nextStyle = { ...(draftRef.current?.textStyle ?? {}), fontFamily: event.target.value };
                updateDraft({ ...draftRef.current!, textStyle: nextStyle });
                onDraft(layer.id, { textStyle: nextStyle });
                void onCommit(layer.id, { textStyle: nextStyle });
              }}
            >
              {FONT_FAMILY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
          <div className="artifact-layer-grid">
            <label className="artifact-layer-field">
              <span>字号 px</span>
              <input
                aria-label="字号"
                type="number"
                min={14}
                max={160}
                step={2}
                value={draft.textStyle?.fontSize ?? (layer.kind === "caption" ? 40 : 32)}
                onChange={(event) => {
                  const sz = Math.max(12, Math.min(200, Number(event.target.value) || 36));
                  const nextStyle = { ...(draftRef.current?.textStyle ?? {}), fontSize: sz };
                  updateDraft({ ...draftRef.current!, textStyle: nextStyle });
                  onDraft(layer.id, { textStyle: nextStyle });
                  void onCommit(layer.id, { textStyle: nextStyle });
                }}
              />
            </label>
            <label className="artifact-layer-field">
              <span>字重</span>
              <select
                aria-label="字重"
                value={String(draft.textStyle?.fontWeight ?? 800)}
                onChange={(event) => {
                  const wt = Number(event.target.value) || 700;
                  const nextStyle = { ...(draftRef.current?.textStyle ?? {}), fontWeight: wt };
                  updateDraft({ ...draftRef.current!, textStyle: nextStyle });
                  onDraft(layer.id, { textStyle: nextStyle });
                  void onCommit(layer.id, { textStyle: nextStyle });
                }}
              >
                <option value="400">常规 400</option>
                <option value="600">半粗 600</option>
                <option value="700">粗体 700</option>
                <option value="800">特粗 800</option>
                <option value="900">极黑 900</option>
              </select>
            </label>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontSize: 12, color: "#94a3b8" }}>文字颜色</span>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {COLOR_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={hex}
                  onClick={() => {
                    const nextStyle = { ...(draftRef.current?.textStyle ?? {}), color: hex };
                    updateDraft({ ...draftRef.current!, textStyle: nextStyle });
                    onDraft(layer.id, { textStyle: nextStyle });
                    void onCommit(layer.id, { textStyle: nextStyle });
                  }}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: "50%",
                    background: hex,
                    border: (draft.textStyle?.color ?? "#FFFFFF") === hex ? "2px solid #38bdf8" : "1px solid rgba(255,255,255,0.35)",
                    cursor: "pointer",
                  }}
                />
              ))}
              <input
                aria-label="自定义文字颜色"
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(draft.textStyle?.color ?? "") ? draft.textStyle!.color! : "#ffffff"}
                onChange={(event) => {
                  const nextStyle = { ...(draftRef.current?.textStyle ?? {}), color: event.target.value };
                  updateDraft({ ...draftRef.current!, textStyle: nextStyle });
                  onDraft(layer.id, { textStyle: nextStyle });
                  void onCommit(layer.id, { textStyle: nextStyle });
                }}
                style={{ width: 22, height: 22, padding: 0, border: "none", background: "transparent", cursor: "pointer" }}
              />
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontSize: 12, color: "#94a3b8" }}>对齐方式</span>
            <div style={{ display: "flex", gap: 6 }}>
              {([
                { v: "left", l: "居左" },
                { v: "center", l: "居中" },
                { v: "right", l: "居右" },
              ] as const).map((al) => (
                <button
                  key={al.v}
                  type="button"
                  onClick={() => {
                    const nextStyle = { ...(draftRef.current?.textStyle ?? {}), textAlign: al.v };
                    updateDraft({ ...draftRef.current!, textStyle: nextStyle });
                    onDraft(layer.id, { textStyle: nextStyle });
                    void onCommit(layer.id, { textStyle: nextStyle });
                  }}
                  style={{
                    fontSize: 11,
                    padding: "3px 10px",
                    borderRadius: 6,
                    border: "1px solid rgba(148,163,184,0.28)",
                    background: (draft.textStyle?.textAlign ?? "center") === al.v ? "rgba(56,189,248,0.25)" : "rgba(30,41,59,0.6)",
                    color: "#f8fafc",
                    cursor: "pointer",
                  }}
                >
                  {al.l}
                </button>
              ))}
            </div>
          </div>
          {draft.textStyle ? (
            <button
              type="button"
              className="inspector-reset-style-btn"
              onClick={() => {
                const rest = { ...draftRef.current! };
                delete rest.textStyle;
                updateDraft(rest);
                onDraft(layer.id, { textStyle: null });
                void onCommit(layer.id, { textStyle: null });
              }}
            >
              ↺ 恢复原片默认字体与配色
            </button>
          ) : null}
        </div>
      ) : null}

    {/* 动效框内全部文案词条 (Motion Scene Multi-Slot Text Editor) */}
    {can("motionProps") && Array.isArray((layer.motionProps as { slots?: unknown } | undefined)?.slots) && ((layer.motionProps as { slots: Array<{ key: string; label: string; defaultText: string }> }).slots.length > 0)
      ? section(
          "text",
          "artifact-motion-slots-panel",
          <Sparkles size={14} />,
          "动效内全部文案",
          `${(layer.motionProps as { slots: Array<unknown> }).slots.length} 处可改`,
          <MotionSceneSlotsEditor layer={layer} onDraft={onDraft} onCommit={onCommit} />,
        )
      : null}

    {layer.kind === "motion-component" ? section("text", "artifact-motion-panel", <Sparkles size={14} />, motionItem?.source === "external-motion-pack" ? "动效场景" : "动效组件", motionItem?.name ?? layer.componentId ?? "未选择",
      <div className="artifact-layer-field-stack">
        <label className="artifact-layer-field"><span>场景</span><input readOnly value={motionItem?.name ?? layer.componentId ?? ""} /></label>
        {motionItem?.source === "external-motion-pack" ? <>
          <label className="artifact-layer-field"><span>成熟度</span><input readOnly value={String((layer.motionProps ?? {})._status === "stable" ? "稳定" : "候选")} /></label>
          <label className="artifact-layer-field"><span>接续方式</span><input readOnly value={motionItem.entryMode === "independent" ? "独立场景" : "组合场景"} /></label>
        </> : null}
        <label className="artifact-layer-field"><span>底板不透明度</span><input max={1} min={0} step={0.05} type="range" value={layer.backgroundOpacity ?? 0.82} onChange={(event) => { const value = Number(event.target.value); updateDraft({ ...draftRef.current!, backgroundOpacity: value }); void onCommit(layer.id, { backgroundOpacity: value }); }} /></label>
        {Object.entries(motionItem?.propsSchema ?? ((layer.motionProps ?? {})._propsSchema as Record<string, { type: string; label?: string; default?: unknown }> | undefined) ?? {}).filter(([key]) => !key.startsWith("_")).map(([key, schema]) => (
          <label className="artifact-layer-field" key={key}>
            <span>{schema.label ?? key}</span>
            {key === "lines" ? <textarea
              rows={5}
              value={String((layer.motionProps ?? {})[key] ?? schema.default ?? "")}
              onChange={(event) => {
                const next = { ...(layer.motionProps ?? {}), [key]: event.target.value };
                updateDraft({ ...draftRef.current!, motionProps: next });
                void onCommit(layer.id, { motionProps: next });
              }}
            /> : <input
              placeholder={["image", "video", "talk", "sequence", "wall-sprites"].includes(schema.type) ? "项目内素材路径" : undefined}
              type={schema.type === "color" ? "color" : schema.type === "number" ? "number" : "text"}
              value={String((layer.motionProps ?? {})[key] ?? schema.default ?? "")}
              onChange={(event) => {
                const next = { ...(layer.motionProps ?? {}), [key]: schema.type === "number" ? Number(event.target.value) : event.target.value };
                updateDraft({ ...draftRef.current!, motionProps: next });
                void onCommit(layer.id, { motionProps: next });
              }}
            />}
          </label>
        ))}
      </div>
    ) : null}

    {/* 字幕样式 (Caption Style) — 仅字幕图层显示 */}
    {isCaptionLayer && activeCaption ? section("caption-style", "artifact-caption-style-panel", <Sparkles size={14} />, "字幕样式", activeCaption.style?.preset ?? "默认",
      <CaptionStyleEditor
        captionId={activeCaption.id}
        currentStyle={activeCaption.style}
        onApply={(captionId, style) => void commitProject(
          [{ type: "caption.updateStyle", captionId, style }],
          style ? "更新字幕样式" : "重置字幕样式",
        )}
      />
    ) : null}

    {/* 文字 (Text) — 始终展开，与剪映一致 */}
    {can("text") ? section("text", "artifact-text-panel", <Type size={14} />, "文字", textDirty ? "未保存" : "已保存",
      <div className={`artifact-layer-text ${textDirty ? "dirty" : ""}`}>
        <textarea
          aria-label={`${layer.name ?? layer.id}文案`}
          disabled={savingText}
          value={textDraft}
          onChange={(event) => { const next = event.target.value; const dirty = hasTextDraftChanged(layer.text, next); textDraftRef.current = next; setTextDraft(next); textDirtyRef.current = dirty; setTextDirty(dirty); onDraft(layer.id, { text: next }); }}
          onKeyDown={(event) => {
            const key = { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, isComposing: event.nativeEvent.isComposing };
            if (isTextEditCancelShortcut(key)) { event.preventDefault(); cancelText(); }
            else if (isTextEditSaveShortcut(key)) { event.preventDefault(); void saveText(); }
          }}
        />
        <small>输入时画面会立即预览；也可在画布上双击文字图层修改。</small>
        <div className="artifact-layer-text-actions"><button disabled={!textDirty || savingText} onClick={cancelText} type="button">取消</button><button className="primary" disabled={!textDirty || savingText} onClick={() => void saveText()} type="button">{savingText ? "保存中…" : "保存文案"}</button></div>
      </div>
    ) : null}

    {/* 转场 (Transition) */}
    {supportsVisualControls ? (
      <TransitionControls layer={layer} onCommit={onCommit} section={section} />
    ) : null}

    {/* 视觉特效 (Effects) */}
    {supportsVisualControls ? (
      <EffectsControls layer={layer} onCommit={onCommit} section={section} />
    ) : null}

    {/* 音频 (Audio) */}
    {layer.kind === "audio" && audioItem ? section("audio", "artifact-audio-panel", <Volume2 size={14} />, "音频", "音量 / 淡入淡出",
      <AudioControls audioItem={audioItem} onCommit={(patch) => { void commitProject([{ type: "audio.update", audioId: audioItem.id, ...patch }], "调整音频"); }} />
    ) : null}

    {(layer.kind === "text" || layer.kind === "shape" || layer.kind === "image") ? section("keyframes", "artifact-keyframe-panel", undefined, "关键帧动画", "HyperFrames KF",
      <div className="artifact-keyframe-placeholder">
        <p>该图层支持 HyperFrames 关键帧动画。当前图层的关键帧由引擎时间轴自动管理。</p>
        <p className="artifact-keyframe-hint">在 HyperFrames composition 中可通过 GSAP timeline 定义入场、出场和循环动画。Kanvis 工作台会在后续版本提供可视化关键帧编辑器。</p>
      </div>
    ) : null}

    {/* 图层 (Layer) — 始终显示在底部 */}
    {section("layer", "artifact-layer-panel", <Layers size={14} />, "图层", "显示 / 锁定",
      <>
        <label className="artifact-layer-toggle"><input checked={draft.visible} disabled={!can("visible")} type="checkbox" onChange={(event) => { const visible = event.target.checked; updateDraft({ ...draftRef.current!, visible }); void onCommit(layer.id, { visible }); }} /><span>显示图层</span></label>
        <label className="artifact-layer-toggle"><input checked={draft.locked} disabled={!can("locked")} type="checkbox" onChange={(event) => { const locked = event.target.checked; updateDraft({ ...draftRef.current!, locked }); void onCommit(layer.id, { locked }); }} /><span>锁定图层</span></label>
      </>
    )}
  </div>;
}

function MotionSceneSlotsEditor({
  layer,
  onDraft,
  onCommit,
}: {
  layer: EditableLayer;
  onDraft: (layerId: string, patch: EditableLayerPatch) => void;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
}) {
  const mp = (layer.motionProps ?? {}) as {
    slots?: Array<{ key: string; label: string; defaultText: string }>;
    textSlots?: Record<string, string>;
  };
  const slots = mp.slots ?? [];
  const [localSlots, setLocalSlots] = useState<Record<string, string>>(() => ({ ...(mp.textSlots ?? {}) }));
  const localRef = useRef<Record<string, string>>(localSlots);
  localRef.current = localSlots;

  useEffect(() => {
    const next = { ...(((layer.motionProps ?? {}) as { textSlots?: Record<string, string> }).textSlots ?? {}) };
    localRef.current = next;
    setLocalSlots(next);
  }, [layer.id, layer.motionProps]);

  const commitSlot = (key: string, value: string) => {
    const mergedSlots = { ...(mp.textSlots ?? {}), ...localRef.current, [key]: value };
    const nextMotionProps = { ...(layer.motionProps ?? {}), textSlots: mergedSlots };
    onDraft(layer.id, { motionProps: nextMotionProps });
    void onCommit(layer.id, { motionProps: nextMotionProps });
  };

  const resetAllSlots = () => {
    const defaults: Record<string, string> = {};
    for (const s of slots) defaults[s.key] = s.defaultText;
    localRef.current = defaults;
    setLocalSlots(defaults);
    const nextMotionProps = { ...(layer.motionProps ?? {}), textSlots: defaults };
    onDraft(layer.id, { motionProps: nextMotionProps });
    void onCommit(layer.id, { motionProps: nextMotionProps });
  };

  return (
    <div className="motion-slots-editor">
      <div className="motion-slots-hint">
        <span>输入即实时修改画面内对应动效文字，回车或失焦自动保存</span>
        <button type="button" onClick={resetAllSlots} title="恢复该分镜全部默认文案">重置</button>
      </div>
      <div className="motion-slots-list">
        {slots.map((slot, idx) => {
          const val = localSlots[slot.key] ?? slot.defaultText;
          const isMultiline = val.includes("\n") || val.length > 26;
          return (
            <label key={slot.key} className="motion-slot-item">
              <span className="motion-slot-label">
                <i>#{String(idx + 1).padStart(2, "0")}</i>
                {slot.defaultText.replace(/\s+/g, " ").slice(0, 14)}
              </span>
              {isMultiline ? (
                <textarea
                  rows={2}
                  value={val}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const nextMap = { ...localRef.current, [slot.key]: nextVal };
                    localRef.current = nextMap;
                    setLocalSlots(nextMap);
                    onDraft(layer.id, { motionProps: { ...(layer.motionProps ?? {}), textSlots: nextMap } });
                  }}
                  onBlur={(e) => commitSlot(slot.key, e.target.value)}
                />
              ) : (
                <input
                  type="text"
                  value={val}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const nextMap = { ...localRef.current, [slot.key]: nextVal };
                    localRef.current = nextMap;
                    setLocalSlots(nextMap);
                    onDraft(layer.id, { motionProps: { ...(layer.motionProps ?? {}), textSlots: nextMap } });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      commitSlot(slot.key, (e.target as HTMLInputElement).value);
                    }
                  }}
                  onBlur={(e) => commitSlot(slot.key, e.target.value)}
                />
              )}
            </label>
          );
        })}
      </div>
    </div>
  );
}

function TransitionControls({ layer, onCommit, section }: {
  layer: EditableLayer;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
  section: (id: SectionId, className: string, icon: React.ReactNode | undefined, title: string, hint: string | undefined, children: React.ReactNode) => React.ReactNode;
}) {
  const [inType, setInType] = useState<LayerTransition["type"]>(layer.transitionIn?.type ?? "none");
  const [inDuration, setInDuration] = useState(layer.transitionIn?.durationMs ?? 400);
  const [outType, setOutType] = useState<LayerTransition["type"]>(layer.transitionOut?.type ?? "none");
  const [outDuration, setOutDuration] = useState(layer.transitionOut?.durationMs ?? 400);
  useEffect(() => {
    setInType(layer.transitionIn?.type ?? "none");
    setInDuration(layer.transitionIn?.durationMs ?? 400);
    setOutType(layer.transitionOut?.type ?? "none");
    setOutDuration(layer.transitionOut?.durationMs ?? 400);
  }, [layer]);
  const commitIn = (type: LayerTransition["type"], durationMs: number) => {
    setInType(type); setInDuration(durationMs);
    void onCommit(layer.id, { transitionIn: type === "none" ? null : { type, durationMs } });
  };
  const commitOut = (type: LayerTransition["type"], durationMs: number) => {
    setOutType(type); setOutDuration(durationMs);
    void onCommit(layer.id, { transitionOut: type === "none" ? null : { type, durationMs } });
  };
  return section("transition", "artifact-transition-panel", <ArrowRightLeft size={14} />, "转场", "入场 / 出场",
    <div className="artifact-transition-controls">
      <div className="artifact-transition-row">
        <span>入场</span>
        <select value={inType} onChange={(event) => commitIn(event.target.value as LayerTransition["type"], inDuration)}>
          {TRANSITION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {inType !== "none" ? (
          <>
            <input type="number" min={0} max={10000} step={50} value={inDuration} onChange={(event) => setInDuration(Number(event.target.value))} onBlur={() => commitIn(inType, inDuration)} />
            <small>ms</small>
          </>
        ) : null}
      </div>
      <div className="artifact-transition-row">
        <span>出场</span>
        <select value={outType} onChange={(event) => commitOut(event.target.value as LayerTransition["type"], outDuration)}>
          {TRANSITION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        {outType !== "none" ? (
          <>
            <input type="number" min={0} max={10000} step={50} value={outDuration} onChange={(event) => setOutDuration(Number(event.target.value))} onBlur={() => commitOut(outType, outDuration)} />
            <small>ms</small>
          </>
        ) : null}
      </div>
      <small className="artifact-transition-hint">fade/dissolve 在预览中实时生效；push/wipe 需渲染时由 HyperFrames 时间轴实现。</small>
    </div>
  );
}

function EffectsControls({ layer, onCommit, section }: {
  layer: EditableLayer;
  onCommit: (layerId: string, patch: EditableLayerPatch) => Promise<boolean>;
  section: (id: SectionId, className: string, icon: React.ReactNode | undefined, title: string, hint: string | undefined, children: React.ReactNode) => React.ReactNode;
}) {
  const initial: LayerEffects = layer.effects ?? {};
  const [blur, setBlur] = useState(initial.blur ?? 0);
  const [brightness, setBrightness] = useState(initial.brightness ?? 1);
  const [contrast, setContrast] = useState(initial.contrast ?? 1);
  const [saturation, setSaturation] = useState(initial.saturation ?? 1);
  const [hue, setHue] = useState(initial.hue ?? 0);
  const [sepia, setSepia] = useState(initial.sepia ?? 0);
  const [grayscale, setGrayscale] = useState(initial.grayscale ?? 0);
  const blurRef = useRef(blur);
  const brightnessRef = useRef(brightness);
  const contrastRef = useRef(contrast);
  const saturationRef = useRef(saturation);
  const hueRef = useRef(hue);
  const sepiaRef = useRef(sepia);
  const grayscaleRef = useRef(grayscale);
  blurRef.current = blur;
  brightnessRef.current = brightness;
  contrastRef.current = contrast;
  saturationRef.current = saturation;
  hueRef.current = hue;
  sepiaRef.current = sepia;
  grayscaleRef.current = grayscale;
  useEffect(() => {
    const e = layer.effects ?? {};
    setBlur(e.blur ?? 0);
    setBrightness(e.brightness ?? 1);
    setContrast(e.contrast ?? 1);
    setSaturation(e.saturation ?? 1);
    setHue(e.hue ?? 0);
    setSepia(e.sepia ?? 0);
    setGrayscale(e.grayscale ?? 0);
  }, [layer]);
  const hasAnyEffect = layer.effects !== undefined;
  const commitEffects = () => {
    const effects: LayerEffects = {};
    if (blurRef.current > 0) effects.blur = blurRef.current;
    if (brightnessRef.current !== 1) effects.brightness = brightnessRef.current;
    if (contrastRef.current !== 1) effects.contrast = contrastRef.current;
    if (saturationRef.current !== 1) effects.saturation = saturationRef.current;
    if (hueRef.current > 0) effects.hue = hueRef.current;
    if (sepiaRef.current > 0) effects.sepia = sepiaRef.current;
    if (grayscaleRef.current > 0) effects.grayscale = grayscaleRef.current;
    void onCommit(layer.id, Object.keys(effects).length === 0 ? { effects: null } : { effects });
  };
  const resetAll = () => {
    setBlur(0); setBrightness(1); setContrast(1); setSaturation(1); setHue(0); setSepia(0); setGrayscale(0);
    void onCommit(layer.id, { effects: null });
  };
  return section("effects", "artifact-effects-panel", <Sparkles size={14} />, "视觉特效", "CSS filter",
    <div className="artifact-effects-controls">
      <div className="artifact-effect-row">
        <span>模糊</span>
        <input type="range" min={0} max={20} step={0.5} value={blur} onChange={(event) => setBlur(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{blur.toFixed(1)}px</output>
      </div>
      <div className="artifact-effect-row">
        <span>亮度</span>
        <input type="range" min={0} max={2} step={0.05} value={brightness} onChange={(event) => setBrightness(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(brightness * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>对比度</span>
        <input type="range" min={0} max={2} step={0.05} value={contrast} onChange={(event) => setContrast(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(contrast * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>饱和度</span>
        <input type="range" min={0} max={2} step={0.05} value={saturation} onChange={(event) => setSaturation(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(saturation * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>色相</span>
        <input type="range" min={0} max={360} step={5} value={hue} onChange={(event) => setHue(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{hue}°</output>
      </div>
      <div className="artifact-effect-row">
        <span>褐色</span>
        <input type="range" min={0} max={1} step={0.05} value={sepia} onChange={(event) => setSepia(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(sepia * 100)}%</output>
      </div>
      <div className="artifact-effect-row">
        <span>灰度</span>
        <input type="range" min={0} max={1} step={0.05} value={grayscale} onChange={(event) => setGrayscale(Number(event.target.value))} onPointerUp={commitEffects} />
        <output>{Math.round(grayscale * 100)}%</output>
      </div>
      <button type="button" className="artifact-effect-reset" onClick={resetAll}>重置全部</button>
    </div>
  );
}

function AudioControls({ audioItem, onCommit }: {
  audioItem: AudioItem;
  onCommit: (patch: { volume?: number; fadeInMs?: number; fadeOutMs?: number; speed?: number }) => void;
}) {
  const [volume, setVolume] = useState(audioItem.volume);
  const [fadeIn, setFadeIn] = useState(audioItem.fadeInMs ?? 0);
  const [fadeOut, setFadeOut] = useState(audioItem.fadeOutMs ?? 0);
  const [speed, setSpeed] = useState(audioItem.speed ?? 1);
  const volumeRef = useRef(volume);
  const fadeInRef = useRef(fadeIn);
  const fadeOutRef = useRef(fadeOut);
  const speedRef = useRef(speed);
  volumeRef.current = volume;
  fadeInRef.current = fadeIn;
  fadeOutRef.current = fadeOut;
  speedRef.current = speed;
  useEffect(() => {
    setVolume(audioItem.volume);
    setFadeIn(audioItem.fadeInMs ?? 0);
    setFadeOut(audioItem.fadeOutMs ?? 0);
    setSpeed(audioItem.speed ?? 1);
  }, [audioItem]);
  const commitFadeIn = () => { onCommit({ fadeInMs: fadeInRef.current }); };
  const commitFadeOut = () => { onCommit({ fadeOutMs: fadeOutRef.current }); };
  return (
    <div className="artifact-audio-controls">
      <div className="artifact-audio-row">
        <span>变速</span>
        <input type="range" min={0.25} max={4} step={0.05} value={speed} onChange={(event) => { const next = Number(event.target.value); setSpeed(next); }} onPointerUp={() => onCommit({ speed: speedRef.current }) } />
        <output>{speed.toFixed(2)}x</output>
      </div>
      <div className="artifact-audio-row">
        <span>音量</span>
        <input type="range" min={0} max={2} step={0.05} value={volume} onChange={(event) => { const next = Number(event.target.value); setVolume(next); }} onPointerUp={() => onCommit({ volume: volumeRef.current }) } />
        <output>{Math.round(volume * 100)}%</output>
      </div>
      <div className="artifact-audio-row">
        <span>淡入</span>
        <input type="number" min={0} max={60000} step={100} value={fadeIn} onChange={(event) => setFadeIn(Number(event.target.value))} onBlur={commitFadeIn} />
        <small>ms</small>
      </div>
      <div className="artifact-audio-row">
        <span>淡出</span>
        <input type="number" min={0} max={60000} step={100} value={fadeOut} onChange={(event) => setFadeOut(Number(event.target.value))} onBlur={commitFadeOut} />
        <small>ms</small>
      </div>
    </div>
  );
}
