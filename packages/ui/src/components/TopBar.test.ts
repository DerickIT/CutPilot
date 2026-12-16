import type { VisualArtifact } from "@visualhyper/core";
import { describe, expect, it } from "vitest";

import { exportUnavailableReason } from "./TopBar";

function artifact(overrides: Partial<VisualArtifact> = {}): VisualArtifact {
  return {
    schemaVersion: "1",
    artifactId: "artifact-test",
    workflowId: "test",
    mode: "footage",
    engine: "hyperframes",
    projectDir: ".",
    compositionId: "main",
    sourceRevision: 1,
    editRevision: 1,
    status: "preview-ready",
    capabilities: { preview: true, render: true, editableParameters: [] },
    editableLayers: [],
    outputs: [],
    history: [],
    redoStack: [],
    updatedAt: "2026-08-10T00:00:00.000Z",
    ...overrides,
  };
}

describe("exportUnavailableReason", () => {
  it("explains each project capability gate", () => {
    expect(exportUnavailableReason(null)).toContain("读取");
    expect(exportUnavailableReason(artifact({ capabilities: { preview: true, render: false, editableParameters: [] } }))).toContain("仅支持预览");
    expect(exportUnavailableReason(artifact({ compositionId: undefined }))).toContain("合成标识");
    expect(exportUnavailableReason(artifact({ status: "building" }))).toContain("building");
  });

  it("enables export for a complete preview-ready artifact", () => {
    expect(exportUnavailableReason(artifact())).toBeNull();
  });
});
