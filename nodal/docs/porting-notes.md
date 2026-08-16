# Porting notes

All 67 legacy node keys are present in the generated catalog and dispatch through the C++ runtime. The port preserves node names, parameter intent, seeded behavior, and broad visual output while using typed packed data instead of SVG path strings.

Intentional fixes and changes:

- Cycles and incompatible connections are rejected instead of being evaluated in an order-dependent LiteGraph loop.
- Stale global LiteGraph link records found in bundled examples were discarded using the target slot as the authoritative connection. This rule exists only in the bundled-flow maintenance script.
- Historical positional widget layouts—including the three SVG Output layouts and older Offset/Spiral forms—are translated by semantic key. Renamed choices and numeric toggle encodings are normalized before schema validation.
- Voronoi subdivision uses area-scaled density, bounded site counts, deterministic sampling, clipped Voronoi cells, and iterative fitness pruning. The earlier temporary recursive triangle implementation was removed.
- Offset, boundary clipping, and punched holes use Clipper2 rather than centroid scaling or concatenated path strings.
- Concave extrusion caps use Earcut rather than triangle fans.
- 3D union, difference, and intersection use Manifold. `MANIFOLD_PAR` is forced off so Shade owns the only scheduler and never creates a nested pool.
- Gradient Remap recognizes the older six-widget layout used by shipped graphs and maps it to the current explicit sample region. Manual zero/zero input bounds retain auto-range sampling.
- Live 2D previews use packed Canvas2D render packets. SVG serialization occurs only during export.
- Random sequences are owned by the C++ implementation and are stable across repeated runs on one target; reproducing JavaScript PRNG or floating-point accidents byte-for-byte is not a goal.

Curves and arcs remain representable in `Geometry2D`. Most legacy generators produce polylines; Canvas2D currently renders imported arc commands as endpoint segments while SVG export retains the original arc command. This does not affect the ported bundled graphs.
