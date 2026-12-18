---
title: Kanvis Studio gstack verification progress
type: SOL
source_type: self
source: local browser and render verification
date: 2026-11-06
tags: [kanvis, qa, gstack]
themes: [video-editor]
relationships: []
status: draft
---

# Verification status — incomplete

The goal remains active. No remote push or release was performed.

## Verified

- Real browser: component preview changes over time; explicit insertion creates an independent layer; title edits persist; undo and redo restore the corresponding values; reload retains edits.
- Real browser: X-position editing persists; dragging the timeline end handle changes duration; undo restores both. Test insertions from successful runs were undone.
- Timeline ruler labels now have absolute positioning matching their calculated horizontal coordinates. Preview toolbar controls now use a row, preventing the first controls from overflowing underneath the top bar.
- Demo: four timed chapters, eight timed caption lines, sequential independent cards. Six duplicate template layers are hidden with their data retained. A prior failed-run test layer is also hidden.
- Browser seeks at frames 45, 210, 600, then 45 restore the expected caption and component. Preview iframe no longer renders a second copy of editor-owned motion components.
- Actual HyperFrames render completed: 1920×1080, 30 fps, 840 frames, 28 seconds. The extracted 7-second frame contains the matching chapter progress, StepFlow component, and second caption; no frozen first caption.
- Core tests: 36 passed. Additional preview bridge execution test verifies trusted forward/backward seeks dispatch hf-seek and untrusted messages do not.

## Repairs

- HTTP layer edits reuse the core patch schema, which includes motionProps, backgroundOpacity, mediaStartFrame, and objectPosition. The duplicated HTTP schema previously rejected valid motion edits.
- Standalone HTML embeds the same SVG renderer as the editor and renders each requested frame instead of a fixed frame 18.
- Canvas passes its actual fps to motion components.
- New components are positioned within the canvas instead of offsetting downward according to the total number of layers.
- Timed caption lines use a multiline editor rather than a single-line input that removes line breaks.

## Evidence location

Workspace scratch task `20261106_gstack_qa`: browser-report.json, edit-report.json, seek screenshots, export-7.png, demo-verified.mp4, and artifact-before-demo-repair.json. Local paths and runtime data are intentionally excluded from this repository.

## Still required

- Video/audio/image import, SRT import, export through the workbench button, and resulting media playback need full UI verification.
- Inspect the exported movie at remaining scene boundaries and during animations, not only at seven seconds.
- Component catalog still contains category-shared drawings and external scene placeholders; catalog count is not proof of distinct implemented effects or parity with competitors.
- Native imported runtime behavior, effects/transitions, media timing and preview/export parity need coverage beyond the current SVG demonstration.
- Full test suite and final review are pending after remaining changes.
- Subsequent UI video-import check passed: a 3-second MP4 imported via the file chooser, persisted durationMs=3000, and created a 90-frame video layer. Undo restored the timeline. This does not yet verify embedded audio or a trimmed-media export. The `import-report.json` evidence records the result.
- HyperFrames emitted local-font portability and nested-composition warnings. The successful local render does not prove portability to other machines.
