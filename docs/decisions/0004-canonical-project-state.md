# ADR-0004 | Canonical project state and UI projection

Status: Accepted, 2026-12-07.

## Context

CutPilot serves Chinese educational video creators and must support projects with more than one source video or audio asset. The editor UI should remain approachable while the renderer and future audio pipeline need richer structure than five visible tracks. Project files also need to be copied, backed up, migrated, and reviewed with ordinary file diff tools.

## Decision

Go owns the complete canonical edit state. React owns only a UI projection and local interaction state; it never edits a project snapshot directly. Every edit enters Go as a typed, validated operation inside an atomic Turn.

The canonical edit state is conceptually composed of:

- project identity, metadata, schema version, and revision;
- source assets and provenance references for each asset;
- clips with source and timeline placement;
- immutable source word records;
- source-to-timeline mapping segments;
- scenes and chapters;
- overlay, caption, and audio items;
- cleanup proposals and their user decisions.

The job registry, render artifacts, proxies, waveforms, and other generated caches are operational data. They reference a project revision but are not allowed to replace or mutate the canonical edit state.

The UI exposes five track groups: `main`, `overlay`, `captions`, `SFX`, and `BGM`. These are projection groups, not the complete internal lane model. Internal sub-lanes and z-order are allowed, provided their projection is deterministic and user-visible items remain recoverable.

Project snapshots are portable and diffable:

- source media is referenced by asset ID, provenance, digest, and path information; raw media is not embedded in the snapshot;
- missing or moved media leaves the project open with an explicit unavailable state and a relink action;
- snapshot serialization uses stable ordering by ID and time, never Go map iteration order;
- schema migrations are explicit and versioned;
- caches can be deleted and regenerated without changing edit meaning.

The current `docs/contracts/project.schema.json` remains a starter subset. Expanding it to represent the complete canonical state requires a shared-contract RFC, versioned schema change, migration examples, and integration review.

## Consequences

The domain model remains independent of Wails, SQLite, FFmpeg, Node, and network services. Frontend features must request a projection or typed operation instead of inventing a second project model. The richer internal lane model can evolve without forcing a complex first-release timeline UI.

## Acceptance evidence

- A project with two source assets can be serialized, copied, reopened, and relinked after a source path changes.
- Repeated snapshot serialization produces the same bytes for the same state.
- UI-only grouping never changes the canonical lane or timing data.
- Removing generated caches does not change the project snapshot or revision.
