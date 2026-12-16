// Kanvis Video Copyright (c) 2026 Kanvis Chen MIT License - https://opensource.org/licenses/MIT
export type SemanticCaption = { id: string; text: string; startMs: number; endMs: number };
export type SemanticMotionSuggestion = {
  captionId: string;
  componentId: string;
  confidence: number;
  reason: string;
  startFrame: number;
  durationFrames: number;
  props: Record<string, unknown>;
  alternatives: string[];
};

const RULES: Array<{ test: RegExp; componentId: string; alternatives: string[]; reason: string }> = [
  { test: /(?:\d+(?:\.\d+)?\s*(?:%|万|亿|倍|元|秒|ms|fps))|(?:增长|下降|提升|指标|数据)/i, componentId: "MetricFocus", alternatives: ["CounterTicker", "DeltaBadge", "MetricBar"], reason: "检测到数字或指标表达" },
  { test: /(?:第[一二三四五六七八九十\d]+|首先|其次|最后|步骤|阶段)/, componentId: "StepFlow", alternatives: ["BulletStack", "TimelineRail", "ChapterMarker"], reason: "检测到步骤或阶段结构" },
  { test: /(?:对比|相比|而|但是|传统|新方案|VS|versus)/i, componentId: "CompareSplit", alternatives: ["BeforeAfter", "DualMetricBar", "MatrixQuadrant"], reason: "检测到对比关系" },
  { test: /[?？]|(?:为什么|怎么|是什么|难道)/, componentId: "QuestionCard", alternatives: ["TitleReveal", "KeywordBurst"], reason: "检测到问题或悬念" },
  { test: /(?:定义|所谓|是指|意味着|本质是)/, componentId: "DefinitionCard", alternatives: ["QuoteLockup", "CaptionHighlight"], reason: "检测到概念定义" },
  { test: /(?:总结|记住|关键是|核心是|最重要)/, componentId: "QuoteLockup", alternatives: ["KeywordBurst", "EndLockup"], reason: "检测到金句或核心结论" },
];

function extractValue(text: string) {
  return text.match(/\d+(?:\.\d+)?\s*(?:%|万|亿|倍|元|秒|ms|fps)?/i)?.[0] ?? "";
}

/** Deterministic first-pass planner. AI providers may enrich or replace its ranked suggestions. */
export function planCaptionMotions(captions: SemanticCaption[], fps: number, density = 0.45): SemanticMotionSuggestion[] {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("fps must be positive");
  const spacingMs = Math.max(1_500, 5_500 - Math.min(1, Math.max(0, density)) * 3_000);
  let lastEnd = -Infinity;
  const result: SemanticMotionSuggestion[] = [];
  for (const caption of captions) {
    const matched = RULES.find((rule) => rule.test.test(caption.text));
    if (!matched || caption.startMs - lastEnd < spacingMs) continue;
    const startFrame = Math.max(0, Math.round(caption.startMs / 1_000 * fps));
    const durationFrames = Math.max(Math.round(fps * 1.2), Math.round((caption.endMs - caption.startMs) / 1_000 * fps));
    result.push({
      captionId: caption.id, componentId: matched.componentId, confidence: 0.78, reason: matched.reason,
      startFrame, durationFrames, alternatives: matched.alternatives,
      props: { title: caption.text, subtitle: matched.reason, value: extractValue(caption.text) },
    });
    lastEnd = caption.endMs;
  }
  return result;
}

