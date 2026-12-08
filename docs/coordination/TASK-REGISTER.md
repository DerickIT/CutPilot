# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PRODUCT-DIRECTOR-CLARIFICATION | Integration owner | `docs/agent-development-regulations` / current worktree | `97e3c3e` | `docs/architecture/DECISIONS.md`, `docs/decisions/0008-content-directed-educational-editing.md`, `docs/ROADMAP.md`, `docs/ux/UX-REQUIREMENTS.md`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/TASK-REGISTER.md` | `PRODUCT-01`, `PRODUCT-02`, `PRODUCT-03` | product clarification only; no runtime implementation; knowledge/citation contract still needs a later RFC | `READY_FOR_REVIEW` |
| SNAPSHOT-DOMAIN | Codex/domain owner | `feat/domain-snapshot` / isolated snapshot worktree | `515adbe` → `640107d` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05`, `ARCH-04` | remote branch pushed; review before merge; schema v1 starter subset only | `READY_FOR_REVIEW` |
| APP-TRANSPORT-S0 | Codex | legacy root files; no active task worktree | `ff09fd0` | `internal/app/**` | `ARCH-05`, `CLIENT-05` | transport-neutral draft must be recovered onto latest `origin/main`; no Wails binding; do not use legacy files as baseline | `BLOCKED` |
| JOB-REGISTRY-S0 | Codex | legacy root files; no active task worktree | `ff09fd0` | `internal/jobs/**` | `ARCH-06` | in-memory draft must be recovered onto latest `origin/main`; persistence remains separate; do not use legacy files as baseline | `BLOCKED` |
| MEDIA-FFPROBE-S0 | Codex | merged branch `feat/media-ffprobe-s0`; legacy duplicate files remain locally | `515adbe` → `4cf05de` | `internal/media/**` | `MEDIA-01`, `MEDIA-02`, `MEDIA-03` | fake-runner boundary is merged; real Windows/VFR/rotation/HDR evidence remains open; local duplicates are not active work | `MERGED` |

Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
