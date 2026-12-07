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

- Go owns project state, SQLite persistence (later), media job orchestration, and security boundary.
- TypeScript/React owns UI only; Node render worker executes **trusted/explicitly authorized** templates offline in constrained environment.
- Agent proposes typed Ops; validated session atomically commits a Turn. No arbitrary shell, paths, network or executable Skill access.
- User-facing edit model: transcript + scenes + simple timeline; canonical state is a serialized ordered edit model.
- Template sources: own Remotion components, MotionGit `.motion` adapter (after compatibility spikes), optional HyperFrames (later).
- LLM cost and render time are accounted per task. Source audio/video stays local except opt-in ASR; cloud LLM receives minimum necessary excerpts.

## Status

- ✅ Go domain types, deterministic apply, validation tests, CLI doctor.
- ✅ schemas, manifests, policies, PR boundaries, CI baseline, task briefs.
- ⏳ Wails/React frontend, SQLite event log, ASR, renderer, FFmpeg pipeline, MotionGit adapter: not implemented.

Never mark a feature completed without acceptance test evidence.
