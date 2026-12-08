# ADR-0007 | Opt-in cloud TTS and bundled deterministic rendering

Status: Accepted, 2026-12-07.

## Context

The product is for Chinese educational creators and needs optional generated narration, while the core editing workflow must remain usable offline. Template rendering must behave the same in preview and export and must not depend on an unpinned developer installation.

## Decision

Cloud TTS is a separate capability from ASR. TTS is an opt-in network operation that uploads only the text and provider parameters required for the requested voice generation. Before upload, the UI shows consent, provider, model or voice, estimated cost when available, and cancellation state. Without network access or consent, existing media, transcript editing, and local export remain usable.

Generated speech becomes a new audio asset and a typed, revisioned placement. It does not overwrite the original recording. The generated asset records provider, voice/model, parameter summary, text digest, creation job, and artifact digest so it can be replaced, removed, or regenerated. Secrets remain in the OS credential store and are never persisted in project snapshots or logs.

The distributed application carries a pinned, project-approved Remotion runtime and the exact component version used for rendering. Preview and export use the same runtime, component version, props, fonts, dimensions, FPS, duration, and asset digests. These values participate in the render cache key. Runtime packaging and commercial licensing still require evidence from the M0 spikes before release.

The renderer remains offline by default and receives an allowlisted asset set. Network access, arbitrary template code, and direct source-media path exposure are prohibited unless a separately reviewed capability explicitly grants them.

## Consequences

TTS is not a prerequisite for the offline rough-cut acceptance path. It requires a cancellable job and a new audio-asset contract, but it does not create a second project mutation path. Renderer packaging must be tested on a clean Windows installation rather than inferred from a local Node setup.

## Acceptance evidence

- Declining network consent leaves the project unchanged and usable offline.
- A successful TTS request creates a traceable audio asset and reversible placement.
- Cancelling or failing TTS leaves the original recording and edit state intact.
- Preview and export use the same pinned runtime and produce equivalent frames for the same inputs.
- A renderer cannot access undeclared files or the browser network.
