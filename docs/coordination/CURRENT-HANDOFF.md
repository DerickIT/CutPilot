# Current integration handoff

- Task ID / user scenario: `WAILS-S0-01` — connect the React fixture transport seam to an official Wails 3 desktop shell with lossless wire values and generated bindings
- Owner / integration owner: Codex / repository integration owner
- Branch / worktree / baseline commit / resulting commit: `feat/wails-integration-s0-final` / `D:\Code\OPC\CutPilot-wails-final` / `origin/main@1bb1b40` plus current mainline docs / `dbf0cce` and `8c32d27`
- Owned paths / excluded paths: root Wails shell/build, `frontend/bindings/**`, `frontend/vite.config.ts`, `frontend/src/transport.ts`, `internal/app/wails.go`, `go.mod`, `go.sum`; domain, media, jobs, CLI, schemas, SQLite and frontend feature components excluded
- Acceptance: official Wails spike PASS; Wails build PASS; generated 10 service methods; Go tests/race/vet PASS; React TypeScript build PASS; Vitest baseline has 5 existing UI/model failures; CutPilot `wails3 dev` smoke remains pending
- Wire behavior: all signed time values and revisions use decimal strings; Go errors map to `{ok:false,error}`; generated bindings call fixture-backed facade; frontend retains fixture fallback
- Versions and evidence: Wails `v3.0.0`, Go `1.27.4`, Node `24.22.1`, Bun `1.4.4`, pnpm `10.0.0`, WebView2 `158.0.4370.61`; official spike evidence `docs/verification/results/S0-01.md`
- Tests run with exact output: `go test ./...` 76 passed in 9 packages; `go test -race ./...` 76 passed in 9 packages; `go vet ./...` passed; `npm --prefix frontend run build` passed; `wails3 build` passed; `git diff --check` passed
- Skipped checks and reason: `wails3 dev` was not run on the CutPilot shell; official standalone spike dev passed bounded startup. Vitest has 5 baseline failures in model/App/CleanupReview; SQLite tests remain skipped because RFC approval and driver selection are pending
- Risks / rollback: facade is deterministic fixture-backed until canonical project service and SQLite exist; rollback to `origin/main` `1bb1b40`; do not treat fixture responses as persistent project state
- Exact next task: review/merge `dbf0cce`, run bounded CutPilot `wails3 dev` smoke, repair the 5 frontend baseline tests, then approve `RFC-SQLITE-001` before changing `go.mod` for persistence

## Frontend integration note

Generated bindings are consumed through the existing typed `TransportInvoker`; the React adapter preserves fixture mode when no generated invoker is supplied. `DispatchTurn` is validated by the Go facade and remains separate from the nine read capability names.
