# Current integration handoff

- Task ID / user scenario: GOVERNANCE-RECONCILE — ensure the next agent can resume from the real integration checkpoint and follow one assignment and review protocol
- Owner / integration owner: repository coordinator / integration owner
- Branch / worktree / baseline commit / resulting commit: `docs/agent-development-regulations` at `00a68cd`; root worktree has governance edits plus legacy untracked files; no resulting commit yet
- Last clean integration checkpoint: `origin/main` at `4cf05de` (`feat/media-ffprobe-s0` merged); this governance branch is not the production baseline
- Owned paths / excluded paths: governance files under `AGENTS.md`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/**`; legacy `internal/**` files are excluded until a new task reserves them
- Checklist IDs changed: `GOV-03`, `GOV-07`; checkpoint reconciled to `4cf05de`; product implementation rows remain unchanged unless evidence is reachable from `main`
- Assumptions / dependencies / risks: snapshot branch `feat/domain-snapshot` remains pending review; local `internal/app/**`, `internal/jobs/**`, and duplicate snapshot/media files are legacy work and may not be used as a baseline; SQLite, Wails, and real Windows media evidence remain open
- Contract version, RFC, and changed schemas: no product contract or schema changed; `docs/coordination/AGENT-OPERATING-PROTOCOL.md` defines assignment authority and integration states
- Files modified: `AGENTS.md`, `docs/coordination/AGENT-OPERATING-PROTOCOL.md`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/CURRENT-HANDOFF.md`, `docs/coordination/TASK-REGISTER.md`
- Behavior implemented vs mocked: governance and handoff rules only; no product runtime behavior claimed
- Fixtures and acceptance tests: documentation consistency check; product tests are not rerun for governance-only edits
- Tests run with exact output: pending final `git diff --check`; no Go or frontend code changed by this task
- Skipped checks and reason: product test suites skipped because this commit changes governance only; legacy untracked code is not part of the tested baseline
- Windows/spike evidence: none required for governance changes
- Security/license implications: protocol preserves path ownership, no-secret rules, RFC gates, and release protections; no dependency or credential changes
- Known unresolved issues and rollback: recover or discard legacy files only after absolute-path verification; rollback this governance commit to restore prior documentation, leaving product commits untouched
- Exact next task for the next agent: create a clean worktree from `origin/main`, review/merge `feat/domain-snapshot` through the integration gate, then assign one recovered backend task and one UI task with separate path reservations
