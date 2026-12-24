# Proposed cone-print toolpath export

The rotary chart already provides a useful manufacturing representation:
each path is a centerline, each stroke width is a nominal chart width,
and one full X period is one revolution. Keep the toolpath conversion
independent from the 3D ribbon viewer. The viewer is not a slicer.

## Machine-independent geometry

For an axial chart of width W and height H, mandrel axial length L,
start radius r0 and end radius r1, use

- theta = 2*pi*x/W, unbounded rotary angle;
- z = L*y/H, axial distance (not necessarily printer Z);
- r = r0 + (r1-r0)*y/H;
- local physical path length ds = hypot(r*dtheta, hypot(dz, dr)).

For each segment with chart tangent (dx,dy), the surface metric has
sx = 2*pi*r/W and sy = hypot(L,r1-r0)/H. Its physical normal width
scale is sx*sy*hypot(dx,dy)/hypot(sx*dx,sy*dy).
Use this once if widths are specified in chart units; do not repeat
it for already-physical extrusion widths. Integrate path length,
width and bead cross section to determine extrusion volume, then
divide by filament cross-sectional area. Segment curved paths and
long rotary moves before mapping to the machine. The chart origin,
angular direction and layer radial offsets must be explicit.

## Proposed implementation sequence

1. A standalone Python converter accepts the restricted LineStudio SVG
   subset (absolute M/L/Q/C/A/Z paths and explicit stroke-width, viewBox).
   Reject fills, unsupported transforms, unknown units, and dimensions
   that disagree with the explicit surface calibration. Treat SVG units
   as chart units, not automatically as CSS pixels or millimeters.
   Preserve the two separate A/B outputs as two separate print jobs.
2. Produce a machine-independent JSON toolpath or diagnostic report:
   continuous theta, axial position, radius, physical length, width,
   estimated extrusion volume, and explicit travel/print markers. Validate
   bounds, direction, seam continuity, maximum segment length, and
   positive dimensions. No hardware motion yet.
3. Join matching seam endpoints (x=0 and x=W with equal y and compatible
   stroke style) within tolerance, with ambiguity detection, or use the
   unwrapped geometry before Surface Wrap X from a future native export.
   A crossing must not produce a full reverse revolution or a false
   extrusion across the page. Preserve repeated winding of closed rings.
4. Optimize travel/order and choose how to handle intersecting lattice
   lines. A crossing is not automatically two layers: decide whether
   to stop extrusion, reduce overlap, or deliberately print a second pass.
   Keep the two physical moire grids separate.
5. Implement an explicit machine adapter once the actual Klipper cone
   kinematics and commands are known. Account for rotary coordinate
   units, direction, origin, radial/axial axes, safe clearance and travel
   limits, velocity/acceleration limits, extrusion calibration, and
   nozzle orientation. Feedrate must reflect physical surface length,
   not the arbitrary rotary chart scale. First validate a dry-run path
   and a single ring/meridian; do not assume a generic A-axis G-code
   dialect works on the Voron add-on.

Eventually export the native packed Geometry2D data with surface
metadata directly so SVG does not lose topology and precision. The SVG
converter is a pragmatic first version and can remain useful for other
artwork. No machine G-code is implemented by this document.

## Implemented first native exporter (cylpath-v1)

Add **Rotary Toolpath Output** (category Output), connect the same
cylinder/frustum surface and **unwrapped** stroke polylines (e.g. Line
Crackle output before Surface Wrap X / Surface Stroke Width). Do not
feed a triangulated ribbon or compensated SVG. The node clips axial
overshoot, preserves full rings/multiple windings, rejects fills and
non-polyline paths, and uses one explicit physical bead width. It exports
one `.cylpath.json` per output. First layer selects both, theta rings, or
axial lines. Other layers selects both or alternation between theta and
axial paths. If the first layer has both, layer 2 starts with theta rings.
An optional anchor-ring width adds overlapping full-theta rings at both
axial ends on every layer. Older files retain their original behavior.

Try `examples/conical-print.json` (or the corresponding bundled flow).
It uses nominal 5° taper over the 200 mm printable interval S=15..215,
independent A/B jobs, and 3 × 0.2 mm radial layers. The original moiré
viewer example is unchanged. Select either output to inspect the
unwrapped chart, then **Export Selected**. The node preview is nominal;
it is not the machine-motion check.

The versioned wire object is:

```json
{
  "schema": "cylpath-v1",
  "surface": {
    "s_start_mm": 15, "s_end_mm": 215,
    "radius_start_mm": 60, "radius_end_mm": 42.5022673
  },
  "print": {
    "layers": 3, "layer_height_mm": 0.2, "bead_width_mm": 0.44,
    "print_speed_mm_s": 20, "first_layer": "theta_rings", "other_layers": "alternate",
    "anchor_ring_width_mm": 5
  },
  "paths": [[[30, 0], [30, 360]], [[45, 359], [45, 361]]]
}
```

Each point is [S in mm from nominal large face, material azimuth in
unwrapped degrees]. Positive azimuth is the material phase that a
positive physical shaft angle brings to the crown in the concentric
cyl-probe convention. Surface phase is included. Translation/spin
settings of viewer meshes are not printer coordinates. A separate path
is a separate stroke; seam crossings within a path stay continuous.
No inter-path joining, intersection flow compensation, or complex
solid slicing is performed.

The companion [cyl-probe repository](https://github.com/2-9-4/cyl-probe)
implements an offline diagnostic compiler and independent actual-G-code
preview: feed the exported job, fitted profile and explicit numerical
machine-envelope declaration to its `compile` command. Until hardware
and rotary planner acceptance gates are passed, the G-code records are
deliberately commented out. Do not send test output to the printer.
