# Overlay-style showcase gallery

## Capability and constraints

Kanvis needs a motion-component gallery that demonstrates the result before insertion. It must keep the existing neutral motion catalog, work inside the narrow editor resource panel, and avoid incorporating third-party source, artwork, names, or schemas.

## Open-source review

- Overlay Studio was reviewed as a product-interaction reference. Its source-available terms are not compatible with copying its implementation into the commercial Kanvis workbench.
- Motion Component Studio (MIT) demonstrates a component-first gallery, but its Remotion-specific player and project model are broader than this UI-only change.
- Kanvis already owns the required primitives: `MOTION_CATALOG`, `renderMotionComponentSvg`, category metadata, and the existing timeline insertion command.

## Decision

Compose the existing Kanvis primitives into a custom showcase gallery:

1. selecting a catalog card updates a large preview instead of immediately mutating the timeline;
2. insertion is an explicit action;
3. previews expose purpose, duration, parameter count, layout support, and maturity;
4. categories remain searchable and grouped;
5. all visuals are rendered by Kanvis-owned components.
6. gallery demonstrations use one consistent 16:9 landscape stage, independent of the active project layout; insertion still adapts to the project canvas.

No dependency is added. Overlay Studio code and assets are not copied. The gallery remains replaceable because it consumes only the neutral catalog contract.

## Rejected alternatives

- Embedding Overlay Studio: rejected for license, product coupling, and schema mismatch.
- Adding Remotion Player to every card: rejected for bundle/runtime cost and because many Kanvis components are HyperFrames/SVG-native.
- Keeping click-to-insert cards: rejected because browsing the gallery mutates the edit timeline accidentally.
