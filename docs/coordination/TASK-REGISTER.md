# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SNAPSHOT-DOMAIN | Codex/domain owner | `feat/domain-snapshot` / isolated snapshot worktree | `515adbe` → `640107d` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05`, `ARCH-04` | remote branch pushed; review before merge; schema v1 starter subset only | `READY_FOR_REVIEW` |
| APP-TRANSPORT-S0 | Codex | main root worktree; dirty | `ff09fd0` | `internal/app/**` | `ARCH-05`, `CLIENT-05` | transport-neutral envelope only; no Wails binding; frontend compatibility documented in `CURRENT-HANDOFF.md` | `[~]` |
| JOB-REGISTRY-S0 | Codex | main root worktree; dirty | `ff09fd0` | `internal/jobs/**` | `ARCH-06` | in-memory operational registry; package/race/vet checks pass; commit and integration review pending | `[~]` |
| MEDIA-FFPROBE-S0 | Codex | main root worktree; dirty | `ff09fd0` | `internal/media/**` | `MEDIA-01`, `MEDIA-02`, `MEDIA-03` | injected runner tests pass; real Windows/fixture spike pending; commit and integration review pending | `[~]` |

Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
