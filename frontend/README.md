# CutPilot fixture editor

This package is the Sprint 0 React + TypeScript fixture-first editor. It demonstrates the transcript, scenes, preview, five-lane lightweight timeline, template browser, import/export progress, cleanup review, undo/redo, offline state, and recovery interactions.

Run from a checkout with dependencies available:

```bash
pnpm install
pnpm --filter @cutpilot/editor-ui test
pnpm --filter @cutpilot/editor-ui build
```

The UI intentionally has no Wails binding, HTTP client, renderer worker, FFmpeg invocation, or network font dependency. It imports the canonical starter fixture shape from `fixtures/projects/minimal.json` and enriches it in a frontend-only adapter for long transcript and interaction states. Every edit is a local mock projection until the official Wails generated shell and Go transport are integrated.

See `src/transport-contract.md` for the read/mutation boundary and `src/transport.ts` for the validated, fixture-backed adapter seam. The frontend must not modify shared schemas or Go-owned project state.

## Integration status

The adapter is ready to accept an injected runtime invoker, and `src/project.ts` maps its validated responses into the App projection. The default `App` remains fixture-backed; an explicitly injected transport loads the project projection and displays `TRANSPORT / PROJECTION` after success. Do not add guessed Wails method names to the UI. Knowledge, citation, and visual proposal panels currently use fixture data until their formal transport contracts exist.

Before wiring a real invoker, the integration layer must publish the generated binding signatures and concrete methods for the nine read capabilities plus `DispatchTurn`. It must also provide a project snapshot refresh API with `project_id` and `revision`, revision-bound job methods for progress/cancel/retry/artifact lookup, and fixed wire formats for microseconds and preview image MIME/encoding. See `src/transport-contract.md` for the frontend boundary.

With dependencies installed, the current browser debug path is:

```bash
pnpm --dir frontend dev
```

This starts the standalone Vite UI in fixture mode. Desktop debugging remains blocked until the official Wails bootstrap and generated shell are integrated according to `docs/BOOTSTRAP-WAILS.md`.
