# Acceptance scenarios

A. Import 1080p smartphone VFR Chinese talking-head footage; proxy must display correct rotation; no hidden upload.
B. Detect 1.2s silence and suggest shortening; before/after A/B playback, user can reject.
C. Remove repeated sentence without truncating meaning; source-to-timeline anchor preserved.
D. Add verified paper reference scene from user-provided reference; missing citation prompts user, never fabricates a source.
E. Template change updates only affected scene; original untouched; render cache invalidated appropriately.
F. Full offline rough-cut with basic captions exports with synced voice and music.
G. Kill app during render and reopen; project remains consistent, job can retry idempotently.
H. Import malformed/malicious .motion; typed error and no extraction escape or network.
I. Two agents submit independent PRs; contract tests pass after merge.
J. Copy a project containing two source assets, reopen it, and relink a moved Unicode path without changing word IDs or source provenance.
K. Serialize the same canonical state twice and obtain stable, diffable output; deleting generated caches does not change it.
L. Apply a duplicate Turn ID twice and observe one state change; reject a stale revision without mutating the project.
M. Kill an export, reopen the project, confirm the latest edits are intact, and retry or discard the job independently.
N. Decline cloud TTS consent and continue editing/exporting offline; an accepted TTS job creates a traceable reversible audio asset.
O. Preview and export the same scene with the pinned bundled renderer and verify equivalent frames for the same props, fonts, dimensions, FPS, and asset digests.
