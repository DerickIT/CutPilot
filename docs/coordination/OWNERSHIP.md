# Concurrent Claude + Codex ownership plan

| Workstream | Default owner | Writable paths | Read-only to other agent |
| --- | --- | --- | --- |
| UI / client experience | Claude Code | `frontend/**`, `docs/ux/**`, `docs/tasks/CLAUDE.md` | Go domain, shared schemas |
| Go domain/command/media | Codex | `internal/**`, `cmd/cutpilot-cli/**`, `docs/tasks/CODEX.md` | frontend, shared schemas |
| Render templates | Owner assigned per issue | `renderer/**`, `stylepacks/**` | no parallel agent edits to same component |
| Wails shell | Integration agent only | `cmd/cutpilot/**`, `build/**`, Wails generated code | all until integration PR |
| Shared contracts and CI | Maintainer integration PR | `docs/contracts/**`, `go.mod`, `pnpm-lock.yaml`, `.github/**`, `AGENTS.md` | both agents without approval |

## Integration approvals

The integration owner is the person or agent named in the active task or current handoff. Unless a task explicitly delegates otherwise, the integration owner is the repository coordinator. The integration owner is the final approver for project schemas and migrations, Wails transport and generated bindings, render-worker and TTS protocols, `go.mod`, lockfiles, CI, root configuration, and release tags.

Cross-layer changes require compatible Go, client, and worker tests before approval. The owner must reject changes that bypass an RFC, alter another task's paths, or rely on an unverified spike.

**Git plan**: `main` protected; `feat/codex-domain-s0`, `feat/claude-ui-s0` in separate `git worktree add` folders; merge contract PR first, then implementation PRs. No concurrent Git operations on same worktree. Do not auto-merge conflicted generated bindings.

Integration cadence: at each merged milestone, both agents run same smoke fixtures; shared state migration documented; include evidence in handoff.

Before editing, agents reserve paths in `docs/coordination/TASK-REGISTER.md`. A collision or interface ambiguity pauses the affected task and escalates to the integration owner; agents must not resolve it by silently editing shared files.
