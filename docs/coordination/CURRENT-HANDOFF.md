# Current integration handoff

- Task ID / user scenario: Backend S0 foundation for frontend Claude integration: typed transport envelope, revision-bound jobs, isolated ffprobe metadata probe
- Owner / integration owner: Codex / integration owner for Wails and shared contracts
- Branch / worktree / baseline commit / resulting commit: `main` root worktree / baseline `ff09fd0` / dirty, no resulting commit yet
- Owned paths / excluded paths: modified `internal/app/**`, `internal/jobs/**`, `internal/media/**`; excluded `frontend/**`, `docs/contracts/**`, `go.mod`, `cmd/cutpilot/**`, Wails generated files, and `internal/store/**`
- Checklist IDs changed: `ARCH-06`, `MEDIA-01`, `MEDIA-02`, `MEDIA-03` marked `[~]`; `ARCH-05` remains `[ ]` because SQLite driver and migration RFC are not approved; `DOM-05` remains `[~]`
- Assumptions / dependencies / risks: frontend consumes the documented envelope and capability names; Wails adapter still requires an integration PR; media probe needs permitted real-media VFR/rotation/HDR fixtures; job registry is in-memory operational state and requires persistence integration
- Contract version, RFC, and changed schemas: no shared schema changes; no RFC submitted; frontend boundary remains `Response<T> {ok,data?,warnings?,error:{code,path?,message,hint?}}`
- Files modified: `internal/app/transport.go`, `internal/app/transport_test.go`, `internal/jobs/registry.go`, `internal/jobs/registry_test.go`, `internal/media/probe.go`, `internal/media/probe_test.go`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/HANDOFF.md`
- Behavior implemented vs mocked: transport-neutral typed ports only; real `os/exec.CommandContext` ffprobe invocation with argument vector and bounded/redacted stderr; real in-memory concurrent job state transitions; tests use injected deterministic process runner for boundary tests
- Fixtures and acceptance tests: Unicode Windows path argument, negative/discontinuous timestamp metadata, rational time base, malformed/trailing JSON, bounded/redacted stderr, cancellation, missing source; job duplicate identity, stale artifact rejection, cancellation, retry, non-retryable failure, race access; app JSON envelope and capability list
- Tests run with exact output: `gofmt -w internal/app internal/jobs internal/media`; `go test -race ./internal/app ./internal/jobs ./internal/media` -> 16 passed in 3 packages; `go vet ./internal/app ./internal/jobs ./internal/media` passed; after final edits `go test -race ./internal/app ./internal/jobs ./internal/media` -> 16 passed in 3 packages; `go test ./...` -> 59 passed in 5 packages; `go vet ./...` passed
- Skipped checks and reason: SQLite migration/recovery tests skipped because no approved driver/dependency or RFC; Wails/Windows real ffprobe smoke skipped because official shell and permitted media fixtures are not present
- Windows/spike evidence: Unicode Windows-style path is passed as one structured argument in unit tests; real Windows executable smoke remains pending
- Security/license implications: no shell invocation; process output limits are bounded; stderr paths and token-like values are redacted; no credentials or network; ffprobe licensing/distribution still requires review
- Known unresolved issues and rollback: do not claim persistence complete; keep `internal/store/**` empty until SQLite ownership and migration design are approved; rollback by removing dirty backend slice files while preserving pre-existing domain snapshot files
- Exact next task for the next agent: assign and commit separate backend slice worktrees, review `internal/app/**` against the official Wails transport, submit SQLite RFC/driver decision, then integrate frontend Claude fixture contract without editing shared schemas concurrently

## Frontend Claude interface note

Claude's fixture UI uses `frontend/src/transport-contract.md`. Required read identifiers are `project_summary`, `get_transcript_range`, `find_words`, `get_scene_plan`, `get_timeline`, `search_templates`, `get_template_schema`, `get_cleanup_proposals`, and `inspect_preview_frame`. Mutations remain typed Ops committed through atomic Turns. The current Go `internal/app` package defines these identifiers and context-aware ports without Wails bindings.
