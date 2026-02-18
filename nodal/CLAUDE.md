# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Shade/Nodal is a visual dataflow editor for procedurally generating SVG graphics. Built on LiteGraph.js 0.7.18 with vanilla JS — no build step, no bundler, no package.json. Serve statically or open `index.html` directly.

## Architecture

Three layers, all vanilla JS:

- **UI**: LiteGraph canvas + custom node search panel (Shift+A). App bootstrap in `js/app.js`.
- **Nodes** (`js/nodes/`): Custom LiteGraph node types (registered via `LiteGraph.registerNodeType`). Each node file exports a register function called from `app.js`.
- **Engine** (`js/engine/`): SVG string builders (`svg_builder.js`), voronoi/noise algorithms (`voronoi.js`), and shared node infrastructure (`node_helpers.js`).

## Data Flow Convention

**Nodes pass cell objects directly between each other.** This is the core interoperability rule:

- **Generate nodes** create cell objects: `{ d, stroke, strokeWidth }`  (SVG path data + styling).
- **Deform/Color nodes** transform cell objects in-place and pass them forward.
- **SVG Output** formats cell objects to SVG strings `<g><path.../></g>` at the very end.
- **Gradient nodes** pass `{tone(x, y)}` objects — separate pipeline, consumed by generate nodes.

### Cell object format

All geometry nodes work with cell object arrays:

```js
[
  { d: "M x y L x y ... Z", stroke: "#000", strokeWidth: "0.5" },
  ...
]
```

Where `d` is SVG path data. Use `Voronoi.parsePathPoints(d)` to extract coordinates if needed.

**Helper functions:**
- `Voronoi.buildCellSvg(cells)` → formats cell array to SVG `<g>` string
- `Voronoi.parsePathPoints(d)` → extracts coordinate array from path data `d`
- `Voronoi.polygonPath(points)` → creates SVG path data `d` from coordinate array

## Adding New Nodes

### Quick Start: Generate Node (Produces cells)

```js
function registerMyGenerateNode() {
  function MyNode() {
    addWidgetInputs(this, [
      { name: "count", type: 0, widgetType: "number", default: 10, options: { min: 1, max: 100, step: 1 } },
      { name: "size", type: 0, widgetType: "number", default: 20, options: { min: 1, max: 200, step: 1 } },
    ]);
    this.addOutput("svg_element", 0);
    this.size = [210, 100];
  }
  MyNode.title = "My Generator";
  MyNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };
  MyNode.prototype.onExecute = function () {
    var count = getWidgetInputValue(this, 0);
    var size = getWidgetInputValue(this, 1);
    var cells = [];
    for (var i = 0; i < count; i++) {
      cells.push({
        d: Voronoi.polygonPath([[0,0], [size,0], [size,size], [0,size]]),
        stroke: "#000",
        strokeWidth: "1"
      });
    }
    this.setOutputData(0, cells);
  };
  LiteGraph.registerNodeType("generate/MyGenerator", MyNode);
}
```

### Quick Start: Transform Node (Takes cells, returns cells)

```js
function registerMyTransformNode() {
  var layout = layoutNodeWithBottomInputs(1, 1);  // 1 widget input, 1 non-widget input

  function MyNode() {
    addWidgetInputs(this, [
      { name: "intensity", type: 0, widgetType: "number", default: 0.5, options: { min: 0, max: 1, step: 0.05 } },
    ]);
    this.addInput("cells", 0);  // Non-widget input
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }
  MyNode.title = "My Transform";
  MyNode.min_height = layout.minHeight;
  MyNode.prototype.getConnectionPos = layout.getConnectionPos;
  MyNode.prototype.onExecute = function () {
    var intensity = getWidgetInputValue(this, 0);
    var cells = this.getInputData(1);  // Slot 1 (after 1 widget input)
    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }
    var result = [];
    for (var i = 0; i < cells.length; i++) {
      var pts = Voronoi.parsePathPoints(cells[i].d);  // Get coordinates from path
      // Modify points...
      var newD = Voronoi.polygonPath(pts);  // Create new path
      result.push({ d: newD, stroke: cells[i].stroke, strokeWidth: cells[i].strokeWidth });
    }
    this.setOutputData(0, result);
  };
  LiteGraph.registerNodeType("deform/MyTransform", MyNode);
}
```

### Quick Start: Merge Node (Takes multiple cells, returns combined)

```js
function registerMyMergeNode() {
  var layout = layoutNodeWithBottomInputs(1, 4);  // 1 widget input, 4 non-widget inputs

  function MyNode() {
    addWidgetInputs(this, [
      { name: "count", type: 0, widgetType: "number", default: 2, options: { min: 2, max: 4, step: 1 } },
    ]);
    this.addInput("svg_1", 0);
    this.addInput("svg_2", 0);
    this.addInput("svg_3", 0);
    this.addInput("svg_4", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }
  MyNode.title = "My Merge";
  MyNode.min_height = layout.minHeight;
  MyNode.prototype.getConnectionPos = layout.getConnectionPos;
  MyNode.prototype.onExecute = function () {
    var count = Math.max(2, Math.min(4, Math.round(getWidgetInputValue(this, 0))));
    var result = [];
    for (var i = 1; i <= count; i++) {
      var cells = this.getInputData(i);
      if (cells && Array.isArray(cells)) {
        for (var j = 0; j < cells.length; j++) {
          result.push(cells[j]);
        }
      }
    }
    this.setOutputData(0, result);
  };
  LiteGraph.registerNodeType("util/MyMerge", MyNode);
}
```

### Quick Start: Node with Widgets + Multiple Bottom Inputs

For nodes with widget inputs followed by non-widget inputs at the bottom (e.g., LineCrackle), use `layoutNodeWithBottomInputs()`:

```js
function registerMyBottomInputNode() {
  var layout = layoutNodeWithBottomInputs(2, 3);  // 2 widget inputs, 3 non-widget inputs

  function MyNode() {
    addWidgetInputs(this, [
      { name: "intensity", type: 0, widgetType: "number", default: 0.5, options: { min: 0, max: 1, step: 0.05 } },
      { name: "factor",    type: 0, widgetType: "number", default: 1.0, options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    this.addInput("cells", 0);
    this.addInput("gradient1", 0);
    this.addInput("gradient2", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }
  MyNode.title = "My Bottom Input Node";
  MyNode.min_height = layout.minHeight;  // Prevents resize compression
  MyNode.prototype.getConnectionPos = layout.getConnectionPos;
  MyNode.prototype.onExecute = function () {
    var intensity = getWidgetInputValue(this, 0);
    var factor = getWidgetInputValue(this, 1);
    var cells = this.getInputData(2);        // Slot 2 (after 2 widgets)
    var grad1 = this.getInputData(3);        // Slot 3
    var grad2 = this.getInputData(4);        // Slot 4
    // Process...
    this.setOutputData(0, cells);
  };
  LiteGraph.registerNodeType("deform/MyBottomInputNode", MyNode);
}
```

### Integration Steps (same for all nodes)

1. Create `js/nodes/my_node.js` with either template above
2. Add `<script src="js/nodes/my_node.js?t=TIMESTAMP">` in `index.html` (before `app.js`, after other engine scripts)
3. Call `registerMyNode()` in `js/app.js` during the registration phase (around line 8-22)
4. Update `TIMESTAMP` in all `index.html` script tags to force browser cache refresh

### Available Helpers

**From `node_helpers.js`:**
- `addWidgetInputs(node, defs)` — Add widget + input slot pairs
- `getWidgetInputValue(node, index)` — Read connected input or fallback to widget
- `widgetInputConnectionPos(node, is_input, slot, out, numNonWidgetInputs)` — Position input/output dots (for non-widget inputs BEFORE widgets)
- `layoutNodeWithBottomInputs(numWidgetInputs, numNonWidgetInputs, extraWidgetRows)` — Returns `{ getConnectionPos, minHeight }` for nodes with widget inputs + non-widget inputs at bottom. The `extraWidgetRows` param (default 0) accounts for standalone combo/toggle widgets. Set `NodeClass.min_height = layout.minHeight` to prevent resize compression.

**From `Voronoi` (geometric algorithms):**
- `Voronoi.parsePathPoints(d)` — Extract `[[x,y], ...]` from SVG path data
- `Voronoi.polygonPath(points)` — Create SVG path data from `[[x,y], ...]`
- `Voronoi.buildCellSvg(cells)` — Format cell array to `<g>` SVG (used by SVG Output)
- `Voronoi.clamp(v, lo, hi)` — Clamp a value between lo and hi

### Common Implementation Patterns

#### Gradient Input with Fallback

When a node accepts an optional gradient input, provide a fallback gradient object that returns a constant tone:

```js
var gradient = this.getInputData(slotIndex);
if (!gradient) {
  gradient = { tone: function () { return 0.5; } };
}
// Use gradient.tone(x, y) to sample
var tone = Voronoi.clamp(gradient.tone(cx, cy), 0, 1);
```

#### Centroid Computation

For point arrays (polygons):

```js
function computeCentroid(points) {
  if (!points || points.length === 0) return [0, 0];
  var cx = 0, cy = 0;
  for (var i = 0; i < points.length; i++) {
    cx += points[i][0];
    cy += points[i][1];
  }
  return [cx / points.length, cy / points.length];
}
```

#### Midpoint Computation

```js
function midpoint(a, b) {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}
```

#### Point Rotation (Around Center)

```js
function rotatePoint(pt, cx, cy, angleRad) {
  var cos = Math.cos(angleRad);
  var sin = Math.sin(angleRad);
  var dx = pt[0] - cx;
  var dy = pt[1] - cy;
  return [
    cx + dx * cos - dy * sin,
    cy + dx * sin + dy * cos
  ];
}
```

#### SVG Path String from Points

For closed polygons (use `.toFixed(2)` for readable coordinates):

```js
function polygonPath(points) {
  if (points.length < 2) return "";
  var d = "M" + points[0][0].toFixed(2) + "," + points[0][1].toFixed(2);
  for (var i = 1; i < points.length; i++) {
    d += "L" + points[i][0].toFixed(2) + "," + points[i][1].toFixed(2);
  }
  return d + "Z";  // Close path
}
```

For open lines (no Z at end):

```js
function linePath(a, b) {
  return "M " + a[0].toFixed(2) + " " + a[1].toFixed(2) +
         " L " + b[0].toFixed(2) + " " + b[1].toFixed(2);
}
```

#### Recursive Algorithms

Structure recursive functions to:
1. Compute properties (centroid, gradient tone, etc.)
2. Decide termination (if `level >= targetLevel`, emit cell and return)
3. Otherwise, divide/recurse (compute sub-elements, recurse on each)

Example (triangle subdivision):

```js
function subdivide(a, b, c, level, maxLevel, gradient, cells, stroke, sw) {
  var centroid = computeCentroid([a, b, c]);
  var tone = Voronoi.clamp(gradient.tone(centroid[0], centroid[1]), 0, 1);
  var targetLevel = Math.round(tone * maxLevel);

  if (level >= targetLevel) {
    cells.push({ d: trianglePath(a, b, c), stroke: stroke, strokeWidth: String(sw) });
  } else {
    var ab = midpoint(a, b);
    var bc = midpoint(b, c);
    var ca = midpoint(c, a);
    subdivide(a, ab, ca, level + 1, maxLevel, gradient, cells, stroke, sw);
    subdivide(ab, b, bc, level + 1, maxLevel, gradient, cells, stroke, sw);
    subdivide(ca, bc, c, level + 1, maxLevel, gradient, cells, stroke, sw);
    subdivide(ab, bc, ca, level + 1, maxLevel, gradient, cells, stroke, sw);
  }
}
```

### Key Conventions

- **Always return arrays**: Even empty cells should be `[]`, not `null` or `""`
- **Preserve properties**: When copying cells, always copy `stroke` and `strokeWidth`
- **Widget values serialize automatically** — no `onConfigure` hook needed
- **Use type 0 for all slots** — universal type renders connection dots
- **Position non-widget inputs at bottom** — add them after `addWidgetInputs()` and adjust `getConnectionPos`

## Node Categories

Nodes are organized by semantic function. When adding a new node, place it in the appropriate category or create a new one if needed.

### Existing Categories

- **`generate/*`**: Produce cell object arrays from scratch
  - `VoronoiFracture`: Samples sites, computes Voronoi cells
  - `SquareGrid`, `HexGrid`, `TriSubdiv`: Regular tilings (square, hex, equilateral triangle)
  - `Line`, `Spiral`: Line primitives
  - `CirclePacking`: Largest-fit sphere packing algorithm

- **`deform/*`**: Transform cell geometry in-place
  - `LineCrackle`: Jitters edges based on amplitude gradient + noise texture gradient
  - `Smooth`: Catmull-Rom spline smoothing
  - `ClipBoundary`: Clips cells to rectangular or circular region
  - `HatchFill`: Fills closed polygons with hatch lines (gradient-controlled angle/spacing)
  - `Rotate`, `Fisheye`: Spatial transformations
  - `Meandering`: Adds meandering to edges based on gradients

- **`attribute/*`**: Extract per-cell numeric properties (cells in, parallel number array out)
  - `Area`: Absolute polygon area via shoelace formula
  - `Perimeter`: Total edge length
  - `PointCount`: Number of vertices in each cell's path

- **`color/*`**: Modify cell appearance (stroke/fill)
  - `CellColors`: Assigns random palette colors to cells
  - `BucketColors`: Assigns palette colors by histogram bucket index

- **`gradient/*`**: Produce/modify gradient objects `{tone(x,y)}`
  - `Linear`, `Radial`: Base gradients
  - `PerlinNoise`: FBM Perlin noise texture (seed, noise_scale, octaves, persistence, lacunarity)
  - `Gamma`, `Invert`, `Sine`: Gradient modifiers
  - `Preview`: Visualizes gradient field

- **`svg/*`**: I/O and final output
  - `SVGOutput`: Accepts cell objects OR SVG strings, renders preview, exports SVG

- **`util/*`**: Utility/merge operations
  - `CombineSVGs`: Merges 2-4 cell arrays into one output
  - `Histogram`: Bins cells into N buckets by attribute values, outputs `{cells, buckets, numBuckets}`
  - `BucketFilter`: Keeps only cells in a specified bucket range

### Creating New Categories

Create a new category when you have multiple nodes that share:
- A common input/output type (e.g., "mesh/*" for nodes working with polygonal meshes)
- A semantic purpose (e.g., "filter/*" for nodes that reduce/select cells)
- A clear separation from existing categories

Register new nodes using the pattern: `LiteGraph.registerNodeType("category/NodeName", NodeClass)`

## LiteGraph 0.7.18 Reference

Cached source at `.cache/litegraph-0.7.18.js` (34k lines). Read this instead of curling from CDN.

Key internals for custom node positioning:
- `getConnectionPos` returns absolute coords; rendering subtracts `node.pos` before drawing.
- `node.pos` is the top-left of the node **body** (title extends upward at negative Y).
- With `widgets_up = true`, widgets draw starting at y=4 inside the body, each row 24px apart (H=20 + gap=4).
- Constants: `NODE_TITLE_HEIGHT=30`, `NODE_SLOT_HEIGHT=20`, `NODE_WIDGET_HEIGHT=20`.

## Script Load Order

Order in `index.html` matters (no modules):
1. LiteGraph (CDN)
2. `js/engine/svg_builder.js`
3. `js/engine/cell_helpers.js`
4. `js/engine/voronoi.js` (depends on cell_helpers)
5. `js/engine/widget_drag.js`
6. `js/engine/node_helpers.js`
7. `js/nodes/*.js` (all node files — order doesn't matter)
8. `js/node_search.js`
9. `js/app.js` (bootstrap — must be last)

**Important:** When adding a new node file, insert it in step 7 and update the timestamp on all `<script>` tags to bust browser cache.
