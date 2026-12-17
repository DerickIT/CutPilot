import { describe, expect, it } from "vitest";
import type { EditableLayer } from "@visualhyper/core";

import { buildPastePatchForLayer, extractCopiedLayerAttrs } from "./PasteAttrsDialog";

describe("PasteAttrsDialog helpers (OpenFilm-style selective attribute paste)", () => {
  const source: EditableLayer = {
    id: "src",
    name: "Source",
    kind: "text",
    startFrame: 0,
    durationFrames: 90,
    x: 120,
    y: 240,
    width: 640,
    height: 100,
    rotation: 5,
    opacity: 0.85,
    borderRadius: "16px",
    textStyle: { color: "#F5B841", fontSize: 48 },
    effects: { blur: 2, saturation: 1.2 },
    transitionIn: { type: "fade", durationMs: 300 },
    visible: true,
    deleted: false,
    locked: false,
    allowedEdits: ["x", "y", "width", "height", "rotation", "opacity", "borderRadius", "textStyle", "effects", "transitionIn"],
  };

  const target: EditableLayer = {
    id: "dst",
    name: "Target",
    kind: "video",
    startFrame: 0,
    durationFrames: 120,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    rotation: 0,
    opacity: 1,
    visible: true,
    deleted: false,
    locked: false,
    // video layer does NOT allow textStyle
    allowedEdits: ["x", "y", "width", "height", "rotation", "opacity", "borderRadius", "effects"],
  };

  it("extracts copied attribute groups and filters paste patch by target allowedEdits", () => {
    const copied = extractCopiedLayerAttrs(source);
    const patch = buildPastePatchForLayer(target, copied, new Set(["place", "appearance", "effects", "typography"]));
    expect(patch).toMatchObject({
      x: 120,
      y: 240,
      width: 640,
      height: 100,
      rotation: 5,
      opacity: 0.85,
      borderRadius: "16px",
      effects: { blur: 2, saturation: 1.2 },
    });
    expect("textStyle" in patch).toBe(false);
  });
});
