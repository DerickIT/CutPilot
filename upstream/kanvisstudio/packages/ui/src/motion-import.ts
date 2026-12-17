// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT

export type MotionPackageComponent = { id: string; name: string; category: string; description: string; durationInFrames: number; bounds: { x: number; y: number; width: number; height: number }; defaultProps: Record<string, unknown>; propsSchema: Record<string, unknown> };
export type MotionPackageInstance = { id: string; componentId: string; startFrame: number; durationInFrames: number; trackIndex: number; position: { x: number; y: number; scale: number }; backgroundOpacity: number; props: Record<string, unknown> };
export type KanvisMotionPackage = { schema: "kanvis-motion-package/1"; name: string; fps: number; width: number; height: number; components: MotionPackageComponent[]; timeline: MotionPackageInstance[] };

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const finite = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const cleanId = (value: unknown, fallback: string) => { const text = typeof value === "string" ? value.trim() : ""; return /^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(text) ? text : fallback; };

/** Parse data only. Imported packages never execute JavaScript or TSX in the browser. */
export function parseMotionPackage(source: string): KanvisMotionPackage {
  if (source.length > 5_000_000) throw new Error("动效包超过 5MB 安全限制");
  let raw: unknown;
  try { raw = JSON.parse(source); } catch { throw new Error("请导入 JSON 格式的 Kanvis 动效包"); }
  const root = record(raw);
  if (root.schema !== "kanvis-motion-package/1") throw new Error("不支持的动效包协议，需要 kanvis-motion-package/1");
  if (!Array.isArray(root.components) || !Array.isArray(root.timeline)) throw new Error("动效包缺少 components 或 timeline");
  if (root.components.length > 300 || root.timeline.length > 1_000) throw new Error("动效包超过组件或时间线安全上限");
  const componentIds = new Set<string>();
  const components = root.components.map((value, index): MotionPackageComponent => {
    const item = record(value); const id = cleanId(item.id, `Component${index + 1}`);
    if (componentIds.has(id)) throw new Error(`组件 id 重复：${id}`); componentIds.add(id);
    const bounds = record(item.bounds);
    return { id, name: String(item.name ?? id).slice(0, 160), category: String(item.category ?? "custom").slice(0, 80), description: String(item.description ?? "AI 生成动效").slice(0, 500), durationInFrames: Math.max(3, Math.round(finite(item.durationInFrames, 90))), bounds: { x: finite(bounds.x, 0), y: finite(bounds.y, 0), width: Math.max(1, finite(bounds.width, 640)), height: Math.max(1, finite(bounds.height, 360)) }, defaultProps: record(item.defaultProps), propsSchema: record(item.propsSchema) };
  });
  const instanceIds = new Set<string>();
  const timeline = root.timeline.map((value, index): MotionPackageInstance => {
    const item = record(value); const id = cleanId(item.id, `Instance${index + 1}`);
    if (instanceIds.has(id)) throw new Error(`时间线实例 id 重复：${id}`); instanceIds.add(id);
    const componentId = cleanId(item.componentId, "");
    if (!componentIds.has(componentId)) throw new Error(`时间线引用了未知组件：${componentId || "(空)"}`);
    const position = record(item.position);
    return { id, componentId, startFrame: Math.max(0, Math.round(finite(item.startFrame, 0))), durationInFrames: Math.max(3, Math.round(finite(item.durationInFrames, components.find((c) => c.id === componentId)?.durationInFrames ?? 90))), trackIndex: Math.max(0, Math.round(finite(item.trackIndex, index))), position: { x: finite(position.x, 0), y: finite(position.y, 0), scale: Math.max(0.05, finite(position.scale, 1)) }, backgroundOpacity: Math.min(1, Math.max(0, finite(item.backgroundOpacity, 0))), props: record(item.props) };
  });
  return { schema: "kanvis-motion-package/1", name: String(root.name ?? "AI 动效包").slice(0, 160), fps: Math.min(240, Math.max(1, finite(root.fps, 30))), width: Math.min(32_768, Math.max(1, Math.round(finite(root.width, 1080)))), height: Math.min(32_768, Math.max(1, Math.round(finite(root.height, 1920)))), components, timeline };
}

export function motionPackageToLayers(pkg: KanvisMotionPackage, canvas: { width: number; height: number; fps: number }, versionId?: string) {
  const sx = canvas.width / pkg.width; const sy = canvas.height / pkg.height; const frameScale = canvas.fps / pkg.fps; const stamp = Date.now().toString(36);
  return pkg.timeline.map((instance) => {
    const component = pkg.components.find((item) => item.id === instance.componentId)!;
    return { id: `motion-import-${instance.id.toLowerCase()}-${stamp}`, name: component.name, kind: "motion-component", text: typeof instance.props.title === "string" ? instance.props.title : component.name, startFrame: Math.max(0, Math.round(instance.startFrame * frameScale)), durationFrames: Math.max(3, Math.round(instance.durationInFrames * frameScale)), x: Math.round((component.bounds.x + instance.position.x) * sx), y: Math.round((component.bounds.y + instance.position.y) * sy), width: Math.round(component.bounds.width * instance.position.scale * sx), height: Math.round(component.bounds.height * instance.position.scale * sy), rotation: 0, opacity: 1, visible: true, locked: false, componentId: component.id, motionProps: { ...component.defaultProps, ...instance.props, _packageName: pkg.name, ...(versionId ? { _packageVersionId: versionId } : {}), _trackIndex: instance.trackIndex, _propsSchema: component.propsSchema }, backgroundOpacity: instance.backgroundOpacity };
  });
}
