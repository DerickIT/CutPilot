# Competitor parity hardening

## Capability and constraints

Kanvis must preserve its local-first HyperFrames project contract while matching the useful editing flows of Motion Component Studio (MCS) and Overlay Studio. Imported source projects must remain reversible, timeline imports must not create corrupt or zero-length clips, and generated media must land on the editable timeline.

## Open-source review

| Candidate | License | Useful boundary | Decision |
| --- | --- | --- | --- |
| Motion Component Studio local open-source edition | MIT | Remotion manifest parsing, native TSX runtime, multi-track component editing | Keep the existing adapter boundary. Preserve source packages and use Remotion's own CLI for execution. Do not copy its monolithic UI. |
| Remotion 4.0.499 | Remotion license already used by the source project | Deterministic TSX rendering | Invoke the matching `@remotion/cli` version inside the inspected source project. |
| Overlay Studio public edition | Source-available; commercial redistribution and competing services are prohibited | Card-library UX, SRT orchestration, lint and transparent-overlay workflow | Reject source adoption. Use only independently implemented interaction concepts and keep attribution in the comparison documentation. |
| HyperFrames | Existing Kanvis native engine integration | Native project preview and final rendering | Retain as the primary engine; imported engines remain adapters. |

No new dependency is introduced. The fixes compose existing Kanvis artifact operations and the already integrated upstream CLIs.

## Decisions

1. Ignore Remotion timeline instances that start outside the Kanvis canvas instead of clamping them into one-frame clips at the final frame.
2. Make native Remotion import idempotent by source hash and instance index.
3. Make Adu generation return an editable video layer immediately after render, while retaining the editable source package.
4. Add catalog category filtering and quality-issue navigation without adopting competitor UI code.
5. Replace fixed, stacked visual and audio buckets with deterministic non-overlapping timeline lanes. This independently implements the interaction model observed in Overlay Studio: cards share a lane when their time ranges do not overlap and gain a lane only when they do. Kanvis retains its own controls, styling, data model and caption editing.
6. Add a task-first component shelf (persistent context, proof, data, comparison, annotation, text entry, people, and picture expansion) that maps to Kanvis-native motion components. This preserves the useful Overlay Studio library navigation model without copying its source, JSON schema, names, visuals, or brand assets. No dependency is introduced; every inserted card stays a native Kanvis `motion-component` with editable parameters.

## Rejected alternatives

## Open-source review: component usability correction

Reuse the existing React disclosure state and native HTML details/summary for secondary import controls; no dependency is needed. Keep the existing deterministic SVG renderer rather than adding a chart library for two small primitives. Overlay Studio remains a workflow reference only. Correct comparison and ring primitives by component ID, using the existing escaped property contract; this avoids category-wide substitutions that misrepresent the selected component. Validate TypeScript and the existing component renderer suite. Browser verification remains outstanding until the local review browser is available.

- Automatically stretch or rewrite the Kanvis canvas to the imported source duration: rejected because it silently mutates the user's edit master.
- Copy Overlay Studio card or export implementations: rejected because its public license is not compatible with Kanvis commercial redistribution.
- Transpile arbitrary TSX into HyperFrames: rejected because it is lossy and unsafe; execution stays inside the Remotion adapter.
