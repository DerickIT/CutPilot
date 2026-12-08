# Current integration handoff

- Task ID / user scenario: Full-stack integration after `origin/main` frontend merge: strict starter snapshot parser, fixture UI compatibility, revision-bound jobs, and SQLite persistence design
- Owner / integration owner: Codex / repository integration owner
- Branch / worktree / baseline commit / resulting commit: `feat/fullstack-integration-s1-final` / clean before final checks / `fda287a` / pending final verification commit
- Owned paths / excluded paths: `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go`, `internal/app/**`, `internal/jobs/**`, `docs/coordination/RFC-sqlite-persistence.md`, coordination records; frontend files are preserved from `origin/main`; Wails, schemas, go.mod and media remain excluded
- Checklist IDs changed: `DOM-05` `[x]`; `ARCH-04`, `ARCH-05`, `ARCH-06` `[~]`; `CLIENT-02`, `CLIENT-03` remain fixture UI states
- Assumptions / dependencies / risks: fixture UI still has no Wails binding; jobs remain in-memory; SQLite RFC remains `UNKNOWN`; official Wails shell and persistence implementation remain separate tasks
- Contract version, RFC, and changed schemas: no shared schema changed; `RFC-SQLITE-001` drafted with decision `UNKNOWN`; frontend envelope remains `{ok,data?,warnings?,error:{code,path?,message,hint?}}`
- Behavior implemented vs mocked: strict snapshot parsing, typed app ports, concurrent job registry with late-worker attempt protection, fixture UI from `origin/main`; no Wails runtime adapter or SQLite code
- Fixtures and acceptance tests: snapshot null/case/trailing/unknown/mismatched asset key; app envelope/capabilities; jobs idempotency/progress/cancel/retry/artifact revision/late worker; frontend fixture tests remain from `origin/main`
- Tests run with exact output: Go focused tests 66 passed in 3 packages; Go race tests 66 passed in 3 packages; full Go tests 71 passed in 5 packages; `go vet ./...` passed; `git diff --check` passed
- Skipped checks and reason: frontend `pnpm test` and `pnpm build` could not run because `frontend/node_modules` is absent; dependencies were not installed automatically; SQLite tests skipped because implementation and driver approval are pending; official Wails and real Windows media fixture checks remain pending
- Windows/spike evidence: frontend and Go unit checks are platform-independent; Wails and real Windows media evidence remains open
- Security/license implications: no new dependency; SQLite RFC requires driver license review, prepared statements, redacted diagnostics, and per-user data directory
- Known unresolved issues and rollback: rollback to `origin/main` `fda287a`; do not publish until frontend dependencies are restored and checks pass
- Exact next task for the next agent: run official Wails S0-01 spike in a separate empty directory, then reserve Wails paths; separately obtain RFC-SQLITE-001 approval before changing `go.mod` or implementing `internal/store/**`

## Frontend integration note

The Go app package exposes the nine capability names required by Claude's fixture UI and the typed `DispatchTurnPort`; Claude's current UI remains fixture-only until official Wails generated bindings are integrated.
