# CutPilot

CutPilot is a Windows desktop application for guided editing of short talking-head videos. It uses Go and Wails for project and workflow ownership, Svelte for the UI, a Node Worker for Pi SDK planning and Remotion title overlays, and FFmpeg for local video composition. The product has no timeline editor.

The editing flow is designed to keep the creator in control. CutPilot probes the selected video locally, obtains explicit permission before sending extracted audio to ASR or transcript context to an LLM, proposes an evidence-linked edit plan, and waits for the user to select and confirm the current revision before rendering. Original media is preserved.

## Project status

The repository contains a working Windows Wails host, project import and preview services, AI configuration and consent services, a SQLite-backed run and review workflow, a Pi Worker, a built-in chapter title renderer, and FFmpeg composition and verification code. These components are connected by a Windows-only offline integration test that uses a synthetic video, synthetic ASR response, and an in-process model fixture. That test exercises SQLite, Pi, JSONL, review and approval, Remotion, FFmpeg, and output verification.

The latest developer handoff records playback in a Windows build and a separate offline Wails test host that exercises import, consent, review, confirmation, export and playback. That host substitutes the file picker and cloud responses, not the production renderer. It does not record an installer or independent QA sign-off. Real Groq transcription and real LLM analysis have not been verified in the handoff. Treat the repository as an implementation in progress rather than a released or accepted Alpha.

| Area | Current implementation | Remaining validation or work |
|---|---|---|
| Projects and media | Local MP4 selection, ffprobe probing, source fingerprinting, SQLite project library, local range-based preview | Full import and playback verification with representative user media |
| AI configuration | Windows DPAPI credentials, OpenAI-compatible LLM profile, fixed Groq ASR profile, explicit scoped cloud consent | Real provider checks and transcription quality have not been accepted |
| Planning and review | Pi SDK Worker, five constrained tools, evidence-linked proposals, persisted approval, public tool and usage history | Real-model decisions, provider metering and live reconnect QA |
| Rendering and export | Orientation-aware chapter-title@1 overlays, captions, FFmpeg composition, verified export playback service | Broader visual QA, codecs and bundled-runtime tests |
| Run lifecycle | Windows job containment, cancellation, dead-host checks, manual approved local resume, per-scene checkpoints, event replay by sequence | Hard-kill matrix, orphan cleanup and recovery of ambiguous paid work |
| Windows delivery | Production-tagged Windows executable can be built | NSIS installer, complete bundled runtimes, license notices, clean-machine install and independent QA |

The UI can cancel a run, replay public events, request local recovery of an interrupted approved plan, and open a verified MP4 in the result view. It does not silently retry paid stages. Opening the export folder and cache cleanup remain disabled. Status in this table describes repository implementation and developer evidence. It does not mark the acceptance cases in [docs/09-ACCEPTANCE.md](docs/09-ACCEPTANCE.md) as passed.

## Product scope

The Alpha target is a 30–60 second H.264/AAC MP4 workflow with local probing, Chinese speech recognition, evidence-linked chapter title suggestions, basic subtitles, optional title overlays, explicit user approval, and local MP4 export. ASR and LLM requests require network access and user credentials. ASR receives extracted audio. The LLM receives user instructions, required transcript segments, and minimal project and template context. Neither service receives the original video or local file path through the intended workflow.

CutPilot does not provide destructive source editing, arbitrary model-generated code execution, third-party executable templates, a multi-track timeline, TTS, image generation, cloud rendering, accounts, or automatic updates. Product behavior and security rules are documented in the PRD, architecture, workflow, AI, media, and privacy documents under docs/.

## Architecture

- **Go** owns projects, SQLite, consent checks, workflow state, durable events, media jobs, and export verification.
- **Wails** exposes narrow Go services and serves the bundled frontend.
- **Svelte** presents project, settings, and review state from Go bindings. It does not call AI or ASR providers directly and does not persist credentials.
- **Node Worker** runs the Pi SDK and Remotion through a versioned JSONL protocol. It cannot access the project database.
- **FFmpeg and ffprobe** run as local subprocesses for probing, audio extraction, overlay composition, and validation.

For the detailed process boundaries and protocol, see [docs/03-ARCHITECTURE.md](docs/03-ARCHITECTURE.md), [docs/04-CONTRACTS.md](docs/04-CONTRACTS.md), and [docs/13-DECISIONS.md](docs/13-DECISIONS.md).

## Development

The checked-in environment inspection script records tool and OS information in evidence/environment.json. Run it before local verification:

```powershell
.\scripts\inspect-windows.ps1 -OutputPath .\evidence\environment.json
```

The repository targets Windows, Go 1.26 or newer, Wails 3, Node, Bun, and FFmpeg/ffprobe. Dependency versions are pinned in go.mod, go.sum, frontend/bun.lock, and worker/bun.lock. Portable NSIS and runtime candidates are documented in [Windows packaging](docs/08-WINDOWS-PACKAGING.md). They are not tracked, verified as a complete runtime, or approved for redistribution. A tool being present on a developer machine does not prove it is bundled in a release.

Run the main checks from the repository root:

```powershell
go test ./...
go vet ./...
node --test frontend/runEvents.test.ts

Push-Location frontend
npm run check
npm run typecheck
npm run build
Pop-Location

Push-Location worker
bun run build
$workerTests = Get-ChildItem test -Filter '*.test.mjs' | ForEach-Object { $_.FullName }
node --test $workerTests
Pop-Location
```

After both asset builds, run `go test -mod=readonly -tags integration -count=1 -run '^TestGuidedOffline' -v ./internal/app` on Windows for normal production and both recovery cases. The fixtures use `node`, `ffmpeg` and `ffprobe` on PATH, Microsoft Edge under Program Files (x86), and `NotoSansSC-VF.ttf` in Windows Fonts. They do not make real cloud requests or prove provider quality. See `internal/app/runs_integration_windows_test.go` for setup details.

Run the interactive offline flow on a Windows desktop with `powershell.exe -NoProfile -File ./scripts/test-desktop-windows.ps1 -OfflineFlow`. This builds a separate Go test executable with the `desktopflow` tag, creates synthetic media and uses in-memory provider responses. The script exercises the actual Svelte UI and Wails bindings without selecting a user file. Do not use this test executable as a release build.

To build the production Windows executable after building frontend and Worker assets:

```powershell
go build -tags production -ldflags "-H windowsgui" -o .\evidence\dev\CutPilot.exe .\cmd\cutpilot
```

To check playback in that EXE, pass `-Executable .\evidence\dev\CutPilot.exe -RuntimeDir <developer-media-directory> -SyntheticProject` to the same PowerShell script. Use a trusted directory containing the developer FFmpeg and ffprobe. This mode opens an isolated, already-completed project; it never automates the Windows file picker or consent in the application. It cannot be combined with `-OfflineFlow`. Both modes accept `-ScreenshotDir` pointing to a new directory.

The build produces a development executable. It does not create the NSIS installer or validate a clean Windows installation. Packaging requirements are in [docs/08-WINDOWS-PACKAGING.md](docs/08-WINDOWS-PACKAGING.md).

## Documentation

- [docs/01-PRD.md](docs/01-PRD.md) defines product scope and priorities.
- [docs/02-UX-PAGES.md](docs/02-UX-PAGES.md) defines page behavior and states.
- [docs/03-ARCHITECTURE.md](docs/03-ARCHITECTURE.md) and [docs/04-CONTRACTS.md](docs/04-CONTRACTS.md) define process boundaries and interfaces.
- [docs/05-WORKFLOW-RECOVERY.md](docs/05-WORKFLOW-RECOVERY.md) defines durable workflow and recovery behavior. Some specified recovery actions remain unfinished in the application.
- [docs/06-AI-AGENT.md](docs/06-AI-AGENT.md), [docs/07-MEDIA-PIPELINE.md](docs/07-MEDIA-PIPELINE.md), and [docs/15-SECURITY-PRIVACY.md](docs/15-SECURITY-PRIVACY.md) define AI, media, and privacy constraints.
- [docs/08-WINDOWS-PACKAGING.md](docs/08-WINDOWS-PACKAGING.md) and [docs/09-ACCEPTANCE.md](docs/09-ACCEPTANCE.md) define release and QA gates.
- [docs/17-UI-DESIGN-ALIGNMENT.md](docs/17-UI-DESIGN-ALIGNMENT.md) and [docs/18-GUIDED-EDITING.md](docs/18-GUIDED-EDITING.md) describe design alignment and guided editing decisions.
- [handoff/DEV-HANDOFF.md](handoff/DEV-HANDOFF.md) records developer evidence and known limitations. Developer evidence is not independent QA acceptance.
