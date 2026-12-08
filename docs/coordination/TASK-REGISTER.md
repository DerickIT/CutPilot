# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SNAPSHOT-DOMAIN | Codex/domain owner | `feat/domain-snapshot` / isolated snapshot worktree | `515adbe` → `640107d` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05`, `ARCH-04` | remote branch pushed; review before merge; schema v1 starter subset only | `READY_FOR_REVIEW` |
| APP-TRANSPORT-S0 | pending integration assignment | legacy root dirty worktree; must move to a new task worktree | `ff09fd0` | `internal/app/**` | `ARCH-05`, `CLIENT-05` | transport-neutral envelope only; no Wails binding; needs frontend compatibility fixture | `[!]` |
| JOB-REGISTRY-S0 | pending integration assignment | legacy root dirty worktree; must move to a new task worktree | `ff09fd0` | `internal/jobs/**` | `ARCH-06` | in-memory only; persistence and process cancellation are separate follow-up tasks | `[!]` |
| MEDIA-FFPROBE-S0 | Codex/media owner | `feat/media-ffprobe-s0` / isolated media worktree | `515adbe` → `8c35b69` | `internal/media/probe.go`, `internal/media/probe_test.go` | `MEDIA-01` | remote branch pushed; fake-runner boundary verified; real ffprobe/Windows spike remains open | `READY_FOR_REVIEW` |

Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
