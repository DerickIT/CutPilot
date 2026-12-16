import { describe, expect, it } from "vitest";
import { MOTION_CATALOG } from "../src/motion-protocol.js";
import { renderMotionComponentSvg } from "../src/motion-svg-renderer.js";

describe("shared motion SVG renderer", () => {
  it("renders every standard component deterministically and uniquely", () => {
    const standard = MOTION_CATALOG.filter((item) => item.source === "built-in");
    expect(standard).toHaveLength(110);
    const rendered = standard.map((item) => renderMotionComponentSvg({ componentId: item.id, frame: 18 }));
    expect(new Set(rendered).size).toBe(110);
    expect(rendered.every((svg, index) => svg.includes(`data-kanvis-motion="${standard[index]?.id}"`))).toBe(true);
  });
});

