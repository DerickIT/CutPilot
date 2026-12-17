import { describe, expect, it } from "vitest";

import {
  applyArtifactBatch,
  redoArtifactEdit,
  undoArtifactEdit,
  visualArtifactSchema,
  type VisualArtifact,
} from "../src/index.js";

function sampleArtifact(): VisualArtifact {
  return visualArtifactSchema.parse({
    schemaVersion: "1",
    artifactId: "artifact-batch-test",
    workflowId: "wf-test",
    mode: "animation",
    engine: "hyperframes",
    projectDir: "hf_project",
    sourceRevision: 1,
    editRevision: 0,
    status: "preview-ready",
    capabilities: { preview: true, render: true, editableParameters: [] },
    canvas: { width: 1920, height: 1080, fps: 30, durationFrames: 300 },
    editableLayers: [
      {
        id: "layer-title",
        name: "Title",
        kind: "text",
        text: "Hello",
        startFrame: 0,
        durationFrames: 120,
        x: 100,
        y: 100,
        width: 800,
        height: 120,
        rotation: 0,
        opacity: 1,
        visible: true,
        deleted: false,
        locked: false,
        allowedEdits: ["startFrame", "durationFrames", "x", "y", "width", "height", "rotation", "opacity", "visible", "locked", "text", "textStyle"],
      },
      {
        id: "layer-card",
        name: "Card",
        kind: "motion-component",
        startFrame: 30,
        durationFrames: 150,
        x: 200,
        y: 300,
        width: 600,
        height: 400,
        rotation: 0,
        opacity: 1,
        visible: true,
        deleted: false,
        locked: false,
        allowedEdits: ["startFrame", "durationFrames", "x", "y", "width", "height", "rotation", "opacity", "visible", "locked"],
      },
    ],
    outputs: [],
    history: [],
    redoStack: [],
    updatedAt: "2026-12-03T00:00:00.000Z",
  });
}

describe("applyArtifactBatch (Editroom MCPDraft-style atomic undo)", () => {
  it("applies multiple mutations in one revision and undoes/redoes them as a single step", () => {
    const base = sampleArtifact();
    const afterBatch = applyArtifactBatch({
      artifact: base,
      baseRevision: 0,
      label: "AI multi-edit",
      operations: [
        { type: "update_layer", layerId: "layer-title", patch: { text: "Updated", x: 240 } },
        { type: "split_layer", layerId: "layer-card", splitFrame: 90 },
        { type: "delete_layer", layerId: "layer-title" },
      ],
    });

    expect(afterBatch.editRevision).toBe(1);
    expect(afterBatch.history).toHaveLength(1);
    expect(afterBatch.history[0]?.kind).toBe("batch");
    expect(afterBatch.editableLayers).toHaveLength(3);
    expect(afterBatch.editableLayers.find((l) => l.id === "layer-title")?.deleted).toBe(true);
    expect(afterBatch.editableLayers.find((l) => l.id === "layer-card")?.durationFrames).toBe(60);

    const undone = undoArtifactEdit(afterBatch);
    expect(undone.history).toHaveLength(0);
    expect(undone.redoStack).toHaveLength(1);
    expect(undone.editableLayers).toHaveLength(2);
    expect(undone.editableLayers.find((l) => l.id === "layer-title")).toMatchObject({
      text: "Hello",
      x: 100,
      deleted: false,
      visible: true,
    });
    expect(undone.editableLayers.find((l) => l.id === "layer-card")?.durationFrames).toBe(150);

    const redone = redoArtifactEdit(undone);
    expect(redone.history).toHaveLength(1);
    expect(redone.redoStack).toHaveLength(0);
    expect(redone.editableLayers).toHaveLength(3);
    expect(redone.editableLayers.find((l) => l.id === "layer-title")?.deleted).toBe(true);
    expect(redone.editableLayers.find((l) => l.id === "layer-card")?.durationFrames).toBe(60);
  });

  it("throws without leaving partial mutations when a later operation in the batch fails", () => {
    const base = sampleArtifact();
    expect(() =>
      applyArtifactBatch({
        artifact: base,
        baseRevision: 0,
        operations: [
          { type: "update_layer", layerId: "layer-title", patch: { x: 500 } },
          { type: "delete_layer", layerId: "non-existent-layer" },
        ],
      }),
    ).toThrow(/Editable layer not found/);

    expect(base.editableLayers.find((l) => l.id === "layer-title")?.x).toBe(100);
    expect(base.editRevision).toBe(0);
  });
});
