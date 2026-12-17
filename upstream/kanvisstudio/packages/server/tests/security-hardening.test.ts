import { describe, expect, it } from "vitest";

import { fetchRelayModels, testRelayConnection } from "../src/ai-relay.js";
import { planCaptionsWithModel } from "../src/semantic-ai.js";

describe("AI relay SSRF & credential leak hardening", () => {
  it("blocks plain HTTP for non-local relay baseUrl", async () => {
    const res = await fetchRelayModels(
      { baseUrl: "http://evil.example.com/v1", apiKey: "sk-test-123456" },
      async () => {
        throw new Error("fetcher must not be called");
      },
    );
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/HTTPS/i);
  });

  it("blocks cloud metadata endpoints", async () => {
    const res = await testRelayConnection(
      { baseUrl: "https://169.254.169.254/latest", apiKey: "sk-test-123456", model: "gpt-4o-mini" },
      async () => {
        throw new Error("fetcher must not be called");
      },
    );
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/元数据/);
  });

  it("falls back to local rule engine when semantic-ai network request throws", async () => {
    const prevBase = process.env.KANVIS_AI_BASE_URL;
    const prevKey = process.env.KANVIS_AI_API_KEY;
    const prevModel = process.env.KANVIS_AI_MODEL;
    process.env.KANVIS_AI_BASE_URL = "https://relay.example.com/v1";
    process.env.KANVIS_AI_API_KEY = "sk-test-key";
    process.env.KANVIS_AI_MODEL = "gpt-4o-mini";
    try {
      const result = await planCaptionsWithModel(
        [{ id: "c1", text: "效率提升 300%，只需 3 步完成", startMs: 0, endMs: 3000 }],
        30,
        0.8,
        async () => {
          throw new Error("ECONNRESET");
        },
      );
      expect(result.provider).toBe("rules");
      expect(result.warning).toMatch(/网络请求异常|回退本地规则引擎/);
    } finally {
      if (prevBase === undefined) delete process.env.KANVIS_AI_BASE_URL;
      else process.env.KANVIS_AI_BASE_URL = prevBase;
      if (prevKey === undefined) delete process.env.KANVIS_AI_API_KEY;
      else process.env.KANVIS_AI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.KANVIS_AI_MODEL;
      else process.env.KANVIS_AI_MODEL = prevModel;
    }
  });
});
