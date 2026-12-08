# CutPilot Agent Contract (Claude Code / Codex)

## Authority
1. Product decisions: `docs/architecture/DECISIONS.md`.
2. Architecture and contracts: `docs/contracts/*.schema.json`, `docs/architecture/*`.
3. Sprint and acceptance criteria: `docs/ROADMAP.md`, `docs/tasks/*`.
4. Existing `CutPilot v0.1` is source background archived under `docs/reference/`; conflicts resolved by ADRs in this repo.

## Mandatory workflow
- Follow `docs/DEVELOPMENT.md`. It is the binding development regulation for Definition of Ready, vertical slices, spikes, contracts, ownership, Git safety, Definition of Done, and releases.
- Follow `docs/coordination/AGENT-OPERATING-PROTOCOL.md` for assignment authority, task states, delegation packets, integration gates, and recovery of legacy dirty work.
- Before coding: read this file, ADRs, contracts, and your assigned task brief. State assumptions, affected paths, acceptance tests, risks.
- Before coding: read `docs/PROJECT-CHECKLIST.md`, inspect the last relevant commit and `git status --short --branch`, and record the checklist IDs and baseline commit for the task.
- Before editing, reserve the task and paths in `docs/coordination/TASK-REGISTER.md`; do not edit another active task's owned paths.
- One task = one Git worktree/branch = one PR. Use conventional commits `feat(domain): ...`, `fix(render): ...`.
- Ordinary agents must not commit to or push `main`, force-push, delete remote branches, or rewrite shared history. Only the integration owner merges and publishes `main`.
- Never change unowned paths; request an interface change via `docs/coordination/RFC-template.md` and an interface PR first.
- Shared contracts, CI, root config, `go.mod`, lockfiles, generated bindings, and schemas require an RFC and integration review before edits.
- Implement thin vertical slices. Add tests and an example fixture before claiming feature complete.
- Run `go test ./...`, schema validation (when tool installed), relevant frontend/renderer tests, and lint. Report skipped commands explicitly.
- Do not silently install dependencies, download executables, modify global Go/Node configuration, or deploy services.
- No fabricated benchmark numbers; record hardware, input fixture, params and measured results.

## Hard constraints
- Domain has no IO/import of Wails, SQLite, FFmpeg, LLM, network; packages cannot depend upward.
- Go is canonical project state; UI is projection. All mutations are typed validated Ops under atomic Turn; no direct UI project edits.
- All timeline times are signed int64 microseconds, intervals `[start,end)`; frames rational FPS; no floating-point timeline persistence.
- Retain source PTS/provenance and source-to-timeline mapping; anchor overlays to word IDs with deterministic reanchor policy.
- Template execution is untrusted: zip listing first, limits on archive size/count/decompression ratio, reject traversal/symlink, no network, no source media path exposure unless explicitly granted, no secrets; do not treat signing as sandbox.
- Third-party Skills are guidance only by default; no arbitrary scripts, shells, executable template code, automatic MCP privileges.
- No public Pro template bypass or scraping restricted downloads. Template licensing and commercial rights require explicit verification.
- No hard-coded credentials; redact logs; never automatically upload source media.
- No direct LLM-generated FFmpeg shell text or unchecked command strings; parameterized graph builder only.
- Renderer: same frozen component version, props, fonts, frames -> deterministic visuals; preview/export equivalence is tested.
- Optional network features require opt-in, endpoint allowlist, timeouts, budget accounting, cancellation.

## Quality gates
- Unit: reducer roundtrip where meaningful, invalid ranges, anchor mapping, overlap, versioned schema.
- Integration: 5s/30s real media fixtures, silence and VFR, Windows Unicode paths; tests labeled and optional when binaries absent.
- UX: import -> preview -> trim -> add template -> export; user can always manually recover when AI fails.
- Docs: update `docs/decisions/` when architecture changes. No speculative API types presented as official MotionGit implementation.

## Collaboration
- Claude owns UI/UX and workflow (see `docs/coordination/OWNERSHIP.md`). Codex owns Go domain/media/task workers. Shared schemas and ADRs require dedicated integration PR and explicit review.
- Avoid simultaneous writes to go.mod, pnpm-lock.yaml, generated bindings, schemas, and root config.
- Use `docs/coordination/HANDOFF.md` for contract compatibility, test evidence, open blockers.
- Update `docs/PROJECT-CHECKLIST.md` and `docs/coordination/HANDOFF.md` before handing work to another agent. Mark implementation complete only with evidence on a commit; distinguish committed work from dirty-worktree work.
- Use `docs/coordination/CURRENT-HANDOFF.md` for live state; `HANDOFF.md` is a template only. Never mark an ADR or dirty worktree as implementation evidence.
- For every PR, provide: what/why; file list; user scenario; tests and outputs; performance/token impacts; rollback; follow-up.
