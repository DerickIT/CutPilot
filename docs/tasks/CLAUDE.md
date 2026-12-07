# Claude Code task brief: S0 UI and interaction contract

1. Read root AGENTS.md and OWNERSHIP.md.
2. Draw functional IA and wireframe for Import -> Transcript -> Scene -> Preview -> Export. Show light five-lane timeline with inspect/drag/resize, chapter navigation, pending cleanup proposals, before/after diff.
3. Implement UI **against fixture JSON** only, in `frontend/**`. No fabricated Wails bindings. UI should show explicit mocked data status.
4. Use React + TS strict, Vite; package setup is in assigned worktree, pin tested exact versions and commit lockfile through integration PR.
5. Produce keyboard controls, loading/empty/error states, progress/cancel, undo and offline fallback UI. No API secrets in frontend.
6. Acceptance: interaction fixture with long Chinese transcript, seek on timeline, drag handles and selection; tests for view calculations; accessible controls; UI screenshot review.
7. Handoff: exact future transport API needed, without editing shared schema files.
