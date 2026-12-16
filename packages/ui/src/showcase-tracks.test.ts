import { describe, expect, it } from "vitest";

import { classifyShowcaseTrack, packShowcaseTracks, pickMainVideoId } from "./showcase-tracks";

const defs = [
  { id: "M2", label: "M2 卡片", accent: "#FB923C" },
  { id: "V1", label: "V1 主视频", accent: "#38BDF8" },
  { id: "V2", label: "V2 画中画", accent: "#10B981" },
] as const;

function layer(partial: Record<string, unknown>) {
  return {
    deleted: false,
    kind: "video",
    width: 1920,
    height: 1080,
    startFrame: 0,
    durationFrames: 100,
    x: 0,
    y: 0,
    ...partial,
  } as never;
}

describe("showcase track packing", () => {
  it("overlapping clips on one track split into extra lanes", () => {
    const packed = packShowcaseTracks(
      [
        { clipId: "a", trackId: "M2", startFrame: 0, durationFrames: 40 },
        { clipId: "b", trackId: "M2", startFrame: 20, durationFrames: 40 },
        { clipId: "c", trackId: "M2", startFrame: 60, durationFrames: 20 },
      ],
      defs,
    );
    const m2 = packed.filter((track) => track.id.startsWith("M2"));
    expect(m2.map((track) => track.clips.map((clip) => clip.clipId))).toEqual([
      ["a", "c"],
      ["b"],
    ]);
  });

  it("keeps end-to-end clips on the same lane", () => {
    const packed = packShowcaseTracks(
      [
        { clipId: "a", trackId: "M2", startFrame: 0, durationFrames: 20 },
        { clipId: "b", trackId: "M2", startFrame: 20, durationFrames: 20 },
      ],
      defs,
    );
    expect(packed.find((track) => track.id === "M2")?.clips.map((clip) => clip.clipId)).toEqual(["a", "b"]);
    expect(packed.some((track) => track.id === "M2-2")).toBe(false);
  });

  it("only the full-canvas talking-head stays on V1", () => {
    const layers = [
      layer({ id: "hero", name: "康少数字人口播底片", durationFrames: 1659 }),
      layer({ id: "fg", name: "康少透明抠像前景", width: 420, height: 420, durationFrames: 66 }),
      layer({ id: "pip", name: "右下圆角口播 PIP", width: 360, height: 480, durationFrames: 420 }),
    ];
    const mainId = pickMainVideoId(layers, 1920, 1080, 1659);
    expect(mainId).toBe("hero");
    expect(classifyShowcaseTrack(layers[0]!, mainId)).toBe("V1");
    expect(classifyShowcaseTrack(layers[1]!, mainId)).toBe("V2");
    expect(classifyShowcaseTrack(layers[2]!, mainId)).toBe("V2");
  });
});
