# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SNAPSHOT-DOMAIN | Codex/domain owner | `feat/domain-snapshot` / `.claude/worktrees/snapshot-domain` | `515adbe` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05` | commit `e06241e`; schema v1 starter subset only; awaits integration review; no shared schema change | `[~]` |
| APP-TRANSPORT-S0 | pending integration assignment | legacy root dirty worktree; must move to a new task worktree | `ff09fd0` | `internal/app/**` | `ARCH-05`, `CLIENT-05` | transport-neutral envelope only; no Wails binding; needs frontend compatibility fixture | `[!]` |
| JOB-REGISTRY-S0 | pending integration assignment | legacy root dirty worktree; must move to a new task worktree | `ff09fd0` | `internal/jobs/**` | `ARCH-06` | in-memory only; persistence and process cancellation are separate follow-up tasks | `[!]` |
| MEDIA-FFPROBE-S0 | pending integration assignment | legacy root dirty worktree; must move to a new task worktree | `ff09fd0` | `internal/media/**` | `MEDIA-01` | needs fake runner tests before Windows/real-media spike; no unverified adapter integration | `[!]` |

Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
