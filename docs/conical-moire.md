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
3D Viewer displays the substrate, not the deformed stroke network.

## Nodes

- Frustum Surface / Cylinder Surface: physical dimensions, chart dimensions,
  tessellation, angular phase. Mesh, width and height outputs drive other
  nodes and SVG outputs. Defaults: 60 mm to about 53.016 mm over 200 mm
  axial length (2-degree half angle).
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

The example has A/B and combined SVG sinks and a substrate viewer.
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
