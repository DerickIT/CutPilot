# CutPilot fixture editor

This package is the Sprint 0 React + TypeScript fixture-first editor. It demonstrates the transcript, scenes, preview, five-lane lightweight timeline, template browser, import/export progress, cleanup review, undo/redo, offline state, and recovery interactions.

Run from a checkout with dependencies available:

```bash
pnpm install
pnpm --filter @cutpilot/editor-ui test
pnpm --filter @cutpilot/editor-ui build
```

The UI intentionally has no Wails binding, HTTP client, renderer worker, FFmpeg invocation, or network font dependency. It imports the canonical starter fixture shape from `fixtures/projects/minimal.json` and enriches it in a frontend-only adapter for long transcript and interaction states. Every edit is a local mock projection until the official Wails generated shell and Go transport are integrated.

See `src/transport-contract.md` for the future read/mutation boundary. The frontend must not modify shared schemas or Go-owned project state.
