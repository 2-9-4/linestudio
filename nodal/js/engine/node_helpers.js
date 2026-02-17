// Helper to add widget-aligned inputs to a node.
// Each entry in `defs` is { name, type, widgetType, default, options? }
// Adds both an input slot and a widget per entry, with widgets_up so they share rows.
// Use getWidgetValue(index) in onExecute to read input-or-widget.

function addWidgetInputs(node, defs) {
  for (var i = 0; i < defs.length; i++) {
    var d = defs[i];
    node.addInput(d.name, d.type);
    node.addWidget(d.widgetType, d.name, d.default, function () {}, d.options || {});
  }
  node.widgets_up = true;
  node._widgetInputCount = defs.length;
  node.serialize_widgets = true;
}

// Read value: use connected input if present, otherwise fall back to widget.
// inputIndex = the input slot index, extraInputs = non-widget inputs before widget inputs (default 0)
function getWidgetInputValue(node, inputIndex, extraInputs) {
  extraInputs = extraInputs || 0;
  var v = node.getInputData(inputIndex);
  return v != null ? v : node.widgets[inputIndex - extraInputs].value;
}

// Shared getConnectionPos for nodes using addWidgetInputs.
// Call this from your node's prototype.getConnectionPos.
// extraInputs = number of non-widget inputs before the widget inputs (default 0)
// extraOutputs = number of outputs (positions them evenly on the right side)
function widgetInputConnectionPos(node, is_input, slot, out, extraInputs) {
  out = out || new Float32Array(2);
  extraInputs = extraInputs || 0;
  var H = LiteGraph.NODE_WIDGET_HEIGHT; // 20
  var gap = 4;

  if (is_input) {
    if (slot < extraInputs) {
      // Non-widget inputs go above widgets
      out[0] = node.pos[0];
      out[1] = node.pos[1] + LiteGraph.NODE_TITLE_HEIGHT + 10 + slot * (H + gap);
      return out;
    }
    // Widget-aligned inputs
    var widgetIndex = slot - extraInputs;
    var widgetY = 2 + widgetIndex * (H + gap) + H * 0.5;
    out[0] = node.pos[0];
    out[1] = node.pos[1] + widgetY;
    return out;
  }

  // Outputs — distribute on right side
  var numOutputs = node.outputs ? node.outputs.length : 1;
  if (numOutputs === 1) {
    out[0] = node.pos[0] + node.size[0];
    out[1] = node.pos[1] + node.size[1] - 10;
  } else {
    var spacing = node.size[1] / (numOutputs + 1);
    out[0] = node.pos[0] + node.size[0];
    out[1] = node.pos[1] + spacing * (slot + 1);
  }
  return out;
}
