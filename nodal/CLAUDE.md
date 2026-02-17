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

**All vector/geometry nodes must pass SVG strings between each other.** This is the core interoperability rule:

- Nodes that produce geometry output SVG element strings (e.g. `<g>`, `<path>`, `<line>`).
- Nodes that transform geometry (Cell Colors, Crackle, etc.) parse incoming SVG, modify it, and output new SVG.
- Any node's output can plug directly into SVG Output or into another transform node.
- **Never use custom JS objects as the data type between vector nodes.** SVG is the universal interchange format.

The only exception is **gradient objects** — these carry a `tone(x, y)` function and flow through a separate gradient pipeline (`gradient/*` nodes). They are not SVG; they are configuration data consumed by nodes that need spatial intensity information.

### SVG cell format

Nodes that operate on collections of shapes (voronoi cells, etc.) use a `<g>` containing `<path>` elements with per-path attributes:

```svg
<g fill="none" stroke-linejoin="round">
  <path d="M x y L x y ... Z" stroke="#000" stroke-width="0.5"/>
  ...
</g>
```

Use `Voronoi.parseCellSvg(str)` to extract `{d, stroke, strokeWidth, points}` arrays and `Voronoi.buildCellSvg(cells)` to reassemble.

## Adding New Nodes

Use the helpers in `js/engine/node_helpers.js`:

```js
function registerMyNode() {
  function MyNode() {
    addWidgetInputs(this, [
      { name: "param", type: 0, widgetType: "number", default: 10, options: { min: 0, max: 100 } },
    ]);
    this.addOutput("svg_element", 0);
    this.size = [210, 80];
  }
  MyNode.title = "My Node";
  MyNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };
  MyNode.prototype.onExecute = function () {
    var param = getWidgetInputValue(this, 0);
    this.setOutputData(0, someSvgHelper(param));
  };
  LiteGraph.registerNodeType("svg/MyNode", MyNode);
}
```

Then: add `<script src="js/nodes/my_node.js">` in `index.html` (before `app.js`), and call `registerMyNode()` in `app.js`.

Key conventions:
- Input slot type must be `0` (universal type) for connection dots to render.
- `addWidgetInputs` sets `widgets_up = true` and pairs each input slot with a widget. Connection dots align to widget rows via `widgetInputConnectionPos`.
- For nodes with non-widget inputs (like SVG or gradient connections), add those *after* `addWidgetInputs`. They render at the bottom of the node. Handle positioning in `getConnectionPos` with custom slot logic for those trailing slots.
- `getWidgetInputValue(node, slotIndex)` reads connected input or falls back to widget value.

## Node Categories

- **`gradient/*`**: Produce/modify gradient objects (`{tone(x,y)}`) — Linear, Radial, Gamma, Invert.
- **`voronoi/*`**: Fracture (generates cell SVG), CellColors (recolors paths), Crackle (jitters edges). All take/produce SVG strings.
- **`svg/*`**: Line (basic primitives), SVGOutput (final assembly + preview).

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
3. `js/engine/voronoi.js`
4. `js/engine/node_helpers.js`
5. `js/nodes/*.js`
6. `js/node_search.js`
7. `js/app.js` (bootstrap — must be last)
