# CutPilot development regulations

This document is the execution policy for every human or agent working on CutPilot. `AGENTS.md` is the short entry point; this file defines the required workflow. A task that does not satisfy the entry and completion rules remains in progress, even when its code appears to work locally.

## 1. Authority and roles

Product decisions come from accepted ADRs in `docs/decisions/` and the index in `docs/architecture/DECISIONS.md`. Contracts come from `docs/contracts/` and `docs/architecture/`. The project checklist records evidence, not intent. A newer accepted ADR or integration decision supersedes older background material.

The integration owner is the agent explicitly named in the task or handoff. The integration owner reviews shared contracts, coordinates worktrees, merges approved branches, and updates the checkpoint. No agent may force-push, delete remote branches, or rewrite published shared history. Ordinary task agents work in isolated branches/worktrees and submit commits for integration.

Ownership is path-based:

- React/client agents own `frontend/**` and `docs/ux/**`.
- Go domain/media/task agents own `internal/**` and `cmd/cutpilot-cli/**`.
- Renderer agents own `renderer/**`, `stylepacks/**`, and assigned template paths.
- Only the integration owner changes Wails generated code, `cmd/cutpilot/**`, `build/**`, shared contracts, CI, `go.mod`, lockfiles, or root configuration after the required RFC/review.

No two active tasks may write the same path. If an interface conflict appears, pause implementation, register the conflict, and submit an RFC before changing the shared boundary.

## 2. Definition of Ready

Before coding, the task record or handoff must contain:

- Task ID and one user scenario or the infrastructure capability it unlocks;
- owner, branch, worktree, and baseline commit SHA;
- owned paths and explicitly excluded paths;
- assumptions, dependencies, and risks;
- interface or schema dependencies;
- acceptance tests, fixtures, and expected evidence;
- rollback plan and the next checklist IDs.

Tasks spanning independent features must be split. A spike has one question, one owner, a timebox, explicit PASS/FAIL/UNKNOWN conditions, and a named result file. `UNKNOWN` is not approval to use an external dependency in production architecture; it requires a decision or remains a blocker.

## 3. Required development mode

Product work uses vertical slices. A slice should connect:

```text
fixture or user input → typed Op → validated Turn/revision → client projection → result
                         ↘ error / cancel / recovery behavior ↗
```

Each slice needs a representative fixture, tests, user-visible failure behavior, documentation evidence, and a conventional commit. A pure infrastructure task must name the user scenario it unlocks and still provide contract tests or a reproducible probe.

Unknown external systems use spike mode. Wails, WebView2, FFmpeg, Remotion, MotionGit, ASR, TTS, and platform packaging enter formal architecture only after a recorded spike with environment, tool versions, input hash, commands, timing, license notes, and PASS/FAIL/UNKNOWN outcome under `docs/verification/results/S0-N.md`.

Shared interfaces use contract mode. `project.schema.json`, protocol documents, Wails transport, renderer worker messages, TTS messages, `go.mod`, lockfiles, generated bindings, CI, and root configuration require an RFC and integration review. Go, client, and worker compatibility tests or fixtures must accompany a cross-layer contract change.

Security, dependency, performance, and release work uses maintenance mode. It must state the affected version, evidence, migration, rollback, and residual risk. It must not silently change product behavior.

## 4. Architecture boundaries

- React calls a typed client adapter and consumes projections. It does not read/write project files, call FFmpeg/TTS, access arbitrary files, or mutate canonical JSON directly.
- Wails exposes transport and lifecycle wiring. It does not become a second domain model.
- `internal/domain` is deterministic and IO-free. It cannot import Wails, SQLite, FFmpeg, LLM, network, or process execution.
- Go application, jobs, store, media, and export layers depend downward on domain contracts and own permissions, persistence, process execution, and cancellation.
- Node renderer accepts versioned, bounded requests and allowlisted assets only. It cannot access undeclared files, browser/network services, secrets, or call back into Go.
- All mutations enter typed validated Ops and atomic Turns. UI state is a projection and never the source of truth.

## 5. Git and branch protection

Task agents must not commit directly to `main`, push `main`, force-push, delete remote branches, or rewrite shared history. The integration owner merges a reviewed branch based on the latest `main`; no one bypasses branch protection with a direct push. A task branch must be rebased or merged from the agreed baseline before integration.

Every commit intended for integration must be conventional, focused, and reproducible. Dirty worktrees are never release candidates. GitHub `main` must require pull requests, required CI, code-owner review, and prohibit force-push and branch deletion; documentation rules alone do not provide technical enforcement.

## 6. Definition of Done

The agent may mark a checklist item `[x]` only when all applicable evidence exists on a commit reachable from the integration branch:

- implementation, tests, fixture or spike result are present;
- domain changes pass `go test ./...`, `go test -race ./...`, and `go vet ./...`;
- schema/protocol changes include validation, compatibility tests, migration examples, and RFC approval;
- frontend changes include strict typecheck, tests, lint, accessible states, and fixture/screenshot evidence;
- renderer changes include deterministic frame tests, cache-key checks, and sandbox/asset-allowlist tests;
- media/Windows changes include labeled optional tests, Unicode/VFR evidence, and the exact skip reason when binaries are absent;
- documentation changes identify affected decisions, contracts, checklist IDs, and remaining risk;
- `docs/PROJECT-CHECKLIST.md` and `docs/coordination/CURRENT-HANDOFF.md` identify the resulting commit and next task.

Design-only decisions are `DECIDED`; dirty or incomplete code is `IMPLEMENTED-PENDING`; only committed and evidenced work is `VERIFIED`. A design document never proves runtime behavior.

## 7. Release gate

A release requires a clean worktree, a tested commit SHA, matching `VERSION` and package version, completed checklist snapshot, changelog, migration and rollback notes, applicable Windows/spike evidence, and an annotated tag. Release tags cannot be rewritten. Unsupported or unmeasured performance, licensing, and platform claims must remain explicitly marked as unknown.

## 8. Conflict and escalation

Agents register occupied paths and dependencies in `docs/coordination/TASK-REGISTER.md` using `docs/coordination/TASK-template.md`. WIP is limited to one active task per owner and no more than three active implementation tasks project-wide; the integration owner may lower this limit when review or CI capacity is constrained. A path collision, stale baseline, contract ambiguity, failed spike, or security concern stops the affected slice until the integration owner records a decision or RFC. Do not resolve an interface conflict by silently choosing a convenient field or by editing another owner's path.
