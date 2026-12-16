// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
import type { EditableLayer, VisualArtifact } from "@visualhyper/core";
import { MOTION_CATALOG } from "@visualhyper/core";

export type CompositionLintIssue = { level: "error" | "warning"; rule: string; message: string; layerId?: string };

export function qualityIssueKey(issue: Pick<CompositionLintIssue, "rule" | "layerId">): string {
  return `${issue.rule}:${issue.layerId ?? "*"}`;
}

const PLACEHOLDERS = /^(标题|章节标题|关键词|金句|姓名|身份|字幕|指标|计数|对比|步骤|结尾|CTA|A|B|87%)$/i;

export function lintComposition(artifact: VisualArtifact, knownAssetIds?: ReadonlySet<string>): CompositionLintIssue[] {
  const canvas = artifact.canvas;
  if (!canvas) return [{ level: "error", rule: "missing-canvas", message: "项目缺少画布声明" }];
  const layers = artifact.editableLayers.filter((item) => !item.deleted && item.visible);
  const issues: CompositionLintIssue[] = [];
  const push = (issue: CompositionLintIssue) => issues.push(issue);
  for (const layer of layers) {
    const name = layer.name ?? layer.id;
    if (layer.startFrame + layer.durationFrames > canvas.durationFrames) push({ level: "error", rule: "over-duration", layerId: layer.id, message: `${name} 超出项目时长` });
    if (layer.durationFrames < Math.max(2, Math.round(canvas.fps * .35))) push({ level: "warning", rule: "short-dwell", layerId: layer.id, message: `${name} 驻留不足 0.35 秒` });
    // 旧 HyperFrames 工程的媒体可直接由 engine HTML 管理；只有显式绑定了 assetId，且拿到了项目素材表时才判定丢失。
    if (["video", "audio", "image"].includes(layer.kind) && layer.assetId && knownAssetIds && !knownAssetIds.has(layer.assetId)) push({ level: "error", rule: "missing-asset", layerId: layer.id, message: `${name} 绑定的素材已不存在` });
    const adapterRuntime = layer.motionProps?._runtime;
    const adapterBacked = typeof layer.motionProps?._sourceHash === "string" && (adapterRuntime === "remotion-tsx" || adapterRuntime === "adu-motion-video");
    if (layer.kind === "motion-component" && !MOTION_CATALOG.some((item) => item.id === layer.componentId) && !adapterBacked) push({ level: "error", rule: "unknown-component", layerId: layer.id, message: `${name} 的动效组件未注册` });
    const text = String(layer.text ?? layer.motionProps?.title ?? "").trim();
    if (["text", "caption", "motion-component"].includes(layer.kind) && !text) push({ level: "error", rule: "empty-text", layerId: layer.id, message: `${name} 文案为空` });
    if (text && PLACEHOLDERS.test(text)) push({ level: "warning", rule: "placeholder-text", layerId: layer.id, message: `${name} 仍在使用示例文案“${text}”` });
    if (/\d+\.\d+\s*%/.test(text)) push({ level: "warning", rule: "decimal-percent", layerId: layer.id, message: `${name} 含精确小数百分比，建议确认口播表达` });
    const scale = layer.width / canvas.width;
    if (layer.kind === "motion-component" && ![.25, .5, .75, 1].some((tier) => Math.abs(scale - tier) < .06)) push({ level: "warning", rule: "scale-tier", layerId: layer.id, message: `${name} 尺寸未落在统一档位` });
  }
  const visualLayers = layers.filter((layer) => layer.kind !== "audio").sort((a, b) => a.startFrame - b.startFrame);
  for (let index = 0; index < visualLayers.length; index += 1) {
    const first = visualLayers[index]!;
    for (const second of visualLayers.slice(index + 1)) {
      const overlap = Math.min(first.startFrame + first.durationFrames, second.startFrame + second.durationFrames) - Math.max(first.startFrame, second.startFrame);
      if (overlap <= canvas.fps * .5) continue;
      const sameRegion = Math.abs(first.x - second.x) < canvas.width * .08 && Math.abs(first.y - second.y) < canvas.height * .08;
      if (sameRegion) push({ level: "warning", rule: "stack-overlap", layerId: second.id, message: `${first.name ?? first.id} 与 ${second.name ?? second.id} 长时间同位置重叠` });
    }
  }
  const events = visualLayers.flatMap((layer) => [layer.startFrame, layer.startFrame + layer.durationFrames]).sort((a, b) => a - b);
  for (let index = 1; index < events.length; index += 1) {
    const gap = events[index]! - events[index - 1]!;
    if (gap > canvas.fps * 8) push({ level: "warning", rule: "quiet-gap", message: `${(events[index - 1]! / canvas.fps).toFixed(1)}s 至 ${(events[index]! / canvas.fps).toFixed(1)}s 超过 8 秒没有新动作` });
  }
  const ignored = new Set(artifact.ignoredQualityIssues ?? []);
  return issues.filter((issue) => !ignored.has(qualityIssueKey(issue)));
}
