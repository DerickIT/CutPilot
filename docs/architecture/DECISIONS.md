# Architectural baseline v0.2 (approved product B/C/B)

## Confirmed
- Use Go + Wails 3 + React/TS for desktop, Windows 11 first; macOS later. Wails generated files stay based on its **official template**, not handwritten mock API bindings.
- Primary workflow: talking-head raw footage -> words/cleanup -> scenes/templates -> lightweight timeline -> local render/export.
- Full NLE, multi-camera, video generation, remote render, third-party executable skills and full marketplace are out of initial scope.
- Media stays local by default. Cloud ASR is optional with explicit confirmation; cloud LLM receives limited transcript/project metadata.
- Project source of truth is Go-owned state and op-log; SQLite later; transcript is tied to original media; visual placements anchor to words where possible.
- **Own Remotion runtime first**. `.motion` packages are accepted only after verified parser/renderer spikes; HyperFrames optional after MVP.
- Unified template catalog; keep Template (executable rendering), Style Pack (visual rules), Skill (agent guidance), Workflow (trusted orchestration) distinct.
- Three experiences: transcript-first, scene-based, simple five-track timeline; no unrestricted keyframe editor in first release.

## Engineering contracts
- Time `int64` microseconds and half-open ranges; rational fps; explicit source PTS mapping.
- Render artifacts keyed on component version, props, fonts, dimensions, duration, fps, runtime, and asset digests.
- Canonical Op/Turn boundary, single writer, idempotent jobs, undo by inverse Op in append-only log; tests before storage release.
- Semantic LLM plans must output typed JSON with IDs; no arbitrary ffmpeg command generation.
- Template providers advertise `inspect, validate, prepare, render segment`; Go contract and Node transport must be versioned; do not do per-frame IPC at export scale.
- Low quality fallback must work offline without LLM.

## Open ADRs that are **not** automatically settled
- Actual `.motion` supported profiles, signature handling and runtime API: `SPIKES.md`.
- Preview implementation (double video element vs pre-concatenated low-res preview) and A/V sync.
- FFmpeg build/distribution license, audio filter choices and hardware encoder parity.
- ASR word-level accuracy and diarization behavior on Mandarin footage.
- Remotion commercial license and render billing for actual distributed-client use.
- Wails 3 build-tool versions and signing packaging must follow official stable template.
