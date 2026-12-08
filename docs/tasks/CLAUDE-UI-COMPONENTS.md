# Claude UI components task: S1

Project tracking: GitHub Issue #16 in `CutPilotPM` (`UI-COMPONENTS-S1`). Keep its status `In progress` while the worktree or PR is active; only the integration owner may mark it `Done` after merge and evidence review.

## User scenario
???? CutPilot ?,??????????????????????????????????????????????????? Toast ?????;??????????????????????????,?????????????

## Baseline and ownership

- Baseline: `origin/main@1bb1b40`.
- Owner: Claude Code.
- Branch/worktree: create a fresh branch/worktree; do not continue the stale locked worktree without reconciling its dirty files.
- Writable paths: `frontend/**`, `docs/ux/**`, this task brief only when updating evidence.
- Excluded paths: `internal/**`, `cmd/**`, `renderer/**`, `stylepacks/**`, `templates/**`, `docs/contracts/**`, `go.mod`, `pnpm-lock.yaml`, Wails generated files, SQLite/RFC files, root config.

## Required implementation

1. Add and pin only the smallest tested packages needed for:
   - Radix UI primitives: Dialog, DropdownMenu, Tabs, Tooltip, Toast, ScrollArea as needed by actual screens.
   - `lucide-react` for icons.
   - Keep project CSS variables/tokens in `frontend/src/styles.css`; do not add Tailwind or a full UI framework.
2. Build local wrapper components under `frontend/src/components/ui/` so feature screens do not import Radix internals everywhere.
3. Keep timeline, transcript track, scene cards, knowledge/citation panel, and cleanup review as project-owned components. Do not represent them as generic library widgets.
4. Keep the UI fixture-only. Do not invent Wails bindings or change shared transport contracts.
5. Preserve and reconcile any useful dirty work from the old Claude worktree only after reviewing it against `origin/main@4288422`.
6. Add accessible keyboard, focus, loading, empty, error, cancel, undo, and offline states for the touched components.

## Acceptance evidence

- `pnpm --dir frontend lint` passes.
- `pnpm --dir frontend test --run` passes.
- `pnpm --dir frontend build` passes.
- Tests cover keyboard interaction and at least one Radix wrapper per integrated primitive.
- Existing fixture flow remains: Import ? Transcript ? Scene ? Preview ? Export.
- Add a short UI evidence note under `docs/ux/` describing component choices, token usage, and any skipped primitive with reason.
- Run `git diff --check` and leave a clean conventional commit.
- Update `docs/PROJECT-CHECKLIST.md` only for evidence actually present; keep CLIENT-01 and Remotion rows unchanged.

## Handoff

Report exact package versions, files changed, test output, skipped checks, screenshot/review evidence if available, and the next task. The integration owner will review the diff and merge; do not push `main` or modify shared contracts.
