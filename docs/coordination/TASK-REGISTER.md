# Active task register

The integration owner maintains this table. An agent reserves paths before editing and clears the row when its branch is merged or abandoned. This is a coordination record, not proof that work is complete.

| Task ID | Owner | Branch/worktree | Baseline SHA | Owned paths | Checklist IDs | Dependencies / risks | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PRODUCT-DIRECTOR-CLARIFICATION | Integration owner | `origin/main` product docs | `97e3c3e` → `fda287a` | product direction docs | `PRODUCT-01`, `PRODUCT-02`, `PRODUCT-03` | product clarification remains documentation-only; knowledge/citation contract requires later RFC | `MERGED` |
| SNAPSHOT-DOMAIN | Codex | `feat/fullstack-integration-s1-final` | `fda287a` → `1171037` | `internal/domain/snapshot.go`, `internal/domain/snapshot_test.go` | `DOM-05`, `ARCH-04` | strict parser accepted for starter schema v1; full schema remains separate RFC | `MERGED` |
| APP-TRANSPORT-S0 | Codex | `feat/fullstack-integration-s1-final` | `fda287a` → `6e7b7e0` | `internal/app/**` | `ARCH-05`, `CLIENT-05` | transport-neutral envelope; no Wails binding; SQLite and Wails integration remain | `MERGED` |
| JOB-REGISTRY-S0 | Codex | `feat/fullstack-integration-s1-final` | `fda287a` → `6e7b7e0` | `internal/jobs/**` | `ARCH-06` | in-memory registry with late-worker protection; persistent job recovery remains | `MERGED` |
| MEDIA-FFPROBE-S0 | Codex | `origin/main` media merge | `515adbe` → `4cf05de` | `internal/media/**` | `MEDIA-01`, `MEDIA-02`, `MEDIA-03` | fake-runner boundary merged; real Windows/VFR/rotation/HDR evidence remains | `MERGED` |
| WAILS-S0-01 | Integration owner | pending clean worktree | `fda287a` | `cmd/cutpilot/**`, `build/**`, generated shell | `CLIENT-01`, `CLIENT-05` | official Wails 3 generator and Windows/WebView2 evidence required; do not handwrite bindings | `PROPOSED` |
Register a new row before starting work. Use one row per task and split independent features. If a task changes a shared contract, add its RFC reference and integration owner before implementation.
