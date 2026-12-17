import { describe, expect, it } from "vitest";

import { PREVIEW_BRIDGE_SOURCE, PREVIEW_BRIDGE_VERSION } from "../src/preview-bridge";

describe("preview bridge semantic track controls", () => {
  it("advertises the protocol version that supports foundation and grouped track state", () => {
    expect(PREVIEW_BRIDGE_VERSION).toBe(5);
    expect(PREVIEW_BRIDGE_SOURCE).toContain("KANVIS_PREVIEW_SYNC_FOUNDATION");
    expect(PREVIEW_BRIDGE_SOURCE).toContain("KANVIS_PREVIEW_SYNC_TRACK_CONTROLS");
  });

  it("reapplies track state after layer sync and seek updates", () => {
    expect(PREVIEW_BRIDGE_SOURCE.match(/kanvisApplyTrackControls\(window\.__KANVIS_PREVIEW_TRACK_CONTROLS__\)/g)).toHaveLength(2);
    expect(PREVIEW_BRIDGE_SOURCE.match(/kanvisApplyFoundationState\(window\.__KANVIS_PREVIEW_FOUNDATION_STATE__\)/g)).toHaveLength(2);
  });
});
