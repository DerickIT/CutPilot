# ADR-0008 | Content-directed educational editing from one talking-head video

Status: Accepted, 2026-12-08.

## Context

The primary user is a Chinese educational creator who wants to provide one finished talking-head recording and receive a clearer teaching video. CutPilot must understand the lesson, identify concepts that need emphasis, and arrange visual explanations around the spoken words. Importing a large media library or manually building a timeline is not the starting requirement.

The result must remain trustworthy for teaching. A generated diagram, formula card, claim, or citation needs a visible origin and review state. AI may propose edits and visual treatment, but it must not silently remove speech, invent a source, or turn an unverified claim into a fact.

## Decision

CutPilot's primary creation path starts with one local talking-head video:

```text
one teacher video
  → transcript and word timing
  → lesson structure and key knowledge
  → reviewable cleanup decisions
  → typed visual and motion plan
  → captions, scenes, and lightweight timeline
  → local preview and export
```

The AI director may propose and arrange deterministic educational visuals anchored to the transcript, including chapter cards, definitions, formulas, key-point cards, animated emphasis, arrows, callouts, simple diagrams, comparisons, timelines, charts, worked-example steps, recap cards, subtitles, and word-level emphasis.

The AI director emits a typed, inspectable plan. Every generated scene records the source word range, template/component version, input concepts or claims, and decision status. The renderer consumes this plan through the validated Op/Turn boundary; it does not execute arbitrary model-generated code or shell commands.

CutPilot maintains a lesson knowledge and citation ledger alongside the edit. Concepts, definitions, formulas, and claims are separate records. Each record points to the transcript range that introduced it. A source can be user-provided, verified, suggested for review, or unavailable. An unverified source never appears as a confirmed citation in the exported video. The creator can inspect, replace, accept, reject, or hide a knowledge item without losing the original spoken content.

The first useful slice works with the single video alone. Additional local audio, images, or screen recordings may enrich a project, but they are optional. Cloud TTS remains a separate opt-in capability for creating a new local audio asset and is not required to understand the lesson or produce the first edit.

The product edits the teacher's recording and composes educational motion graphics. It does not promise arbitrary generative video, unrestricted template code, automatic web research, or silently fabricated citations.

## Consequences

The primary UI should make transcript, concepts, citations, scenes, and preview feel like one connected flow. A blank multi-track editor is not the first screen. The first screen asks for the teacher's video and then presents an analysis and review workspace.

The domain model needs explicit concepts, claims, source references, review states, and transcript anchors before the knowledge-ledger feature can be marked complete. The scene plan must support deterministic fallback when an AI model or network is unavailable. Citation and source verification require a shared contract RFC before changing the canonical project schema.

M1 acceptance is a single-video rough cut: the creator can import one Chinese talking-head video, review cleanup proposals, correct transcript text, inspect detected key knowledge, accept or reject at least one generated visual, preview the result, and export locally. M2 adds the educational motion component set and citation-aware scene planning.

## Acceptance evidence

- A fixture containing one Chinese lesson produces transcript anchors, a chapter outline, and a bounded list of key knowledge items.
- Every proposed scene can be traced to transcript words and a versioned component.
- A rejected cleanup proposal leaves the spoken content unchanged.
- A citation marked unverified is visibly unresolved and cannot be presented as confirmed in export metadata.
- With no network or model response, deterministic captions, chapter cards, and basic emphasis remain usable.
