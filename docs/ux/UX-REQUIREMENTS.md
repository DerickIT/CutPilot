# Client UX contract

Primary workspace starts with a single teacher video. After analysis it becomes: left Transcript/Knowledge/Scenes tabs; center preview; right Inspector/AI/Citations panel; bottom compact five-lane timeline (main, overlay, captions, SFX, BGM). Responsive for 1366x768 minimum and 1920x1080 ideal.

Must include a one-video import wizard (source, language, ASR mode, aspect ratio), live analysis progress with cancel, lesson outline and key knowledge review, citation status, reviewable silence/word proposals, transcript-to-preview highlight, AI visual proposal cards, template browser/filter, dragging a scene onto the timeline, optional user media slots, chapter cards, preview quality selector, export progress, version/undo/redo, and job error recovery.

Every AI proposal must show its transcript range, reason, affected content, and review state. No silent AI deletions or fabricated citations are allowed. Do not obscure original edits. The current product scope keeps ASR local or manual; any future cloud ASR requires a new decision and consent flow. Cloud TTS is a separate opt-in flow that shows uploaded text scope, provider/voice, cost estimate, cancellation, and offline status.
