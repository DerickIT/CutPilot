import { describe, expect, it } from "vitest";
import { parseSrt } from "./srt-import";

describe("parseSrt", () => {
  it("parses multiline SRT captions", () => {
    const result = parseSrt("1\n00:00:01,250 --> 00:00:03,000\n第一行\n第二行", "scene-1");
    expect(result[0]).toMatchObject({ sceneId: "scene-1", startMs: 1250, endMs: 3000, text: "第一行\n第二行" });
  });
  it("rejects reversed timing", () => expect(() => parseSrt("1\n00:00:03,000 --> 00:00:01,000\n错误", "scene-1")).toThrow());
});
