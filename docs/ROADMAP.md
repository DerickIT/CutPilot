# Delivery roadmap (one working vertical slice at a time)

## Milestone M0 | Verified foundation
Wails official scaffold tested on Windows; Go reducer + schema aligned; sample 5s local media; renderer and FFmpeg spikes; licenses documented. Exit: tests and evidence, no UI promise.

## M1 | One-video educational rough cut
The creator imports one Chinese talking-head video. CutPilot performs local media analysis and ASR or accepts a manual transcript, proposes chapters and key knowledge, identifies silence or word-level cleanup candidates, supports transcript correction, adds basic subtitles and chapter cards, and exports a local 1080p H.264 result. Cloud TTS is a separate opt-in capability and must not be required for this offline path. Exit: a creator can review lesson structure, inspect at least one key knowledge item, accept or reject one cleanup proposal and one visual proposal, preview, and export on a clean Windows install; a failed or interrupted export preserves the latest edits and can be retried.
The creator imports one local Chinese talking-head video and a strict timed transcript, corrects text, selects a source range to delete, and receives a continuous local timeline with synchronized captions. CutPilot persists the project, supports undo/redo, previews the committed revision, and exports a local 1080p H.264 result through parameterized FFmpeg. P0 jobs may be in memory; cancellation or failure never changes canonical state and requires retry after process exit. SRT/VTT and local ASR are follow-up import adapters. Knowledge/citations, AI scene planning, Remotion, cloud TTS, multi-asset editing, relink, and advanced motion remain outside P0. Exit: a clean Windows installation passes the 60-second acceptance case in `docs/contracts/p0-rough-cut.md`.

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
