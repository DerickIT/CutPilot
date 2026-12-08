# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BACKEND-S0 | Codex/backend owner | current backend worktree | `ff09fd0` | `internal/app/**`, `internal/jobs/**`, `internal/media/**`, `internal/store/**` | `ARCH-05`, `ARCH-06`, `MEDIA-01` | snapshot files are pre-existing dirty paths; no shared schema changes | `[~]` |
| SNAPSHOT-DOMAIN | Codex/domain owner | current domain worktree | `ff09fd0` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05`, `ARCH-04` | review stable serialization against the future schema v2 RFC | `[~]` |

Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
