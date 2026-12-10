# Delivery roadmap (one working vertical slice at a time)

## Milestone M0 | Verified foundation
Wails official scaffold tested on Windows; Go reducer + schema aligned; sample 5s local media; renderer and FFmpeg spikes; licenses documented. Exit: tests and evidence, no UI promise.

## M1 | P0 usable rough-cut prototype
The creator imports one local Chinese talking-head video and a strict timed transcript, corrects text, selects a source range to delete, and receives a continuous local timeline with synchronized captions. CutPilot persists the project, supports undo/redo, previews the committed revision, and exports a local 1080p H.264 result through parameterized FFmpeg. P0 jobs may be in memory; cancellation or failure never changes canonical state and requires retry after process exit. SRT/VTT and local ASR are follow-up import adapters. Knowledge/citations, AI scene planning, Remotion, cloud TTS, multi-asset editing, relink, and advanced motion remain outside P0. Exit: a clean Windows installation passes the 60-second acceptance case in `docs/contracts/p0-rough-cut.md`.

## M1 follow-up | Educational editing
After the P0 rough cut is usable, add deterministic chapter cards, cleanup proposals, knowledge and citation review, transcript-anchored scene plans, and offline fallbacks as separate contracts and acceptance cases.

## P0 implementation sequence

1. **Freeze domain and persistence contracts** — include source asset metadata, project snapshot versioning, retained clip segments, deterministic source-to-timeline mapping, and transactional Turn history. Keep imported source media external.
2. **Connect persistent project lifecycle** — create/open the project directory, load the canonical snapshot, persist each Turn before updating the service projection, and close the store on application shutdown.
3. **Implement strict import** — validate a local video, hash and probe it, parse the timed transcript, then commit asset, clip, and words atomically. JSON is the first format; SRT/VTT are adapters behind the same validation boundary.
4. **Implement editing semantics** — word correction changes text only; ripple deletion splits retained source clips and concatenates the remaining timeline. Mapping and undo data must be deterministic and persisted.
5. **Implement shared media plan** — derive subtitle cues and render inputs from the canonical source-to-timeline mapping. Use fixed, parameterized FFmpeg arguments for preview and export.
6. **Connect the Windows UI** — use official generated Wails bindings to import, edit, delete, undo/redo, preview, export, cancel, and retry. The UI refreshes from committed Go projections.
7. **Prove the vertical slice** — run focused Go tests, then a clean Windows smoke test using a 60-second fixture with Unicode paths. Frontend tests remain deferred until the user re-enables them; report that limitation clearly.

Each step must preserve the acceptance cases in `docs/contracts/p0-rough-cut.md`. Do not start M1 follow-up or M2 work until the P0 vertical slice is proven on Windows.

## M2 | AI-directed educational motion
Three coherent style packs; own Remotion title, formula, research, diagram, and chart components; transcript-anchored scene plans; key knowledge and citation ledger; custom media slots; scene recommendations with deterministic fallback; lightweight editable timeline. Exit: a realistic 3-minute teaching video assembled from one talking-head source has understandable visual explanations, and every displayed citation is either verified or visibly marked for review.

## M3 | Agent director
Task-routed models, typed tool loop, stage/validate/commit, budgets, incremental planning, 30 core evaluation cases. Exit: 12 edit intents with documented pass rates; offline fallback remains.

## M4 | MotionGit compatibility + batch
Safe import/render for proven compatible public `.motion` samples; 300-project template preset workflow and batch export queues; caches; performance report. Exit: no undocumented profile silently passes validation.

## Explicit exclusions
Complex multi-camera NLE, arbitrary template JS execution, plugin marketplace/paid MotionGit procurement automation, generative video, unlimited asset sources, cloud render and account system.

## M1 canonical user story

Given a Chinese Unicode source path, a creator imports one talking-head video. CutPilot extracts a transcript, proposes lesson chapters and key knowledge, highlights cleanup opportunities, generates reviewable educational motion suggestions, and lets the creator correct the transcript, accept or reject suggestions, inspect citation status, and export a synced 1080p H.264 file. The project can be copied and reopened; the source can be relinked; an interrupted export restores the latest committed edit state and exposes a retryable job. No source media is uploaded without an explicit cloud consent flow.
