# Architectural baseline v0.2 (approved product B/C/B)

Formal decisions live in `docs/decisions/*.md`. This file is the current decision index; if an index summary and an ADR disagree, the accepted ADR is authoritative. New architectural changes require a new ADR or an explicit amendment to an existing one.

## Confirmed
- Use Go + Wails 3 + React/TS for desktop, Windows 11 first; macOS later. Wails generated files stay based on its **official template**, not handwritten mock API bindings.
- Primary creation input is one teacher talking-head video; AI converts lesson content into reviewable educational scenes, motion graphics, knowledge items, citations, and edits.
- Full NLE, multi-camera, video generation, remote render, third-party executable skills and full marketplace are out of initial scope.
- Media stays local by default. Cloud operations require explicit consent and bounded data; cloud TTS is a separate opt-in capability from ASR.
- Project source of truth is complete Go-owned state and an append-only Turn log; the project snapshot is portable and diffable, and persistence/recovery is required for the first usable editing slice.
- A project may reference multiple source video or audio assets. Source provenance and source-to-timeline mappings are retained; React's five tracks are a simplified projection of richer internal lanes.
- Offline editing and local export remain usable when cloud TTS is unavailable or declined.
- **Own Remotion runtime first**. `.motion` packages are accepted only after verified parser/renderer spikes; HyperFrames optional after MVP.
- The distributed application carries a pinned Remotion runtime and component version; preview and export share that runtime.
- Unified template catalog; keep Template (executable rendering), Style Pack (visual rules), Skill (agent guidance), Workflow (trusted orchestration) distinct.
- Three experiences: transcript-first, scene-based, simple five-track timeline; no unrestricted keyframe editor in first release. AI output is a typed, transcript-anchored scene plan with deterministic fallback, and knowledge/citation status remains inspectable and user-reviewable.

## Engineering contracts
- Time `int64` microseconds and half-open ranges; rational fps; explicit source PTS mapping.
- Render artifacts keyed on component version, props, fonts, dimensions, duration, fps, runtime, and asset digests.
- Canonical Op/Turn boundary, single writer, idempotent jobs, undo by inverse Op in append-only log; tests before storage release.
- Semantic LLM plans must output typed JSON with IDs; no arbitrary ffmpeg command generation.
- Template providers advertise `inspect, validate, prepare, render segment`; Go contract and Node transport must be versioned; do not do per-frame IPC at export scale.
- Low quality fallback must work offline without LLM.

## Accepted ADR index

- `0001-template-source-separation.md` — skills, templates, and style packs remain separate trust domains.
- `0002-lightweight-timeline.md` — the first UI is a limited timeline, not a full NLE.
- `0003-local-render-first.md` — local rendering and explicit licensing/spike evidence come first.
- `0004-canonical-project-state.md` — Go canonical state, portable snapshots, and five-track UI projection.
- `0005-turn-revision-and-recovery.md` — atomic Turns, revisions, idempotency, and crash recovery.
- `0006-source-timeline-and-multi-media.md` — source provenance, mapping, gaps, and multiple assets.
- `0007-cloud-tts-and-bundled-render-runtime.md` — opt-in TTS and pinned distributed rendering.

## New accepted ADR

- `0008-content-directed-educational-editing.md` — one-video input, AI-directed educational motion, and reviewable knowledge/citation management.

## Open ADRs that are **not** automatically settled
- Actual `.motion` supported profiles, signature handling and runtime API: `SPIKES.md`.
- Preview implementation (double video element vs pre-concatenated low-res preview) and A/V sync.
- FFmpeg build/distribution license, audio filter choices and hardware encoder parity.
- ASR word-level accuracy and diarization behavior on Mandarin footage.
- Remotion commercial license and render billing for actual distributed-client use.
- Wails 3 build-tool versions and signing packaging must follow official stable template.
