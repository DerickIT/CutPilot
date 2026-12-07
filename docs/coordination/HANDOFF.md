# Sprint 0 UI integration handoff

- Task ID / owner / branch / commit: S0 UI workflow / Claude Code / `worktree-feat-claude-ui-s0` / initial `df000fb`, follow-ups `0e363c2`, `f8af574`.
- Contract version and changed schemas: Consumes project schema v1 fixture shape and template manifest concepts. No shared schema or Go code changed. Future transport boundary is documented in `frontend/src/transport-contract.md` and remains unimplemented.
- Files modified: `frontend/**`; this handoff file. The UI package includes Vite/React/TypeScript configuration, fixture adapter, editor model, tests, application components, styles, and local fixture status.
- Behavior implemented vs mocked:
  - Implemented as local fixture projection: import wizard fields, local/offline status, long Chinese transcript with stable word IDs constrained to the 10 second fixture duration, transcript-to-preview seek/highlight, scenes and chapters, preview quality selector, five visible lanes, timeline seek, clip pointer drag and resize handles with keyboard focus, typed bigint microsecond reducer edits with undo/redo history, template filter/select/add interaction, media slots, cleanup before/after review, explicit accept/restore, export progress/cancel, and fixture import error/retry state.
  - Mocked: media playback, real file selection, Wails lifecycle and bindings, Go Ops/Turn commit, ASR, renderer/FFmpeg, artifact writing, cloud consent submission, and persistent undo log. UI displays `FIXTURE / MOCK` and `Wails transport 尚未连接`.
- Tests run with exact output:
  - `go test ./...` — passed, 3 tests in 2 packages.
  - `git diff --check` — passed.
  - `node` JSON configuration parse for `frontend/package.json`, `frontend/tsconfig.json` — passed.
  - `pnpm --dir frontend exec tsc --noEmit` — skipped by environment: `tsc` not found because dependencies are not installed.
  - `pnpm --dir frontend test -- --run` — skipped by environment: `vitest` not found; pnpm reported `node_modules` missing.
  - `pnpm --dir frontend build` — skipped by environment: `tsc` not found; no frontend build was produced.
  - Dependency installation was attempted with `pnpm install --dir frontend --lockfile=false` and was denied by the environment permission classifier; no lockfile was generated and no global configuration was changed.
- Windows smoke evidence: Node `v24.22.1`, pnpm `10.0.0`, Go `go1.27.4 windows/amd64` observed. Browser screenshot and live Vite smoke were not run because frontend dependencies were unavailable.
- Memory/export/token benchmarks (if measured): not measured.
- Security/license implications: no credentials, network calls, source uploads, executable template code, renderer commands, or arbitrary shell text added. Removed external font import to keep the fixture UI offline. Template cards are visibly local/offline fixture examples; no license claim is made.
- Known unresolved issues and rollback: install dependencies and generate the integration-owned root lockfile in the integration PR; run typecheck/Vitest/build and screenshot review at 1366x768 and 1920x1080; replace frontend-only local reducer projection with official Wails transport after generated shell validation; CI frontend job remains integration-owned. Rollback by reverting the UI commits and the handoff updates; shared schemas and Go state remain unchanged. This follow-up also fixes the fixture import/type blockers, export cancellation race, keyboard shortcut propagation, transcript range validation, timeline reducer wiring, dialog focus behavior, and progress semantics.
