# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Shade/Nodal is a visual dataflow editor for procedurally generating SVG graphics. Built on LiteGraph.js 0.7.18 with vanilla JS — no build step, no bundler, no package.json. Serve statically or open `index.html` directly.

## Architecture

Three layers, all vanilla JS:

- **UI**: LiteGraph canvas + custom node search panel (Shift+A). App bootstrap in `js/app.js`.
- **Nodes** (`js/nodes/`): Custom LiteGraph node types (registered via `LiteGraph.registerNodeType`). Each node file exports a register function called from `app.js`.
- **Engine** (`js/engine/`): SVG string builders (`svg_builder.js`) and shared node infrastructure (`node_helpers.js`).

Data flows through the graph as SVG element strings. The `svg/SVGOutput` node assembles them into a full SVG document and renders to the preview panel.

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
- For nodes with non-widget inputs (like SVG Output's `elements`), add those *after* `addWidgetInputs` and handle positioning in `getConnectionPos` with custom slot logic.
- `getWidgetInputValue(node, slotIndex, extraInputs)` reads connected input or falls back to widget. `extraInputs` is the offset when non-widget inputs precede widget inputs.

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
3. `js/engine/node_helpers.js`
4. `js/nodes/*.js`
5. `js/node_search.js`
6. `js/app.js` (bootstrap — must be last)
