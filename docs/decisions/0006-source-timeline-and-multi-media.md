# ADR-0006 | Source provenance, timeline mapping, and multi-media semantics

Status: Accepted, 2026-12-07.

## Context

Chinese talking-head footage can be VFR, rotated, or accompanied by separate audio. A project may reference multiple source videos and audio assets. Word IDs and source timestamps must remain useful after cleanup and timeline edits.

## Decision

CutPilot uses three distinct coordinate systems:

- `source_us`: normalized source-media time for a specific asset;
- `timeline_us`: project edit time after placement and cuts;
- `frame`: an integer render coordinate derived from timeline time and rational FPS.

Persistent state and reducer operations use signed 64-bit microseconds and half-open ranges `[start, end)`. Floating point is not used for persisted timeline meaning. Frame conversion happens only at the renderer boundary.

Every clip, word, audio item, and mapping segment identifies its source asset. Source PTS, probe metadata, and provenance are retained separately from the user-facing timeline placement. A source file can be missing or moved without invalidating the rest of the project; the asset becomes unavailable until relinked.

Source-to-timeline mappings are explicit ordered segments. A mapping can contain gaps created by cleanup. Source and timeline boundaries are deterministic and end-exclusive. Reusing a source asset is allowed only through separate explicit placements; accidental overlap is rejected by validation.

Deleting source content and changing timeline layout are separate intents:

- deleting source content removes or updates the affected words and placements;
- a ripple operation compresses later timeline content;
- a keep-gap operation preserves the resulting timeline gap.

No operation silently chooses between ripple and keep-gap semantics. Anchored overlays retain their word IDs; when an anchor is removed, reanchoring follows the documented deterministic nearest-word policy, and unresolved anchors become explicit rather than silently inventing content.

## Consequences

Import, proxy generation, ASR, subtitles, and export must preserve the distinction between source and timeline time. VFR, rotation, negative or discontinuous PTS, and Unicode Windows paths require fixtures before media support is considered complete. The existing domain mapping tests are the first executable evidence, not the full media contract.

## Acceptance evidence

- A project with two source assets maps each asset to the correct timeline intervals.
- Deleted source gaps map to `ok=false` rather than an invented timestamp.
- Adjacent half-open ranges map deterministically at the shared boundary.
- Ripple and keep-gap operations have distinct snapshots and inverse operations.
- A moved Unicode source path can be relinked without changing word IDs or source PTS.
