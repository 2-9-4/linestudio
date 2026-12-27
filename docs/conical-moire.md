# Conical moiré and periodic surface fields

Open `examples/conical-moire.json` in the supported React editor or use
`flows/examples-conical-moire.shade.json` with the native CLI. The original
`examples/moire.json` is unchanged.

X is one full revolution in a rectangular rotary-printer domain;
Y advances from radius_start to radius_end. Noise is evaluated on the
analytic surface (r cos(theta), r sin(theta), axial_length * y/domain_height),
not interpolated from mesh vertices. Changing mesh resolution does not
change the noise. Both radii must be positive (a true apex is excluded).
Domain width zero selects the start circumference; domain height zero
selects slant length. Set domain_height to axial length for axial Y.

The mesh is an open shell with welded seam indices, not a solid. The grid
is a rectangular rotary chart, not an annular-sector sheet-metal development.
Mesh translation preserves its mapping; boolean and combine do not.
Surface Stroke Mesh wraps the deformed stroke network onto the surface.

## Nodes

- Frustum Surface / Cylinder Surface: physical dimensions, chart dimensions,
  tessellation, angular phase. Mesh, width and height outputs drive other
  nodes and SVG outputs. Frustum inputs are base_radius, taper_degrees and
  axial_length (mm). Positive taper narrows toward the end, negative widens,
  and zero makes a cylinder. The end radius is base_radius minus axial_length
  times tan(taper_degrees). Defaults: 60 mm, 2 degrees, 200 mm. Older graphs
  with two literal radii are converted to an equivalent taper when opened.
  Existing wires to the old radius input ports must be reconnected manually
  to the new base-radius and taper inputs.
- Surface Grid / Wireframe: horizontal, vertical, grid, or grid plus
  triangle diagonals. Zero columns/rows follows mesh resolution.
  No duplicate seam meridian; triangles are wireframe edges, not filled faces.
- Surface Perlin 3D: a normal ScalarField2D for Line Crackle and other field
  consumers. Scale is in physical units. phase_x is chart X offset;
  offset_3d_x/z translate the sampled noise volume. Gradient Offset also
  works, including animation. Surface Radius provides r/max(r0,r1).
- Surface Wrap X: run AFTER displacement. Splits stroke centerlines at the
  seam and wraps excess to the other side, optionally clipping Y.
  No long line across the page. Filled paths are rejected; curves are
  flattened; closed paths may become open pieces.
- Surface Stroke Width: run after wrapping. constant_physical compensates
  for the local surface metric; radius_scaled_physical targets physical width
  proportional to radius; radius_scaled_uv directly scales SVG width.
  Strength 0 disables correction; min/max factors constrain it.
  Segmented stroke widths are approximate and not variable extrusion commands.
  A printer must interpret widths or convert strokes to outlines.

The example has independent A/B frustums (59 and 57 mm base radii, both
5 degrees taper and 120 mm axial length), grids, deformation chains, rotary
toolpaths and SVG sinks. B's chart width is wired to A's automatic width
(59 mm base circumference), and both charts have a 120 mm height so the
combined SVG overlays matching angular/axial coordinates. The rotary output
still uses each surface's own physical radii. Keep chart heights matched
for the combined overlay.
Each Rotary Toolpath Output keeps its existing geometry and print settings,
and provides First layer and Other layers selections. First layer can be
both, theta rings, or axial lines. Other layers can alternate theta and axial
paths or print both. When the first layer contains both, alternation starts
with theta rings on layer 2. Anchor width adds overlapping full-theta rings
in bands at both axial ends on every layer.
New Rotary Toolpath nodes default to 5 mm bands. Set it to zero to disable the anchor bands.

Surface Grid's **Theta path** selects separate rings or one continuous spiral.
The spiral makes one turn per row interval over the full axial chart, so its
nominal axial pitch is the chart height divided by Rows. Grid and vertical
paths are otherwise unchanged. Select horizontal or grid to include theta
paths. The example uses the spiral and enables **Join connected paths** on
Rotary Toolpath Output. Surface Wrap still splits at the display seam, and
the exporter rejoins matching endpoints with unwrapped angles. Subsequent
deformation can change the local spacing. The example fades Line Crackle's
displacement at the axial edges to keep the spiral from being clipped into
separate pieces near the ends. The layer selections still apply
to the spiral as a theta path.

A long spiral needs enough declared A travel for its entire winding span.
The rotary compiler rejects a path that cannot fit the A limits. No automatic
axis rebase is performed. The spiral is clipped to the cuff boundaries when
anchor bands are enabled.

The dimensions and deformation settings are starting values, not a
calibrated printer profile. Width compensation is initially disabled.

## Build

```sh
cmake --preset native-release
cmake --build --preset native-release
ctest --test-dir build/native-release --output-on-failure
node scripts/generate_catalog.mjs build/native-release/shade
build/native-release/shade validate flows/examples-conical-moire.shade.json
build/native-release/shade render flows/examples-conical-moire.shade.json --out /tmp/conical-moire --output all
source /mnt/files/sdks/emsdk/emsdk_env.sh
./scripts/build_wasm.sh
cd web
npm ci
npm test
npm run build
```

Regenerate the checked-in catalog and rebuild both WASM variants before
using new nodes in the browser.

## Wrapped 3D preview

Surface Stroke Mesh takes the original surface mesh and final 2D stroke geometry.
It generates double-sided triangle ribbons, with bounded miter joins and butt
ends, subdivided by physical length and angle. Chart width mode maps the SVG
stroke width through the surface metric; physical width mode instead treats the
width as a target physical width. Avoid compensating twice. The example uses
chart mode and independent surfaces with 2 mm radial separation. Rotation (degrees), radial offset (mm), axial offset
(mm), color override and width scale are independent per layer. Set width scale
to zero to hide a layer. Use Combine3D and Viewer3D. The viewer supports orbit,
zoom, pan, fit and optional auto-rotate. The ribbons are preview surfaces, not
watertight printable solids or an optical simulation of real bead thickness.
The 1-million-vertex cap per stroke mesh prevents unbounded tessellation.

For a complete local rebuild from the repository root, use
`bash scripts/rebuild_web.sh`. Restart Vite afterward. The current
catalog contains 92 nodes; the runtime now reports a clear mismatch
if its node types/versions differ from the editor's catalog.

## Grid topology and seam inspection

Frustum Surface and Cylinder Surface now have a grid_pattern setting:
- grid: orthogonal rings and meridians (mesh faces are still triangles).
- triangles: adds the mesh diagonal to every rectangular cell.
- staggered_triangles: shifts alternate rings by half a cell and uses the
  two neighboring upper vertices, giving a true staggered triangular lattice.

Surface Grid pattern=surface follows the upstream primitive, including its
resolution (columns/rows=0). Explicit pattern choices remain available for
independent grids. Staggered diagonals crossing the seam are deliberately
left unwrapped until Surface Wrap X after deformation. Grid density can
make the 3D ribbon preview expensive; reduce rows/columns if needed.

Connect the primitive's mesh to SVG Output's optional surface input, and its
resolved domain_width/domain_height to the SVG width/height. All three SVG
sinks in conical-moire are wired this way. Choose Taper & repeats in the 2D
preview to show the real circumference changing with radius, three adjacent
copies, both marked seam lines, and end diameters/circumferences. Adjacent
copies are ghosted. This is a circumference-scaled trapezoidal visualization,
not an exact annular-sector development, and the exported SVG is unchanged.

3D navigation includes drag orbit, right-drag pan, wheel/pinch zoom, fit,
front/side/top/3/4 presets and explicit zoom buttons. Dragging stops auto-spin.

## Independent live 3D layers

Connect the inner frustum directly to Viewer3D's surface input and the
ribbons separately to mesh_1 and mesh_2. The legacy mesh input remains valid.
The example uses a 0.6 mm substrate inset, 75% substrate opacity, no ribbon
offsets (the independent surfaces provide the separation), and B spins
at +3 degrees/second. A is stationary. The preview colors are charcoal and
blue; SVG export colors and geometry remain unchanged.

Surface axial offset moves the ribbon along the extended taper, i.e.
changes Z by offset and radius by (radius_end-radius_start)/axial_length
* offset. Existing axial_offset remains a pure Z translation. This is a
visual placement operation, not a change to the 2D printer toolpath.

Each Viewer3D mesh has independent spin defaults and opacity defaults.
The on-screen layer controls override these locally without changing the graph,
rebuilding buffers, or sending any frame/evaluation commands to WASM. Positive
and negative speeds counter-rotate; zero holds still. Pause and reset angles
are separate from camera controls. Flat colors use unlit RGB materials with
explicit RGBA alpha parsing. Disable flat colors for lit materials. Source
restores the upstream material color(s); the local color picker overrides them.
The preview spins about the originating surface's Z axis, including translated
surfaces. Generic meshes without axis metadata rotate about world Z.

The viewer retains separate mesh exports, with port-qualified STL filenames;
preview-only rotation/opacity/color overrides are not baked into STL. The
substrate inset, as a node parameter, is reflected in the substrate STL.

## Organizing the editor graph

- Use the pencil button on any node to set a custom label and a multiline
  comment. The original node type remains visible. Clearing the label restores
  the default title.
- Ctrl/Cmd-click nodes (or Shift-drag a selection box), then choose **Group
  Selection**. A visual group is a movable frame, unrelated to Repeat Selection.
  Drag its header to move its members together; Edit changes the group label
  and comment. Add selection adds ungrouped selected nodes; Ungroup Selection
  removes selected members, while Ungroup on a frame removes the entire frame
  without deleting nodes or connections.
- Use the arrow on the frame to collapse/expand it. Collapsed groups display
  their existing external wires as named boundary ports; expand before changing
  those wires. Collapsing does not change the selected output or render graph.
- Labels, comments, memberships, frame positions (derived from member positions)
  and collapsed states are saved with the flow and support undo/redo. Each node
  belongs to at most one visual group. Repeat groups are independent.
- The conical examples use separate shell/print groups and annotated preview
  nodes. The browser saves this editor metadata; native evaluation ignores it.
