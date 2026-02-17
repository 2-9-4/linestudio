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
  function MyNode() {
    addWidgetInputs(this, [
      { name: "intensity", type: 0, widgetType: "number", default: 0.5, options: { min: 0, max: 1, step: 0.05 } },
    ]);
    this.addInput("cells", 0);  // Non-widget input
    this.addOutput("svg_element", 0);
    this.size = [210, 80];
  }
  MyNode.title = "My Transform";
  MyNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out, 1);  // 1 = one non-widget input
  };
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
  function MyNode() {
    addWidgetInputs(this, [
      { name: "count", type: 0, widgetType: "number", default: 2, options: { min: 2, max: 4, step: 1 } },
    ]);
    // Add multiple cell inputs
    this.addInput("svg_1", 0);
    this.addInput("svg_2", 0);
    this.addInput("svg_3", 0);
    this.addInput("svg_4", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, 140];
  }
  MyNode.title = "My Merge";
  MyNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    if (is_input && slot >= 1) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + 25 + (slot - 1) * 20;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out, 4);  // 4 = four non-widget inputs
  };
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
  function MyNode() {
    addWidgetInputs(this, [
      { name: "intensity", type: 0, widgetType: "number", default: 0.5, options: { min: 0, max: 1, step: 0.05 } },
      { name: "factor",    type: 0, widgetType: "number", default: 1.0, options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    // Non-widget inputs below widgets
    this.addInput("cells", 0);
    this.addInput("gradient1", 0);
    this.addInput("gradient2", 0);
    this.addOutput("svg_element", 0);

    // Use layout helper — automatically calculates node size + positioning
    var layout = layoutNodeWithBottomInputs(2, 3);  // 2 widgets, 3 non-widget inputs
    this.size = layout.recommendedSize;
    this._layoutGetConnectionPos = layout.getConnectionPos;
  }
  MyNode.title = "My Bottom Input Node";
  MyNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return this._layoutGetConnectionPos.call(this, is_input, slot, out);
  };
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
- `layoutNodeWithBottomInputs(numWidgets, numNonWidgetInputsAfter)` — Returns `{ getConnectionPos, recommendedSize }` for nodes with widget inputs + non-widget inputs at bottom. Automatically calculates proper spacing to prevent overlap.

**From `Voronoi` (geometric algorithms):**
- `Voronoi.parsePathPoints(d)` — Extract `[[x,y], ...]` from SVG path data
- `Voronoi.polygonPath(points)` — Create SVG path data from `[[x,y], ...]`
- `Voronoi.buildCellSvg(cells)` — Format cell array to `<g>` SVG (used by SVG Output)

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
  - `SquareGrid`, `HexGrid`: Regular tilings
  - `Line`: Single line primitive

- **`deform/*`**: Transform cell geometry in-place
  - `LineCrackle`: Jitters edges based on amplitude gradient + noise texture gradient
  - `Smooth`: Catmull-Rom spline smoothing
  - `ClipBoundary`: Clips cells to rectangular or circular region

- **`color/*`**: Modify cell appearance (stroke/fill)
  - `CellColors`: Assigns random palette colors to cells

- **`gradient/*`**: Produce/modify gradient objects `{tone(x,y)}`
  - `Linear`, `Radial`: Base gradients
  - `PerlinNoise`: FBM Perlin noise texture (seed, noise_scale, octaves, persistence, lacunarity)
  - `Gamma`, `Invert`, `Sine`: Gradient modifiers
  - `Preview`: Visualizes gradient field

- **`svg/*`**: I/O and final output
  - `SVGOutput`: Accepts cell objects OR SVG strings, renders preview, exports SVG

- **`util/*`**: Utility/merge operations
  - `CombineSVGs`: Merges 2-4 cell arrays into one output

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
