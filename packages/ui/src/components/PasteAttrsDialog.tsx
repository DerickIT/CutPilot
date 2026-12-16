// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import { useEffect, useMemo, useState } from "react";
import type { EditableLayer, EditableLayerPatch } from "@visualhyper/core";

export type AttrGroupId = "place" | "appearance" | "effects" | "transitions" | "typography";

export type CopiedLayerAttrs = {
  sourceLayerId: string;
  sourceName: string;
  place?: Pick<EditableLayer, "x" | "y" | "width" | "height" | "rotation">;
  appearance?: { opacity: number; borderRadius?: string | undefined; objectFit?: EditableLayer["objectFit"] };
  effects?: EditableLayer["effects"];
  transitions?: { transitionIn?: EditableLayer["transitionIn"]; transitionOut?: EditableLayer["transitionOut"] };
  typography?: EditableLayer["textStyle"];
};

const GROUP_LABELS: Record<AttrGroupId, string> = {
  place: "位置、尺寸与旋转（X / Y / 宽 / 高 / 旋转）",
  appearance: "透明度、圆角与填充方式",
  effects: "视觉特效滤镜（模糊 / 亮度 / 对比度 / 饱和度）",
  transitions: "出入场转场（淡入 / 溶解 / 推入 / 擦除）",
  typography: "字体排版与文字色彩",
};

export function extractCopiedLayerAttrs(layer: EditableLayer): CopiedLayerAttrs {
  return {
    sourceLayerId: layer.id,
    sourceName: layer.name ?? layer.id,
    place: {
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      rotation: layer.rotation,
    },
    appearance: {
      opacity: layer.opacity,
      ...(layer.borderRadius !== undefined ? { borderRadius: layer.borderRadius } : {}),
      ...(layer.objectFit !== undefined ? { objectFit: layer.objectFit } : {}),
    },
    ...(layer.effects ? { effects: { ...layer.effects } } : {}),
    ...(layer.transitionIn || layer.transitionOut
      ? {
          transitions: {
            ...(layer.transitionIn ? { transitionIn: { ...layer.transitionIn } } : {}),
            ...(layer.transitionOut ? { transitionOut: { ...layer.transitionOut } } : {}),
          },
        }
      : {}),
    ...(layer.textStyle ? { typography: { ...layer.textStyle } } : {}),
  };
}

export function buildPastePatchForLayer(
  target: EditableLayer,
  copied: CopiedLayerAttrs,
  groups: ReadonlySet<AttrGroupId>,
): EditableLayerPatch {
  const patch: Record<string, unknown> = {};
  const can = (prop: EditableLayer["allowedEdits"][number]) => target.allowedEdits.includes(prop);

  if (groups.has("place") && copied.place) {
    if (can("x")) patch.x = copied.place.x;
    if (can("y")) patch.y = copied.place.y;
    if (can("width")) patch.width = copied.place.width;
    if (can("height")) patch.height = copied.place.height;
    if (can("rotation")) patch.rotation = copied.place.rotation;
  }
  if (groups.has("appearance") && copied.appearance) {
    if (can("opacity")) patch.opacity = copied.appearance.opacity;
    if (can("borderRadius") && copied.appearance.borderRadius !== undefined) patch.borderRadius = copied.appearance.borderRadius;
    if (can("objectFit") && copied.appearance.objectFit !== undefined) patch.objectFit = copied.appearance.objectFit;
  }
  if (groups.has("effects") && copied.effects && can("effects")) {
    patch.effects = { ...copied.effects };
  }
  if (groups.has("transitions") && copied.transitions) {
    if (copied.transitions.transitionIn && can("transitionIn")) patch.transitionIn = { ...copied.transitions.transitionIn };
    if (copied.transitions.transitionOut && can("transitionOut")) patch.transitionOut = { ...copied.transitions.transitionOut };
  }
  if (groups.has("typography") && copied.typography && can("textStyle")) {
    patch.textStyle = { ...(target.textStyle ?? {}), ...copied.typography };
  }
  return patch as EditableLayerPatch;
}

export function PasteAttrsDialog({
  copied,
  targetCount,
  onPaste,
  onCancel,
}: {
  copied: CopiedLayerAttrs | null;
  targetCount: number;
  onPaste: (groups: ReadonlySet<AttrGroupId>) => void;
  onCancel: () => void;
}) {
  const availableGroups = useMemo<AttrGroupId[]>(() => {
    if (!copied) return [];
    const list: AttrGroupId[] = [];
    if (copied.place) list.push("place");
    if (copied.appearance) list.push("appearance");
    if (copied.effects) list.push("effects");
    if (copied.transitions) list.push("transitions");
    if (copied.typography) list.push("typography");
    return list;
  }, [copied]);

  const [picked, setPicked] = useState<ReadonlySet<AttrGroupId>>(new Set());

  useEffect(() => {
    setPicked(new Set(availableGroups));
  }, [availableGroups]);

  useEffect(() => {
    if (!copied) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === "Enter" && picked.size > 0) {
        e.preventDefault();
        onPaste(picked);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [copied, onCancel, onPaste, picked]);

  if (!copied) return null;

  const toggleGroup = (g: AttrGroupId) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      return next;
    });
  };

  return (
    <div className="export-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <section aria-label="选择性粘贴属性" aria-modal="true" className="export-dialog paste-attrs-dialog" role="dialog">
        <header>
          <div>
            <strong>选择性粘贴图层属性</strong>
            <span>来源：{copied.sourceName} → 目标 {targetCount} 个图层（单步可撤销）</span>
          </div>
          <button aria-label="关闭" onClick={onCancel} type="button">✕</button>
        </header>
        <div className="paste-attrs-list">
          {availableGroups.map((g) => (
            <label key={g} className={`paste-attrs-option ${picked.has(g) ? "active" : ""}`}>
              <input type="checkbox" checked={picked.has(g)} onChange={() => toggleGroup(g)} />
              <span>{GROUP_LABELS[g]}</span>
            </label>
          ))}
        </div>
        <footer>
          <span>仅写入目标图层允许编辑的属性</span>
          <button onClick={onCancel} type="button">取消 (Esc)</button>
          <button className="primary" disabled={picked.size === 0 || targetCount === 0} onClick={() => onPaste(picked)} type="button">
            粘贴所选属性 (Enter)
          </button>
        </footer>
      </section>
    </div>
  );
}
