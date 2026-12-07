# Delivery roadmap (one working vertical slice at a time)

## Milestone M0 | Verified foundation
Wails official scaffold tested on Windows; Go reducer + schema aligned; sample 5s local media; renderer and FFmpeg spikes; licenses documented. Exit: tests and evidence, no UI promise.

## M1 | Offline talking-head rough cut
Import; ffprobe/proxy; ASR or an existing/manual transcript; silence/cut proposals; transcript correction; basic subtitles; music ducking; 1080p H.264 export; minimal project persistence and recovery. Cloud TTS is a separate opt-in capability and must not be required for this offline path. Exit: a Chinese educational creator can import 5–10 minutes of footage, review a cleanup proposal, edit one transcript item, add captions, preview, and export on a clean Windows install; a failed or interrupted export preserves the latest edits and can be retried.

## M2 | Educational templates
3 coherent style packs; own Remotion title/research/chart components; custom media slots; scene recommendations with deterministic fallback; lightweight editable timeline. Exit: realistic 3min teaching video with visuals and citations only when source verified.

## M3 | Agent director
Task-routed models, typed tool loop, stage/validate/commit, budgets, incremental planning, 30 core evaluation cases. Exit: 12 edit intents with documented pass rates; offline fallback remains.

## M4 | MotionGit compatibility + batch
Safe import/render for proven compatible public `.motion` samples; 300-project template preset workflow and batch export queues; caches; performance report. Exit: no undocumented profile silently passes validation.

## Explicit exclusions
Complex multi-camera NLE, arbitrary template JS execution, plugin marketplace/paid MotionGit procurement automation, generative video, unlimited asset sources, cloud render and account system.

## M1 canonical user story

Given a Chinese Unicode source path, a creator imports one or more local video/audio assets, reviews cleanup proposals, edits transcript text, adds basic captions, adjusts a simple title placement, and exports a synced 1080p H.264 file. The project can be copied and reopened; source files can be relinked; an interrupted export restores the latest committed edit state and exposes a retryable job. No source media is uploaded without an explicit cloud consent flow.
