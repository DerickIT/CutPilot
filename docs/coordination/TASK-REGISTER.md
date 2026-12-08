# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PRODUCT-DIRECTOR-CLARIFICATION | Integration owner | `docs/agent-development-regulations` / current worktree | `97e3c3e` | `docs/architecture/DECISIONS.md`, `docs/decisions/0008-content-directed-educational-editing.md`, `docs/ROADMAP.md`, `docs/ux/UX-REQUIREMENTS.md`, `docs/PROJECT-CHECKLIST.md`, `docs/coordination/TASK-REGISTER.md` | `PRODUCT-01`, `PRODUCT-02`, `PRODUCT-03` | product clarification only; no runtime implementation; knowledge/citation contract still needs a later RFC | `READY_FOR_REVIEW` |
| SNAPSHOT-DOMAIN | Codex/domain owner | `feat/domain-snapshot` / isolated snapshot worktree | `515adbe` â†’ `640107d` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05`, `ARCH-04` | remote branch pushed; review before merge; schema v1 starter subset only | `READY_FOR_REVIEW` |
| APP-TRANSPORT-S0 | Codex | merged in `integration/backend-s1` | `fda287a` ? `9849747` | `internal/app/**` | `ARCH-05`, `CLIENT-05` | transport-neutral baseline audited; Wails binding remains separate | `MERGED` |
| JOB-REGISTRY-S0 | Codex | merged in `integration/backend-s1` | `fda287a` ? `9849747` | `internal/jobs/**` | `ARCH-06` | in-memory registry merged; persistence/recovery remains separate | `MERGED` |
| MEDIA-FFPROBE-S0 | Codex | merged branch `feat/media-ffprobe-s0`; legacy duplicate files remain locally | `515adbe` â†’ `4cf05de` | `internal/media/**` | `MEDIA-01`, `MEDIA-02`, `MEDIA-03` | fake-runner boundary is merged; real Windows/VFR/rotation/HDR evidence remains open; local duplicates are not active work | `MERGED` |
| BACKEND-RECOVERY-S1 | Codex / integration owner | merged in `integration/backend-s1` | `fda287a` ? `9849747` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go`, `internal/jobs/registry.go`, `internal/jobs/registry_test.go`, coordination records | `DOM-05`, `ARCH-06`; `ARCH-05` remains open | 76 tests pass; race and vet pass; SQLite remains design-only; no frontend/schema/go.mod changes | `MERGED` |

| UI-COMPONENTS-S1 | Claude Code | pending clean worktree from origin/main@1bb1b40 | 1bb1b40 | frontend/**, docs/ux/**, docs/tasks/CLAUDE-UI-COMPONENTS.md | CLIENT-02, CLIENT-03, CLIENT-04 | Radix primitives + lucide-react + project CSS tokens; preserve fixture fallback; baseline Vitest failures remain separate | READY |
| WAILS-S0-01 | Integration owner | `feat/wails-integration-s0-final` | `origin/main@1bb1b40` → `dbf0cce` | `main.go`, `build/**`, `Taskfile.yml`, `frontend/bindings/**`, `frontend/vite.config.ts`, `frontend/src/transport.ts`, `internal/app/wails.go`, `go.mod`, `go.sum` | CLIENT-01, CLIENT-05 | official Wails spike PASS; Wails build PASS; root facade is fixture-backed; `wails3 dev` CutPilot smoke pending | `READY_FOR_REVIEW` |

Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
