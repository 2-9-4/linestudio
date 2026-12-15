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
