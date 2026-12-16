import { describe, expect, it } from "vitest";
import { lintComposition } from "./composition-lint";

describe("lintComposition", () => {
  it("detects placeholders and overruns without flagging engine-native media", () => {
    const issues = lintComposition({ canvas: { width: 100, height: 100, fps: 30, durationFrames: 90 }, editableLayers: [
      { id: "v", kind: "video", startFrame: 0, durationFrames: 120, x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, visible: true, locked: false, deleted: false, allowedEdits: [] },
      { id: "t", kind: "text", text: "标题", startFrame: 0, durationFrames: 60, x: 0, y: 0, width: 50, height: 20, rotation: 0, opacity: 1, visible: true, locked: false, deleted: false, allowedEdits: [] },
    ] } as never);
    expect(issues.map((issue) => issue.rule)).toEqual(expect.arrayContaining(["over-duration", "placeholder-text"]));
    expect(issues.map((issue) => issue.rule)).not.toContain("missing-asset");
  });

  it("persists ignored issue keys at project level", () => {
    const issues = lintComposition({ canvas: { width: 100, height: 100, fps: 30, durationFrames: 90 }, ignoredQualityIssues: ["placeholder-text:t"], editableLayers: [
      { id: "t", kind: "text", text: "标题", startFrame: 0, durationFrames: 60, x: 0, y: 0, width: 50, height: 20, rotation: 0, opacity: 1, visible: true, locked: false, deleted: false, allowedEdits: [] },
    ] } as never);
    expect(issues.map((issue) => issue.rule)).not.toContain("placeholder-text");
  });

  it("reports only explicit asset bindings missing from the project asset table", () => {
    const artifact = { canvas: { width: 100, height: 100, fps: 30, durationFrames: 90 }, editableLayers: [
      { id: "native", kind: "video", startFrame: 0, durationFrames: 90, x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, visible: true, locked: false, deleted: false, allowedEdits: [] },
      { id: "bound", assetId: "asset-video", kind: "video", startFrame: 0, durationFrames: 90, x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, visible: true, locked: false, deleted: false, allowedEdits: [] },
    ] } as never;
    expect(lintComposition(artifact, new Set()).filter((issue) => issue.rule === "missing-asset").map((issue) => issue.layerId)).toEqual(["bound"]);
    expect(lintComposition(artifact, new Set(["asset-video"])).map((issue) => issue.rule)).not.toContain("missing-asset");
  });

  it("accepts source-preserving adapter components as registered", () => {
    const artifact = { canvas: { width: 1080, height: 1920, fps: 30, durationFrames: 90 }, editableLayers: [
      { id: "tsx", componentId: "ExternalTitle", kind: "motion-component", text: "标题", motionProps: { _runtime: "remotion-tsx", _sourceHash: "abc123" }, startFrame: 0, durationFrames: 60, x: 0, y: 0, width: 1080, height: 300, rotation: 0, opacity: 1, visible: true, locked: false, deleted: false, allowedEdits: [] },
    ] } as never;
    expect(lintComposition(artifact).map((issue) => issue.rule)).not.toContain("unknown-component");
  });
});
