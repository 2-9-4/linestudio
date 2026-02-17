// --- Global widget serialization patch ---
// LiteGraph 0.7.18's built-in serialize_widgets / widgets_values mechanism
// is unreliable. We patch both serialize and configure on LGraphNode so that
// ALL nodes with widgets get automatic save/restore — zero opt-in needed.
(function () {
  // -- Serialize: always include widgets_values when widgets exist --
  var _origSerialize = LGraphNode.prototype.serialize;
  LGraphNode.prototype.serialize = function () {
    var o = _origSerialize.call(this);
    if (this.widgets && this.widgets.length) {
      o.widgets_values = [];
      for (var i = 0; i < this.widgets.length; i++) {
        o.widgets_values[i] = this.widgets[i] ? this.widgets[i].value : null;
      }
    }
    return o;
  };

  // -- Configure: always restore widgets_values after the original configure --
  var _origConfigure = LGraphNode.prototype.configure;
  LGraphNode.prototype.configure = function (info) {
    _origConfigure.call(this, info);
    if (info.widgets_values && this.widgets) {
      for (var i = 0; i < info.widgets_values.length; i++) {
        if (this.widgets[i]) {
          this.widgets[i].value = info.widgets_values[i];
        }
      }
    }
  };
})();

// Helper to add widget-aligned inputs to a node.
// Each entry in `defs` is { name, type, widgetType, default, options? }
// Adds both an input slot and a widget per entry, with widgets_up so they share rows.
// Use getWidgetValue(index) in onExecute to read input-or-widget.

function addWidgetInputs(node, defs) {
  for (var i = 0; i < defs.length; i++) {
    var d = defs[i];
    node.addInput(d.name, d.type);
    var options = d.options || {};

    // For number widgets: remove max constraint to allow unlimited input
    // (LiteGraph clamps at max before we can intercept)
    if (d.widgetType === "number" && options.max != null) {
      var origMax = options.max;
      options._origMax = origMax; // Keep original for reference
      delete options.max;        // Remove the hard clamp
    }

    node.addWidget(d.widgetType, d.name, d.default, function () {}, options);
  }
  node.widgets_up = true;
  node._widgetInputCount = defs.length;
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

// Helper for nodes with widget inputs followed by non-widget inputs at the bottom.
// Returns { getConnectionPos, recommendedSize }
// numWidgets = number of widget inputs (added via addWidgetInputs)
// numNonWidgetInputsAfter = number of non-widget inputs placed below widgets
// This ensures widget dots align with sliders and bottom inputs don't overlap.
function layoutNodeWithBottomInputs(numWidgets, numNonWidgetInputsAfter) {
  var H = LiteGraph.NODE_WIDGET_HEIGHT; // 20
  var gap = 4;
  var widgetSpacing = H + gap;  // 24px per widget row

  // Calculate where widgets end (they start at y=2)
  var widgetsEndY = 2 + numWidgets * widgetSpacing;  // Roughly 2 + 72 = 74 for 3 widgets

  // Non-widget inputs start after widgets + padding
  var bottomInputsStartY = widgetsEndY + 15;  // 15px padding after widgets
  var bottomInputSpacing = 25;  // px between input slot dots

  // Calculate total height needed
  var bottomInputsEndY = bottomInputsStartY + (numNonWidgetInputsAfter - 1) * bottomInputSpacing;
  var recommendedHeight = Math.max(150, bottomInputsEndY + 15);  // +15 for bottom margin

  // Build getConnectionPos function
  var getPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);

    if (is_input) {
      if (slot < numWidgets) {
        // Widget-aligned inputs: align with widget row centers
        var widgetIndex = slot;
        var widgetY = 2 + widgetIndex * widgetSpacing + H * 0.5;  // Center of widget row
        out[0] = this.pos[0];
        out[1] = this.pos[1] + widgetY;
        return out;
      }

      // Non-widget inputs at bottom: calculate from top-down
      var nonWidgetIndex = slot - numWidgets;
      var inputY = bottomInputsStartY + nonWidgetIndex * bottomInputSpacing;
      out[0] = this.pos[0];
      out[1] = this.pos[1] + inputY;
      return out;
    }

    // Outputs on right side
    var numOutputs = this.outputs ? this.outputs.length : 1;
    if (numOutputs === 1) {
      out[0] = this.pos[0] + this.size[0];
      out[1] = this.pos[1] + this.size[1] - 10;
    } else {
      var spacing = this.size[1] / (numOutputs + 1);
      out[0] = this.pos[0] + this.size[0];
      out[1] = this.pos[1] + spacing * (slot + 1);
    }
    return out;
  };

  return {
    getConnectionPos: getPos,
    recommendedSize: [210, recommendedHeight]
  };
}
