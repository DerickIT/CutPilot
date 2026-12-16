import { describe, expect, it } from "vitest";
import { planCaptionMotions } from "../src/semantic-caption-planner.js";

describe("semantic caption planner", () => {
  it("maps metrics, steps and questions to editable motion suggestions", () => {
    const result = planCaptionMotions([
      { id: "a", text: "核心指标提升了 87%", startMs: 0, endMs: 2_000 },
      { id: "b", text: "第一步，先整理全部素材", startMs: 6_000, endMs: 8_000 },
      { id: "c", text: "为什么这套方法有效？", startMs: 12_000, endMs: 14_000 },
    ], 30, 1);
    expect(result.map((item) => item.componentId)).toEqual(["MetricFocus", "StepFlow", "QuestionCard"]);
    expect(result[0]?.props.value).toBe("87%");
    expect(result[1]?.startFrame).toBe(180);
  });

  it("throttles crowded suggestions", () => {
    const result = planCaptionMotions([
      { id: "a", text: "提升 20%", startMs: 0, endMs: 1_000 },
      { id: "b", text: "增长 30%", startMs: 1_100, endMs: 2_000 },
    ], 30, 1);
    expect(result).toHaveLength(1);
  });
});

