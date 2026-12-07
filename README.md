# CutPilot | AI Talking-Head Video Studio

Local-first desktop video editing for spoken educational content. Product decisions: **B / C / B** (lightweight timeline; built-in templates + replaceable user assets + future custom templates; end-to-end educational talking-head videos).

## What is delivered

This is a **contract-first, runnable Go domain starter**, not a completed Wails editor, media engine, MotionGit renderer, nor a bundled FFmpeg runtime. `go test ./...` runs against stdlib-only domain and demo CLI. `go run ./cmd/cutpilot-cli doctor` checks the bootstrap. Frontend/Wails and rendering integration intentionally require official generator and validated spikes.

Read in order: `docs/architecture/DECISIONS.md`, `AGENTS.md`, `docs/ROADMAP.md`, `docs/contracts/project.schema.json`, `docs/contracts/template.schema.json`, `docs/verification/SPIKES.md`.

## Windows 11

```powershell
Expand-Archive .\CutPilot-Starter-v0.2.zip -DestinationPath D:\Code\ -Force
cd D:\Code\CutPilot-Starter-v0.2
go test ./...
go run ./cmd/cutpilot-cli doctor
```

See `scripts/bootstrap-windows.ps1` for non-destructive environment verification; `docs/BOOTSTRAP-WAILS.md` for safely generating the Wails shell in a **temporary directory** and integrating it without overwriting the domain contract. Wails3 CLI and Go requirements must be taken from its current official documentation. No API keys or binaries are distributed in this starter.

## Principles

- Go owns project state, the revisioned persistence/recovery boundary, media job orchestration, and security boundary. The first usable editing slice requires a minimal transactional store; richer storage and compaction can follow.
- TypeScript/React owns UI only; Node render worker executes **trusted/explicitly authorized** templates offline in constrained environment.
- Agent proposes typed Ops; validated session atomically commits a Turn. No arbitrary shell, paths, network or executable Skill access.
- User-facing edit model: transcript + scenes + simple timeline; canonical state is a serialized ordered edit model.
- Template sources: own Remotion components, MotionGit `.motion` adapter (after compatibility spikes), optional HyperFrames (later).
- LLM, TTS, and render costs are accounted per task. Source audio/video stays local; any cloud operation is opt-in and bounded. Cloud TTS is separate from ASR and is not required for offline editing or local export.

## Status

- ✅ Go domain types, deterministic apply, validation tests, CLI doctor.
- ✅ schemas, manifests, policies, PR boundaries, CI baseline, task briefs.
- ⏳ Wails/React frontend, transactional project store, ASR, cloud TTS adapter, renderer, FFmpeg pipeline, MotionGit adapter: not implemented. The accepted contracts and M1 recovery behavior are documented in `docs/decisions/0004-0007` and `docs/contracts/tts.protocol.md`.

Never mark a feature completed without acceptance test evidence.
