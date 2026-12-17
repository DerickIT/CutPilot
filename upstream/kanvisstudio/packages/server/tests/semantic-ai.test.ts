import { afterEach, describe, expect, it } from "vitest";

import { planCaptionsWithModel } from "../src/semantic-ai.js";

const saved = { base: process.env.KANVIS_AI_BASE_URL, key: process.env.KANVIS_AI_API_KEY, model: process.env.KANVIS_AI_MODEL };

afterEach(() => {
  if (saved.base === undefined) delete process.env.KANVIS_AI_BASE_URL; else process.env.KANVIS_AI_BASE_URL = saved.base;
  if (saved.key === undefined) delete process.env.KANVIS_AI_API_KEY; else process.env.KANVIS_AI_API_KEY = saved.key;
  if (saved.model === undefined) delete process.env.KANVIS_AI_MODEL; else process.env.KANVIS_AI_MODEL = saved.model;
});

describe("semantic caption model planner", () => {
  it("uses deterministic rules when no private model configuration exists", async () => {
    delete process.env.KANVIS_AI_BASE_URL; delete process.env.KANVIS_AI_API_KEY; delete process.env.KANVIS_AI_MODEL;
    const result = await planCaptionsWithModel([{ id: "c1", text: "增长了 38%", startMs: 0, endMs: 1_800 }], 30);
    expect(result.provider).toBe("rules");
    expect(result.suggestions[0]?.componentId).toBe("MetricFocus");
  });

  it("validates model JSON and converts subtitle time into frames", async () => {
    process.env.KANVIS_AI_BASE_URL = "https://model.invalid/v1"; process.env.KANVIS_AI_API_KEY = "secret"; process.env.KANVIS_AI_MODEL = "test-model";
    const fetcher = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ suggestions: [{ captionId: "c1", componentId: "QuestionCard", confidence: .91, reason: "悬念", props: { title: "为什么？" }, alternatives: ["TitleReveal"] }] }) } }] }), { status: 200, headers: { "content-type": "application/json" } });
    const result = await planCaptionsWithModel([{ id: "c1", text: "为什么？", startMs: 1_000, endMs: 2_500 }], 30, .65, fetcher);
    expect(result.provider).toBe("model");
    expect(result.model).toBe("test-model");
    expect(result.suggestions[0]).toMatchObject({ startFrame: 30, durationFrames: 45, componentId: "QuestionCard" });
  });
});
