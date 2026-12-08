# Current integration handoff

- Task ID / user scenario: Backend S0 integration from latest `origin/main`: strict starter snapshot parser, frontend transport-neutral Go ports, revision-bound operational jobs, and SQLite persistence design
- Owner / integration owner: Codex / repository integration owner
- Branch / worktree / baseline commit / resulting commit: `feat/backend-integration-s0` / clean worktree / `4cf05de` / pending integration commit after final docs and checks
- Owned paths / excluded paths: `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go`, `internal/app/**`, `internal/jobs/**`, `docs/coordination/RFC-sqlite-persistence.md`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/TASK-REGISTER.md`, `docs/coordination/CURRENT-HANDOFF.md`; excluded frontend, schemas, go.mod, Wails, media, and root configuration
- Checklist IDs changed: `DOM-05` `[x]`; `ARCH-04`, `ARCH-05`, `ARCH-06` `[~]`; media remains merged with real fixture gaps
- Assumptions / dependencies / risks: snapshot support is limited to starter schema v1; app ports require official Wails integration; jobs are in-memory until SQLite store exists; SQLite RFC remains `UNKNOWN`
- Contract version, RFC, and changed schemas: no shared schema changed; `RFC-SQLITE-001` drafted with decision `UNKNOWN`; frontend envelope remains `{ok,data?,warnings?,error:{code,path?,message,hint?}}`
- Files modified: snapshot parser/tests, app transport/tests, jobs registry/tests, SQLite RFC, checklist, task register, current handoff
- Behavior implemented vs mocked: strict JSON shape validation and deterministic marshal; transport-neutral typed Go ports; concurrent revision-bound job registry; design-only SQLite proposal; no Wails binding
- Fixtures and acceptance tests: snapshot null/case/trailing/unknown/mismatched asset key; app envelope/capabilities; jobs idempotency/progress/cancel/retry/artifact revision/late worker; SQLite fixtures are specified but not implemented
- Tests run with exact output: `go test ./internal/domain ./internal/app ./internal/jobs` -> 66 passed; `go test -race ./internal/domain ./internal/app ./internal/jobs` -> 66 passed; `go vet ./internal/domain ./internal/app ./internal/jobs` passed; `go test ./...` -> 71 passed; `go vet ./...` passed; `git diff --check` passed
- Skipped checks and reason: SQLite tests skipped because implementation and driver approval are pending; official Wails, real Windows ffprobe, VFR/rotation/HDR fixtures remain pending
- Windows/spike evidence: snapshot and job tests are platform-independent; Wails and real Windows media evidence remains open
- Security/license implications: no new dependency; SQLite RFC requires driver license review, prepared statements, redacted diagnostics, and per-user data directory
- Known unresolved issues and rollback: RFC decision remains `UNKNOWN`; rollback integration commits `03f598e` and `80fdc03` from this branch, preserving `origin/main`; no main branch publish performed
- Exact next task for the next agent: review and accept/reject `RFC-SQLITE-001`, reserve `internal/store/**` and `go.mod`, then implement migration and crash-atomic Turn recovery tests

## Frontend integration note

The Go app package exposes the nine capability names required by Claude's fixture UI and the typed `DispatchTurnPort`; official Wails generated bindings are still required before frontend runtime integration.
