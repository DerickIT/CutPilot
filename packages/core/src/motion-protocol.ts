// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
/** Engine-neutral motion component contract for Kanvis Studio. */

import { GENERATED_MOTION_SCENES, GENERATED_MOTION_SCENE_VERSION } from "./motion-scenes.generated.js";
import { STANDARD_MOTION_CATALOG } from "./standard-motion-catalog.js";

export type MotionPropType = "text" | "number" | "color" | "boolean" | "select" | "image" | "video" | "talk" | "sequence" | "wall-sprites";

export type MotionPropSchema = {
  type: MotionPropType;
  label?: string;
  default?: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<string | { label: string; value: string }>;
  required?: boolean;
  maxLength?: number;
  inputPath?: string;
};

export type MotionCatalogItem = {
  id: string;
  name: string;
  category: string;
  description: string;
  defaultProps: Record<string, unknown>;
  propsSchema: Record<string, MotionPropSchema>;
  source?: "built-in" | "external-motion-pack";
  sourceVersion?: string;
  sceneId?: string;
  layouts?: Array<"landscape" | "portrait">;
  selectionByLayout?: Partial<Record<"landscape" | "portrait", string>>;
  statusByLayout?: Partial<Record<"landscape" | "portrait", "stable" | "candidate" | "experimental">>;
  entryMode?: "independent" | "match-cut" | "native-transition";
  requiresPrevious?: string[];
  requiresNext?: string[];
  effects?: string[];
  durationFrames?: number;
};

export const MOTION_COMPONENT_KIND = "motion-component" as const;

const LEGACY_BUILT_IN_MOTION_CATALOG: MotionCatalogItem[] = [
  { id: "TitleReveal", name: "章节标题", category: "text", description: "章节标题揭示", defaultProps: { title: "章节标题", subtitle: "CHAPTER" }, propsSchema: { title: { type: "text", label: "标题" }, subtitle: { type: "text", label: "副标题" } } },
  { id: "KeywordBurst", name: "关键词", category: "text", description: "高冲击关键词", defaultProps: { title: "关键词", subtitle: "" }, propsSchema: { title: { type: "text", label: "关键词" }, subtitle: { type: "text", label: "补充" } } },
  { id: "QuoteLockup", name: "金句卡", category: "text", description: "金句定格", defaultProps: { title: "金句", subtitle: "" }, propsSchema: { title: { type: "text", label: "金句" }, subtitle: { type: "text", label: "来源" } } },
  { id: "LowerThird", name: "人物条", category: "text", description: "下三分之一信息条", defaultProps: { title: "姓名", subtitle: "身份" }, propsSchema: { title: { type: "text", label: "标题" }, subtitle: { type: "text", label: "说明" } } },
  { id: "CaptionHighlight", name: "字幕高亮", category: "text", description: "口播字幕高亮条", defaultProps: { title: "字幕", value: "" }, propsSchema: { title: { type: "text", label: "字幕" }, value: { type: "text", label: "高亮词" } } },
  { id: "CompareSplit", name: "左右对比", category: "chart", description: "两种做法对照", defaultProps: { title: "对比", item1: "A", item2: "B" }, propsSchema: { title: { type: "text", label: "标题" }, item1: { type: "text", label: "左侧" }, item2: { type: "text", label: "右侧" } } },
  { id: "MetricFocus", name: "核心数字", category: "metric", description: "核心指标卡", defaultProps: { title: "指标", value: "87%" }, propsSchema: { title: { type: "text", label: "标题" }, value: { type: "text", label: "数值" } } },
  { id: "CounterTicker", name: "计数器", category: "metric", description: "滚动数字", defaultProps: { title: "计数", value: "7" }, propsSchema: { title: { type: "text", label: "标题" }, value: { type: "text", label: "数值" } } },
  { id: "ChapterMarker", name: "章节标记", category: "text", description: "章节编号", defaultProps: { value: "01", title: "章节" }, propsSchema: { value: { type: "text", label: "编号" }, title: { type: "text", label: "标题" } } },
  { id: "BulletStack", name: "要点列表", category: "text", description: "逐条要点", defaultProps: { title: "要点", item1: "一", item2: "二", item3: "三" }, propsSchema: { title: { type: "text", label: "标题" }, item1: { type: "text", label: "要点1" }, item2: { type: "text", label: "要点2" }, item3: { type: "text", label: "要点3" } } },
  { id: "StepFlow", name: "步骤流", category: "structure", description: "三步流程", defaultProps: { title: "流程", item1: "1", item2: "2", item3: "3" }, propsSchema: { title: { type: "text", label: "标题" }, item1: { type: "text", label: "步骤1" }, item2: { type: "text", label: "步骤2" }, item3: { type: "text", label: "步骤3" } } },
  { id: "EndLockup", name: "结尾卡", category: "brand", description: "收束 CTA", defaultProps: { title: "行动号召", subtitle: "" }, propsSchema: { title: { type: "text", label: "标题" }, subtitle: { type: "text", label: "补充" } } },
];

const legacyById = new Map(LEGACY_BUILT_IN_MOTION_CATALOG.map((item) => [item.id, item]));
const standardIds = new Set(STANDARD_MOTION_CATALOG.map((item) => item.id));
const BUILT_IN_MOTION_CATALOG = [
  ...STANDARD_MOTION_CATALOG.map((item) => {
    const legacy = legacyById.get(item.id);
    const timingSchema: Record<string, MotionPropSchema> = item.id === 'ChapterMarker'
      ? { chapters: { type: 'text', label: '章节（名称;开始秒;结束秒，以 | 分隔）' } }
      : item.id === 'CaptionHighlight' ? { lines: { type: 'text', label: '字幕（每行：开始秒|结束秒|文字）' } } : {};
    return legacy ? { ...item, ...legacy, propsSchema: { ...item.propsSchema, ...legacy.propsSchema, ...timingSchema } } : item;
  }),
  ...LEGACY_BUILT_IN_MOTION_CATALOG.filter((item) => !standardIds.has(item.id)),
];

export const MOTION_SCENE_PACK_VERSION = GENERATED_MOTION_SCENE_VERSION;

export const MOTION_CATALOG: MotionCatalogItem[] = [
  ...GENERATED_MOTION_SCENES.map((scene): MotionCatalogItem => ({
    id: scene.id,
    sceneId: scene.sceneId,
    name: scene.name,
    category: scene.category,
    description: scene.description,
    source: "external-motion-pack",
    sourceVersion: scene.sourceVersion,
    layouts: [...scene.layouts],
    selectionByLayout: { ...scene.selectionByLayout },
    statusByLayout: { ...scene.statusByLayout },
    entryMode: scene.entryMode,
    requiresPrevious: [...scene.requiresPrevious],
    requiresNext: [...scene.requiresNext],
    effects: [...scene.effects],
    durationFrames: scene.durationFrames,
    defaultProps: Object.fromEntries(Object.entries(scene.propsSchema).map(([key, schema]) => [key, "default" in schema ? schema.default : ""])),
    propsSchema: scene.propsSchema as Record<string, MotionPropSchema>,
  })),
  ...BUILT_IN_MOTION_CATALOG.map((item) => ({ ...item, source: "built-in" as const })),
];

export function getMotionCatalogItem(componentId: string | undefined) {
  return MOTION_CATALOG.find((item) => item.id === componentId);
}

export function createMotionLayerDraft(componentId: string, startFrame = 0) {
  const item = getMotionCatalogItem(componentId);
  if (!item) throw new Error(`Unknown motion component: ${componentId}`);
  const isScene = item.source === "external-motion-pack";
  return {
    kind: MOTION_COMPONENT_KIND,
    name: item.name,
    componentId: item.id,
    startFrame,
    durationFrames: item.durationFrames ?? 90,
    x: isScene ? 0 : 80,
    y: isScene ? 0 : 48,
    width: isScene ? 1080 : 520,
    height: isScene ? 1920 : 220,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    deleted: false,
    backgroundOpacity: isScene ? 0 : 0.82,
    motionProps: {
      ...item.defaultProps,
      ...(isScene ? {
        _sceneId: item.sceneId,
        _sourceVersion: item.sourceVersion,
        _entryMode: item.entryMode,
        _requiresPrevious: item.requiresPrevious,
        _requiresNext: item.requiresNext,
        _selectionByLayout: item.selectionByLayout,
        _statusByLayout: item.statusByLayout,
      } : {}),
    },
    allowedEdits: ["startFrame", "durationFrames", "x", "y", "width", "height", "opacity", "visible", "locked", "backgroundOpacity", "motionProps"] as const,
  };
}
