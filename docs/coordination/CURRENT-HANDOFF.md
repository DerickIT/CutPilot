# Current integration handoff

- Baseline commit: `ff09fd0`
- Current branch: `docs/agent-development-regulations` (governance branch; not a production integration baseline)
- Worktree state: dirty legacy root paths; `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go`, `internal/app/**`, `internal/jobs/**`, and `internal/media/**` require new task worktrees and explicit owners
- Governance commit: `9f0191b` (development regulations; pushed to `origin/docs/agent-development-regulations`, pending reviewed integration)
- Active task register: `docs/coordination/TASK-REGISTER.md`
- Risk register: `docs/coordination/RISKS.md`
- Next coordination action: review PR branches `feat/domain-snapshot` and `feat/media-ffprobe-s0`; keep APP-TRANSPORT-S0 and JOB-REGISTRY-S0 blocked until separately assigned worktrees exist
- Shared contract changes: none approved in this handoff
- Do not mark backend or snapshot work verified until it is committed, tested, and reflected in the checklist
