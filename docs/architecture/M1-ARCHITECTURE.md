# M1 architecture: persistent single-video rough cut

## Scope

M1 is the P0 usable rough-cut prototype defined in [`../contracts/p0-rough-cut.md`](../contracts/p0-rough-cut.md): one local talking-head video, timed transcript import, transcript correction, source-range deletion with ripple concatenation, local preview/export, and persistent project reopen. The first implementation accepts strict timed JSON; SRT/VTT and local ASR are follow-up import adapters. Cloud TTS, knowledge/citation ledger, Remotion components, `.motion` compatibility, multi-asset editing, and unrestricted timeline editing remain outside M1.

## Canonical state

Go owns the canonical project state. The current runtime snapshot remains the existing starter subset while the M1 target contract is introduced incrementally. The M1 target state contains:

- project identity and schema version;
- source assets with stable IDs, role, source path, source digest, availability, duration, and probe summary;
- clips with source and timeline ranges;
- immutable transcript words with source asset IDs and source ranges;
- source-to-timeline mapping segments;
- overlays and word anchors;
- cleanup proposals and review decisions;
- scene proposals with transcript anchors and review state;
- current revision and append-only Turn history in storage metadata.

The starter snapshot parser and schema remain version 1 until the M1 state types, migration, and compatibility tests are implemented. No consumer should treat the target contract as runtime support before those changes land.

Generated jobs, preview frames, proxies, waveforms, and export artifacts remain operational data. They reference a source revision and never replace canonical state.

## Project directory

A project is a directory:

```text
project/
  project.db
  manifest.json
  cache/
```

`project.db`, its WAL/SHM sidecars, and `manifest.json` remain together. Source media stays outside the project directory by default. The canonical asset stores the original user path, a stable source digest when available, and an availability state. Relinking changes the path reference through a Turn while preserving asset ID, word IDs, source timestamps, and provenance.

## Persistence

SQLite is the durable boundary. The first store schema persists projects, snapshots, Turns, and operational jobs. A project creation transaction writes the initial snapshot and project pointer together. A Turn transaction validates against the current revision, checks duplicate Turn ID and request digest, writes the resulting snapshot and Turn record, updates the project pointer, and commits atomically.

`Open` verifies the store schema, snapshot digest, project schema, and canonical snapshot before returning state. A duplicate Turn returns the original result. A stale base revision fails without writes. A corrupt snapshot fails closed and does not silently repair data. Reopen must preserve revision, state, Turn history, and Unicode metadata.

## Command boundary

React keeps interaction state only. User-confirmed edits become typed commands, cross the Wails transport as decimal-string revisions and microseconds, and enter Go through `DispatchTurn`. Go decodes, validates, applies, persists, and returns the new revision. The UI refreshes its projection from the committed result.

## Media and transcript

The first real import path is:

```text
local video path
  → source validation and digest
  → ffprobe metadata
  → asset and initial clip Turn
  → manual transcript JSON import
  → immutable word IDs
  → cleanup proposals and review Turns
```

All source and timeline values remain signed integer microseconds. P0 deletion uses ripple semantics for the sole main source: retained source segments are concatenated in timeline order, surviving words keep their source ranges and IDs, and their rendered subtitle times are derived from the updated mapping.

## Preview and export

M1 uses parameterized FFmpeg for the talking-head video, captions, and a bounded chapter-card overlay. Preview and export share the same timeline conversion, subtitle data, dimensions, and FPS inputs. A renderer worker and pinned Remotion runtime are M2 work.

Export is a revision-bound job. Cancellation and failure preserve the latest committed project state. A completed artifact is current only when its source revision equals the requested revision. P0 keeps operational jobs in memory; after process exit an incomplete job must be retried or discarded, while the project is reopened from its last committed snapshot.

## Security boundaries

No shell-generated FFmpeg text crosses from the UI or an AI model. Go builds a parameterized command graph, allocates output paths, validates source paths, bounds job parameters, and redacts diagnostics. Manual transcript and scene inputs are treated as untrusted data. Network access remains opt-in and is not required by the M1 offline path.

## M1 completion proof

M1/P0 is complete when a clean Windows installation can create or reopen a project, import a Unicode local video, preserve its asset identity, load a strict timed transcript, correct one word, delete a middle source range with continuous ripple mapping, preview the current revision, export a local 1080p H.264 file, close and reopen without losing the latest edit, and retry a cancelled or failed in-memory export without mutating canonical state. Educational knowledge/citation review and AI scene planning are follow-up milestones.
