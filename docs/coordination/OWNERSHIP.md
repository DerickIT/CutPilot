# Concurrent Claude + Codex ownership plan

| Workstream | Default owner | Writable paths | Read-only to other agent |
| --- | --- | --- | --- |
| UI / client experience | Claude Code | `frontend/**`, `docs/ux/**`, `docs/tasks/CLAUDE.md` | Go domain, shared schemas |
| Go domain/command/media | Codex | `internal/**`, `cmd/cutpilot-cli/**`, `docs/tasks/CODEX.md` | frontend, shared schemas |
| Render templates | Owner assigned per issue | `renderer/**`, `stylepacks/**` | no parallel agent edits to same component |
| Wails shell | Integration agent only | `cmd/cutpilot/**`, `build/**`, Wails generated code | all until integration PR |
| Shared contracts and CI | Maintainer integration PR | `docs/contracts/**`, `go.mod`, `pnpm-lock.yaml`, `.github/**`, `AGENTS.md` | both agents without approval |

**Git plan**: `main` protected; `feat/codex-domain-s0`, `feat/claude-ui-s0` in separate `git worktree add` folders; merge contract PR first, then implementation PRs. No concurrent Git operations on same worktree. Do not auto-merge conflicted generated bindings.

Integration cadence: at each merged milestone, both agents run same smoke fixtures; shared state migration documented; include evidence in handoff.
