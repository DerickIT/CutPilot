import { describe, expect, it } from "vitest";

import { createMotionLayerDraft, getMotionCatalogItem, MOTION_CATALOG, MOTION_COMPONENT_KIND, MOTION_SCENE_PACK_VERSION } from "../src/motion-protocol.js";
import { editableLayerSchema } from "../src/artifact.js";

describe("motion protocol", () => {
  it("has a reusable catalog of MCS-compatible components", () => {
    expect(MOTION_CATALOG.length).toBeGreaterThanOrEqual(12);
    expect(getMotionCatalogItem("CompareSplit")?.name).toBe("左右对比");
  });

  it("includes the complete neutral motion-scene catalog", () => {
    const scenes = MOTION_CATALOG.filter((item) => item.source === "external-motion-pack");
    expect(MOTION_SCENE_PACK_VERSION).toBe("3.14.1-rc.1");
    expect(scenes).toHaveLength(54);
    expect(scenes.filter((item) => item.layouts?.includes("landscape"))).toHaveLength(47);
    expect(scenes.filter((item) => item.layouts?.includes("portrait"))).toHaveLength(54);
    expect(scenes.filter((item) => item.entryMode === "independent")).toHaveLength(38);
    expect(scenes.filter((item) => item.entryMode !== "independent")).toHaveLength(16);
    expect(JSON.stringify(scenes.map(({ name, description }) => ({ name, description })))).not.toMatch(/阿杜|adunext|adu-motion/i);
  });

  it("creates a layer that satisfies the artifact schema", () => {
    const draft = createMotionLayerDraft("MetricFocus", 30);
    const layer = editableLayerSchema.parse({
      id: "motion-metric-01",
      ...draft,
    });
    expect(layer.kind).toBe(MOTION_COMPONENT_KIND);
    expect(layer.componentId).toBe("MetricFocus");
    expect(layer.backgroundOpacity).toBe(0.82);
    expect(layer.motionProps?.title).toBe("指标");
  });
});
