# Codex task brief: S0 domain contracts and media pipeline

1. Read root AGENTS.md, BOUNDARIES.md, SPIKES.md and schemas.
2. Extend IO-free domain with `Turn`, source-to-TL mapping, word-anchored overlays, typed Ops with inverse, validation, and tests (random and edge cases). Do not fake an implemented append-only SQLite system.
3. Implement ffprobe probe as isolated infra in a follow-up PR; no shell invocation, capture stderr, context cancellation, Windows path tests.
4. Propose SQLite schema and crash-atomic commit with migration tests; no direct project state writes outside session.
5. Define render-worker protocol transport draft as docs first; do not implement a guessed `.motion` renderer without sample evidence.
6. Acceptance: go test -race ./... (where supported), invalid inputs keep state immutable, missing source mapped explicitly, deterministic snapshot and idempotent job contract tests.
7. Submit schema changes by RFC to integration owner first.
