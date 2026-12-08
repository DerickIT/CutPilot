# Current integration handoff

- Task ID / user scenario: `BACKEND-RECOVERY-S1` â€” recover the backend runtime contracts needed for strict project snapshot import and revision-safe operational jobs on top of `fda287a`.
- Owner / integration owner: Codex / repository integration owner
- Branch / worktree / baseline commit / resulting commit: `integration/backend-s1` / `D:\Code\OPC\CutPilot-main-integration` / `fda287a` / `26aa9f3`
- Owned paths / excluded paths: `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go`, `internal/jobs/registry.go`, `internal/jobs/registry_test.go`, coordination records and checklist; `internal/app/**` is baseline and requires audit only; frontend, shared schemas, `go.mod`, lockfiles, Wails, and SQLite implementation are excluded.
- Acceptance: strict snapshot roundtrip and rejection tests pass; jobs registry cancellation/retry/late-worker tests pass; app transport baseline remains compatible; SQLite RFC is retained as design only; `go test ./...`, `go test -race ./...`, `go vet ./...`, and `git diff --check` pass.
- Risks / rollback: persistence and recovery remain in-memory; real Wails and Windows media checks remain pending. SQLite design is retained at `docs/coordination/RFC-sqlite-persistence.md`; no driver is implemented. Roll back by resetting this task's commit(s) to `fda287a`; do not merge the conflicted full-stack branch wholesale.

- Task ID / user scenario: PRODUCT-DIRECTOR-CLARIFICATION â€” one teacher talking-head video drives AI-assisted educational editing, motion graphics, and knowledge/citation review
- Owner / integration owner: repository coordinator / integration owner
- Branch / worktree / baseline commit / resulting commit: `docs/agent-development-regulations` at `00a68cd`; root worktree has governance edits plus legacy untracked files; no resulting commit yet
- Last clean integration checkpoint: `integration/backend-s1` at `26aa9f3`; pending publication to `main` (`feat/media-ffprobe-s0` merged); this governance branch is not the production baseline
- Owned paths / excluded paths: governance files under `AGENTS.md`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/**`; legacy `internal/**` files are excluded until a new task reserves them
- Checklist IDs changed: `PRODUCT-01`, `PRODUCT-02`, `PRODUCT-03`; checkpoint remains `4cf05de`; product implementation rows remain unverified until runtime evidence is reachable from `main`
- Assumptions / dependencies / risks: snapshot branch `feat/domain-snapshot` remains pending review; local `internal/app/**`, `internal/jobs/**`, and duplicate snapshot/media files are legacy work and may not be used as a baseline; SQLite, Wails, and real Windows media evidence remain open
- Contract version, RFC, and changed schemas: no canonical product schema changed; ADR-0008 defines the product direction and requires a later RFC for knowledge/citation and scene-plan contracts
- Files modified: `docs/decisions/0008-content-directed-educational-editing.md`, `docs/architecture/DECISIONS.md`, `docs/ROADMAP.md`, `docs/ux/UX-REQUIREMENTS.md`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/TASK-REGISTER.md`, `docs/coordination/CURRENT-HANDOFF.md`
- Behavior implemented vs mocked: product direction and acceptance criteria only; no AI director, knowledge ledger, citation verifier, or motion runtime is implemented by this task
- Fixtures and acceptance tests: documentation consistency check; product tests are not rerun for governance-only edits
- Tests run with exact output: `go test ./...` 76 passed in 5 packages; `go test -race ./...` 76 passed in 5 packages; `go vet ./...` passed; `git diff --check` passed; no Go or frontend code changed by this task
- Skipped checks and reason: product test suites skipped because this commit changes governance only; legacy untracked code is not part of the tested baseline
- Windows/spike evidence: none required for governance changes
- Security/license implications: protocol preserves path ownership, no-secret rules, RFC gates, and release protections; no dependency or credential changes
- Known unresolved issues and rollback: recover or discard legacy files only after absolute-path verification; rollback this governance commit to restore prior documentation, leaving product commits untouched
- Exact next task for the next agent: run the official Wails 3 Windows/WebView2 S0-01 spike from `26aa9f3`; keep SQLite implementation blocked pending RFC approval
