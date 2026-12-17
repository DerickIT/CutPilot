# ADR 0006: External motion-pack adapter

- Status: Accepted
- Date: 2026-11-04

## Capability

Kanvis Studio needs to expose a versioned third-party HTML/CSS/SVG motion pack as creator-facing motion scenes without exposing the upstream author name in the product UI. The integration must preserve the upstream engine, scene dependencies, maturity labels, layout contracts, and input schemas.

## Open-source review

| Option | License | Fit | Decision |
| --- | --- | --- | --- |
| Upstream `adunext/adu-motion-video` CLI and manifests | MIT | Already owns the 54 scene groups, semantic planning, Chrome rendering, FFmpeg export, audio runtime, and validation boundaries | Adopt behind a replaceable adapter |
| Rewrite every scene in HyperFrames | Project MIT | Would lose native choreography and create a permanent fork | Reject |
| Convert the pack to Remotion | Remotion Company License plus rewritten scene code | The upstream pack is not Remotion-native and conversion would be lossy | Reject |
| Import arbitrary TSX and evaluate it in the browser | Unknown per imported file | Unsafe and incompatible with the pack's actual format | Reject |

## Decision

Use the neutral product terms **Motion Scenes**, **Motion Pack**, and the individual style/scene titles. Do not show the upstream author or repository name in creator-facing UI. Preserve attribution and license information in `THIRD_PARTY_NOTICES.md`, internal adapter metadata, and diagnostics.

The consuming Kanvis product owns a generated, engine-neutral catalog snapshot. A sync script reads the installed pack's public `auto-capabilities` output and writes only normalized metadata: scene ID, style, layouts, maturity, entry/exit dependencies, duration, effects, and declared input fields. No upstream implementation source is copied into Kanvis.

Kanvis represents each scene as a composite `motion-component` layer. Independent scenes may be inserted directly. Match-cut and native-transition scenes retain their dependency metadata and are presented as linked/compound scenes. Kanvis must not pretend that internal DOM/CSS/SVG elements are independently editable layers.

Rendering remains adapter-owned. HyperFrames stays the Kanvis primary renderer; motion-pack output is imported as a rendered composite clip until a preview/render adapter is explicitly active. UI capabilities must reflect the actual adapter probe rather than claiming native writeback.

## Security and replacement boundary

- Do not evaluate imported TS/TSX or arbitrary JavaScript.
- Invoke the external CLI with argument arrays and validated paths.
- Pin the catalog snapshot to an upstream version and revision.
- Keep project data engine-neutral so another motion pack can replace this adapter.
- Reject missing inputs, incompatible layouts, and broken scene dependencies before render.

