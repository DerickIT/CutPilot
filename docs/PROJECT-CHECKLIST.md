# CutPilot project self-checklist

This is the shared progress ledger for every agent. It is deliberately separate from the roadmap: the roadmap describes intended milestones, while this file records evidence that exists in the repository.

## Status key

- `[x]` complete and evidenced on a commit reachable from the integration branch;
- `[~]` in progress or implemented only in a dirty worktree;
- `[ ]` not started;
- `[!]` blocked or rejected, with the reason recorded in the Notes column.

Never mark an item `[x]` from a design document alone. Link the evidence file, test output, spike result, or merged commit. Every agent must update the relevant row before handing work back.

Decision state and implementation state are separate: an ADR can be `DECIDED` while its code is `[ ]`; dirty or incomplete code is `[~]`; only committed code with evidence on the integration branch is `[x]` (`VERIFIED`).

## Current checkpoint

| Field | Value |
| --- | --- |
| Product baseline | `0.2.0` starter / pre-M0 |
| Integration branch | `main` |
| Last clean integration checkpoint | `origin/main` at `2ad07a0` (job/preview transport proposal merged; Windows Wails facade requires repair) |
| Current task branch | `worktree-fix-wails-main-conflict` based on `2ad07a08eb0bbcca06440e3fa100711b9bb9c450` |
| Current worktree | Isolated task worktree; verify exact paths with `git status --short --branch` before further editing |
| Current owner | Integration owner |
| Next integration decision | Review Windows Wails repair and preview binding alignment; then decide persistence RFC before project/Turn store implementation |

The checkpoint is updated whenever an agent completes a task. If the worktree is dirty, record the exact dirty paths and do not call the result a release or a clean baseline.

## Governance and continuity

| ID | Item | Status | Evidence / next action |
| --- | --- | --- | --- |
| GOV-01 | Read `AGENTS.md`, the assigned task brief, applicable ADRs, and contracts before coding | `[x]` | `AGENTS.md`; required workflow |
| GOV-02 | Formal ADR index and accepted decisions are discoverable | `[x]` | `docs/architecture/DECISIONS.md`; `docs/decisions/0001-0007` |
| GOV-03 | Every task records owner, branch, baseline commit, affected paths, assumptions, risks, and acceptance tests | `[x]` | `docs/coordination/TASK-template.md`; `docs/coordination/AGENT-OPERATING-PROTOCOL.md` |
| GOV-04 | Shared schema/CI/root-config changes use RFC and integration review | `[x]` | `docs/coordination/RFC-template.md`; `docs/coordination/OWNERSHIP.md` |
| GOV-05 | Each merged milestone has a completed checklist snapshot and exact test evidence | `[ ]` | Add milestone evidence under `docs/verification/results/` |
| GOV-06 | Binding development regulations cover ready, done, Git safety, ownership, and release | `[x]` | `docs/DEVELOPMENT.md`, referenced by `AGENTS.md` |
| GOV-07 | Active tasks reserve paths and record risks/blockers | `[x]` | `docs/coordination/TASK-REGISTER.md`, `TASK-template.md`, `RISKS.md`; legacy dirty files are explicitly blocked until recovery |
| GOV-08 | Handoff template and live handoff are separate | `[x]` | `docs/coordination/HANDOFF.md`, `docs/coordination/CURRENT-HANDOFF.md` |

## Product and architecture

| ID | Item | Status | Evidence / next action |
| --- | --- | --- | --- |
| ARCH-01 | Go is canonical state; React is a projection; typed Ops are the mutation boundary | `[x]` | ADR-0004; `AGENTS.md` |
| ARCH-02 | Multi-source assets, provenance, source/timeline mapping, and explicit gap semantics are defined | `[x]` | ADR-0006 |
| ARCH-03 | Turn, revision, idempotency, undo, and crash-recovery semantics are defined | `[x]` | ADR-0005 |
| ARCH-04 | Complete canonical project schema is versioned and validated | `[ ]` | Write RFC; extend `docs/contracts/project.schema.json` only through integration PR |
| ARCH-05 | Minimal transactional persistence and migration design is implemented | `[ ]` | Blocked: SQLite driver/dependency and migration RFC require integration-owner approval; `internal/store/**` remains empty |
| ARCH-06 | Job model is revision-bound, cancellable, retryable, and idempotent | `[~]` | Recovered `internal/jobs/registry.go` and tests on BACKEND-RECOVERY-S1; `go test ./...`, `go test -race ./...`, and `go vet ./...` pass; persistence/recovery and integration merge remain pending |
| ARCH-07 | Source deletion, ripple, and keep-gap operations are implemented separately | `[ ]` | Add domain Ops and reducer tests |
| ARCH-08 | Security limits have numeric values and executable tests | `[ ]` | Archive, worker, path, network, and resource-limit tests |
| PRODUCT-01 | One talking-head video can drive the primary educational editing flow | `[~]` | ADR-0008 and M1 acceptance defined; import-to-export vertical slice remains |
| PRODUCT-02 | AI lesson understanding produces reviewable key knowledge and citation status | `[ ]` | Define shared concept/claim/source contract and fixture; requires RFC before canonical schema change |
| PRODUCT-03 | AI visual plan produces transcript-anchored educational motion with deterministic fallback | `[ ]` | Add typed scene-plan contract, template fixtures, and preview/export evidence |

## Domain and media

| ID | Item | Status | Evidence / next action |
| --- | --- | --- | --- |
| DOM-01 | IO-free state types and validation | `[x]` | Commit `ac66ff6` (includes `ed54282`); `internal/domain/types.go` |
| DOM-02 | Atomic Turn reducer with inverse operations | `[x]` | Commit `ac66ff6`; `internal/domain/reducer.go` and tests |
| DOM-03 | Source-to-timeline mapping with boundary/gap tests | `[x]` | Commit `ac66ff6`; `internal/domain/mapping.go` and tests |
| DOM-04 | `go test ./...`, `go test -race ./...`, and `go vet ./...` pass | `[x]` | Passed before commit with repository-local `GOCACHE`; commit `ac66ff6` |
| DOM-05 | Stable snapshot marshal/parse with unknown-field and trailing-value rejection | `[~]` | Recovered strict parser and roundtrip/rejection tests on BACKEND-RECOVERY-S1; Go test/race/vet pass; schema v1 starter subset remains |
| MEDIA-01 | Isolated ffprobe adapter with context cancellation and redacted stderr | `[~]` | Merged in `4cf05de`; fake-runner boundary tests pass; real Windows smoke remains pending |
| MEDIA-02 | VFR, rotation, HDR, negative/discontinuous PTS fixtures | `[~]` | Merged probe covers negative source timestamps and rational time base; VFR/rotation/HDR fixture corpus remains |
| MEDIA-03 | Unicode path, relink, missing-source, and multi-asset behavior | `[~]` | Merged probe covers Unicode argument and missing-source checks; relink/multi-asset integration remains |
| MEDIA-04 | Local/manual ASR path and immutable word provenance | `[ ]` | Cloud ASR is not current product scope; provider work requires a new decision |

## Client and renderer

| ID | Item | Status | Evidence / next action |
| --- | --- | --- | --- |
| CLIENT-01 | Official Wails 3 Windows/WebView2 spike passes | `[x]` | Official spike outside CutPilot: Wails `v3.0.0`, WebView2 `158.0.4370.61`, `wails3 doctor` SUCCESS, `wails3 build` PASS, bounded `wails3 dev` startup PASS; evidence recorded in `docs/verification/results/S0-01.md` |
| CLIENT-02 | Fixture-first React/TypeScript UI covers Import → Transcript → Scene → Preview → Export | `[~]` | Wails frontend build passes; Vitest has 4 pre-existing failures (3 in `model.test.ts`, 1 in `CleanupReview.test.tsx`) and requires a separate UI task |
| CLIENT-03 | UI exposes mocked/fixture status and has no fabricated Wails bindings | `[~]` | Official bindings regenerated on the repair branch; fixture fallback remains; facade is fixture-backed until canonical project service exists |
| CLIENT-04 | Accessible keyboard, loading, empty, error, cancel, undo, and offline states | `[~]` | Existing Vitest failures remain outside the preview-contract tests; separate UI task must repair assertions and states |
| CLIENT-05 | Wails transport API matches the generated bindings and preserves decimal-string revision/time values | `[~]` | Baseline `2ad07a0` had preview DTO/binding drift and conflict markers in `internal/app/wails.go`; task branch aligns preview transport and generated bindings; Wails build passes; integration review pending |
| RENDER-01 | Bundled pinned Remotion runtime is packaged and licensed | `[ ]` | S0-02 and S0-09 evidence |
| RENDER-02 | Preview/export frame equivalence is tested | `[ ]` | S0-08 evidence |
| RENDER-03 | Renderer worker JSONL protocol has schemas, cancellation, limits, and error codes | `[~]` | `docs/contracts/render-worker.protocol.md`; formalize before implementation |
| RENDER-04 | Safe `.motion` import/render profile is proven only on permitted samples | `[ ]` | S0-03/S0-04/S0-12 evidence |

## Cloud TTS and privacy

| ID | Item | Status | Evidence / next action |
| --- | --- | --- | --- |
| TTS-01 | Cloud TTS is opt-in and separate from ASR | `[x]` | ADR-0007; `docs/contracts/tts.protocol.md` |
| TTS-02 | Consent, provider allowlist, bounded text, cancellation, timeout, and redacted logs | `[ ]` | Implement adapter contract and tests |
| TTS-03 | Successful TTS creates a traceable local audio asset through a normal Turn | `[ ]` | Add audio asset/placement Ops and job integration |
| TTS-04 | Declined/failed TTS leaves offline editing and local export usable | `[ ]` | Acceptance test N |

## Versioning and release

| ID | Item | Status | Evidence / next action |
| --- | --- | --- | --- |
| REL-01 | Product, project schema, protocol, template, and renderer versions are distinct | `[x]` | `docs/VERSIONING.md` |
| REL-02 | Root version and package version are synchronized by a checked release procedure | `[x]` | `VERSION`, `scripts/check-version.mjs`, `package.json#check:version`, CI governance job |
| REL-03 | Changelog and release notes identify user-visible behavior and migration needs | `[ ]` | Add `CHANGELOG.md` at first release candidate |
| REL-04 | CI runs required Go checks and clearly labels optional frontend/media/Windows checks | `[~]` | Go test, race, vet, and version checks are enabled; add labeled optional checks as packages land |
| REL-05 | A release is cut only from a clean, tested commit with checklist snapshot | `[ ]` | Add release checklist and tag procedure |

## Agent completion protocol

Before stopping, every agent must:

1. run `git status --short --branch` and record the baseline plus dirty paths;
2. update the rows it touched and link exact evidence;
3. run the checks required by the task, recording skipped checks and why;
4. leave a conventional commit or clearly state why the work remains uncommitted;
5. update `docs/coordination/HANDOFF.md` with the next checklist IDs, open blockers, and rollback path.

The next agent starts by reading this file, the last relevant commit, `CURRENT-HANDOFF.md`, the task register, and its task record. It must verify the worktree instead of trusting a previous agent's status claim.
