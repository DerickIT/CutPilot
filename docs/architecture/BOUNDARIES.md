# Modules and dependencies

`cmd/cutpilot` / `frontend` -> Wails transport -> `internal/app` -> `internal/pipeline|agent|jobs|export` -> `internal/domain`.
Infrastructure (`internal/store`, `internal/media`, `internal/asr`, `internal/render`, `internal/llm`) implements application ports. Domain imports standard library only.

Cloud TTS is an optional infrastructure adapter behind a cancellable job port. It receives explicit, bounded text and provider parameters, never source-media paths or credentials. Its result becomes a local audio asset through the same Go Turn boundary as every other edit. A TTS failure or cancellation cannot mutate canonical project state.

**Core ownership**
- Go: state, validation, jobs, process execution, permissions, cache policy, model requests, secret references.
- React: preview controls, transcript editing UI, scene cards, timeline visualization. UI dispatches typed commands.
- Node: trusted component runtime; deterministic frames; no arbitrary network or file access.

**Use-case sequence**
1. Import media -> fingerprint -> ffprobe -> proxy/waveform -> ASR -> immutable word IDs.
2. Rule cleanup proposals -> text-range review -> edit operations -> source/timeline mapping.
3. LLM assigns sections and template props or deterministic fallback; no unverified citations.
4. Prepare visual segment -> cache -> preview overlay -> export via FFmpeg filtergraph.
5. Optional cloud TTS -> consent and bounded upload -> local audio asset -> typed placement Turn.
6. Every command staged and validated, then committed atomically as Turn.

**Five UI lanes**: main video, explanation overlays, captions, SFX, BGM. Internally a lane can have sublayer/z index while UI remains simple.
