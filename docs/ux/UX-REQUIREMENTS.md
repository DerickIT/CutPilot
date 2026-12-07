# Client UX contract

Workspace: left Transcript/Scenes tabs; center preview; right Inspector/AI; bottom compact five-lane timeline (main, overlay, captions, SFX, BGM). Responsive for 1366x768 minimum and 1920x1080 ideal.

Must include import wizard (source, language, ASR mode, aspect ratio), live step progress with cancel, reviewable silence/word proposals, transcript-to-preview highlight, template browser/filter, dragging new scene onto timeline, user media slots, chapter card, preview quality selector, export progress, version/undo/redo, job error recovery.

No silent AI deletions beyond explicitly opted-in confidence policy. Do not obscure original edits. The current product scope keeps ASR local or manual; any future cloud ASR requires a new decision and consent flow. Cloud TTS is a separate opt-in flow that shows uploaded text scope, provider/voice, cost estimate, cancellation, and offline status.
