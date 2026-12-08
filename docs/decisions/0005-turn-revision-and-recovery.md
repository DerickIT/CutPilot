# ADR-0005 | Turn, revision, and crash recovery semantics

Status: Accepted, 2026-12-07.

## Context

CutPilot needs reliable undo, project recovery, and resumable work on Windows. An export may fail or be interrupted while the user continues editing. The editor must preserve the latest edit state independently from render artifacts.

## Decision

Each user-confirmed edit is represented by a Turn. A Turn has a unique `turn_id`, project identity, base revision, resulting revision, ordered typed Ops, and provenance such as user, agent, or import workflow. A Turn is validated as a whole before commit.

Turn rules:

- a duplicate `turn_id` is idempotent and cannot apply the edit twice;
- a stale base revision is rejected rather than silently overwriting newer edits;
- a failed operation leaves the prior state unchanged;
- undo is a new Turn containing inverse Ops, preserving the append-only history;
- replaying the same committed history produces the same canonical state;
- staged operations are not project state until their Turn commits.

The planned persistence layer uses transactional writes for the Turn, revision, and snapshot pointer. A crash may leave a job incomplete, but it must not leave a partially committed Turn visible. Periodic full snapshots may compact history; recovery replays later Turns from the newest valid snapshot.

Jobs are revision-bound operational records. An export or render job records `source_revision`, status, progress, cancellation, retry count, artifact digest, and typed failure information. It never rolls back user edits. Retrying the same logical job is idempotent, and a successful artifact is only presented as current when its source revision matches the requested view.

When an application is killed during export, reopening the project restores the latest committed edit state first. The interrupted job is shown as interrupted or retryable, and the user can retry or discard it without losing edits.

## Consequences

SQLite implementation is part of the first usable editing slice, even if the initial schema is small. UI undo/redo, agent mutations, import decisions, and future background jobs all use the same revision boundary. Render caches cannot be treated as a source of truth.

## Acceptance evidence

- Applying a Turn twice with the same ID changes state only once.
- A failed multi-operation Turn leaves state and revision unchanged.
- Inverse Turns restore the prior snapshot while preserving history.
- Killing a render job and reopening restores edits and exposes a retryable job.
- An artifact from an older revision cannot be reported as the current export.
