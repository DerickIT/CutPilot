# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BRANCH-CONSOLIDATION-01 | Integration owner | `integration/consolidated` / `D:/Code/OPC/CutPilot-consolidation` | `6670e790d3f4004075e1fbcfa954ca98a4a2568e` | `docs/PROJECT-CHECKLIST.md`, `docs/coordination/CURRENT-HANDOFF.md`, `docs/coordination/TASK-REGISTER.md` | `GOV-05`, `CLIENT-05` | All local implementation branch tips archived as `archive/branches/*`; no duplicate code replayed; remote refs remain for review | `READY_FOR_REVIEW` |
| PERSISTENCE-S1 | Integration owner | reserved after BRANCH-CONSOLIDATION-01 | `6670e790d3f4004075e1fbcfa954ca98a4a2568e` | `internal/store/**`, `go.mod`, `go.sum`, store fixtures and tests | `ARCH-05`, `PRODUCT-01` | Requires approval of `RFC-SQLITE-001`; driver license and Windows file-locking evidence required | `BLOCKED` |
Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
