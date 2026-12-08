# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SNAPSHOT-DOMAIN | Codex | `feat/backend-integration-s0` / clean integration worktree | `4cf05de` → `03f598e` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05`, `ARCH-04` | strict parser accepted for starter schema v1; full schema remains separate RFC | `MERGED` |
| APP-TRANSPORT-S0 | Codex | `feat/backend-integration-s0` / clean integration worktree | `4cf05de` → `80fdc03` | `internal/app/**` | `ARCH-05`, `CLIENT-05` | transport-neutral envelope; no Wails binding; SQLite and Wails integration remain | `MERGED` |
| JOB-REGISTRY-S0 | Codex | `feat/backend-integration-s0` / clean integration worktree | `4cf05de` → `80fdc03` | `internal/jobs/**` | `ARCH-06` | in-memory operational registry; persistent job recovery remains | `MERGED` |
| MEDIA-FFPROBE-S0 | Codex | `origin/main` media merge | `515adbe` → `4cf05de` | `internal/media/**` | `MEDIA-01` | fake-runner boundary merged; real Windows/VFR/rotation/HDR evidence remains | `MERGED` |

Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
