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

  // -- Configure: restore widgets_values + enforce minimum size after load --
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
    // Enforce min_height so stale saved sizes get corrected on load
    var minH = this.constructor.min_height;
    if (minH && this.size[1] < minH) {
      this.size[1] = minH;
    }
  };
})();

// --- Graph data validation: sanitize before loading ---
// Removes connections to non-existent slots and handles structural mismatches.
function sanitizeGraphData(data) {
  if (!data || !data.nodes || !data.links) {
    return data;
  }

  // Build a map of node IDs to their actual input/output counts
  var nodeStructure = {};
  for (var i = 0; i < data.nodes.length; i++) {
    var nodeData = data.nodes[i];
    var nodeType = nodeData.type;
    var NodeClass = LiteGraph.registered_node_types[nodeType];

    if (!NodeClass) {
      console.warn("Unknown node type during validation: " + nodeType + " (id: " + nodeData.id + ")");
      continue;
    }

    // Create a temporary instance to check its structure
    var tempNode = new NodeClass();
    var numInputs = tempNode.inputs ? tempNode.inputs.length : 0;
    var numOutputs = tempNode.outputs ? tempNode.outputs.length : 0;
    var numWidgets = tempNode.widgets ? tempNode.widgets.length : 0;

    nodeStructure[nodeData.id] = {
      numInputs: numInputs,
      numOutputs: numOutputs,
      numWidgets: numWidgets,
      type: nodeType
    };
  }

  // Validate and filter links
  var validLinks = [];
  var removedLinks = [];

  if (data.links) {
    for (var i = 0; i < data.links.length; i++) {
      var link = data.links[i];
      if (!link) continue;

      var srcNodeId = link[1];      // source node ID
      var srcSlot = link[2];        // source slot (output)
      var dstNodeId = link[3];      // destination node ID
      var dstSlot = link[4];        // destination slot (input)

      var srcStructure = nodeStructure[srcNodeId];
      var dstStructure = nodeStructure[dstNodeId];

      // Check if both nodes exist and slots are valid
      var isValid = true;
      var reason = "";

      if (!srcStructure) {
        isValid = false;
        reason = "source node not found";
      } else if (srcSlot >= srcStructure.numOutputs) {
        isValid = false;
        reason = "source slot " + srcSlot + " >= numOutputs " + srcStructure.numOutputs;
      } else if (!dstStructure) {
        isValid = false;
        reason = "destination node not found";
      } else if (dstSlot >= dstStructure.numInputs) {
        isValid = false;
        reason = "destination slot " + dstSlot + " >= numInputs " + dstStructure.numInputs;
      }

      if (isValid) {
        validLinks.push(link);
      } else {
        removedLinks.push({
          link: link,
          reason: reason
        });
      }
    }

    if (removedLinks.length > 0) {
      console.warn("Removed " + removedLinks.length + " invalid links due to structural changes:");
      for (var i = 0; i < removedLinks.length; i++) {
        console.warn("  Link [" + removedLinks[i].link.join(", ") + "]: " + removedLinks[i].reason);
      }
      data.links = validLinks;
    }
  }

  // Clean up node data: remove widgets_values entries that no longer exist
  for (var i = 0; i < data.nodes.length; i++) {
    var nodeData = data.nodes[i];
    var structure = nodeStructure[nodeData.id];

    if (structure && nodeData.widgets_values) {
      if (nodeData.widgets_values.length > structure.numWidgets) {
        console.warn("Node " + nodeData.id + " (" + nodeData.type + ") has " +
                     nodeData.widgets_values.length + " widget values but only " +
                     structure.numWidgets + " widgets. Trimming extra values.");
        nodeData.widgets_values = nodeData.widgets_values.slice(0, structure.numWidgets);
      }
    }
  }

  return data;
}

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
// Returns { getConnectionPos, minHeight }
//
// numWidgetInputs      = number of widget inputs (from addWidgetInputs — each has an input slot)
// numNonWidgetInputs   = number of non-widget inputs placed below all widgets
// extraWidgetRows      = number of standalone widgets without input slots (combos, toggles, etc.)
//
// Usage pattern (layout computed OUTSIDE constructor so min_height can be set on class):
//   var layout = layoutNodeWithBottomInputs(2, 2, 1);
//   function MyNode() { ...; this.size = [210, layout.minHeight]; }
//   MyNode.min_height = layout.minHeight;
//   MyNode.prototype.getConnectionPos = layout.getConnectionPos;
function layoutNodeWithBottomInputs(numWidgetInputs, numNonWidgetInputs, extraWidgetRows) {
  extraWidgetRows = extraWidgetRows || 0;
  var H = LiteGraph.NODE_WIDGET_HEIGHT; // 20
  var gap = 4;
  var widgetSpacing = H + gap;  // 24px per widget row

  // Total visual widget rows = input-widgets + standalone widgets (combos, toggles)
  var totalWidgetRows = numWidgetInputs + extraWidgetRows;

  // Calculate where all widgets end (they start at y=2 inside the node body)
  var widgetsEndY = 2 + totalWidgetRows * widgetSpacing;

  // Non-widget inputs start after all widget rows + padding
  var bottomInputsStartY = widgetsEndY + 15;
  var bottomInputSpacing = 25;

  // Calculate minimum height needed to fit everything
  var bottomInputsEndY = bottomInputsStartY + Math.max(0, numNonWidgetInputs - 1) * bottomInputSpacing;
  var minHeight = bottomInputsEndY + 15;  // +15 for bottom margin

  // Build getConnectionPos function (assign directly to prototype)
  var getPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);

    if (is_input) {
      if (slot < numWidgetInputs) {
        // Widget-aligned inputs: align with widget row centers
        var widgetY = 2 + slot * widgetSpacing + H * 0.5;
        out[0] = this.pos[0];
        out[1] = this.pos[1] + widgetY;
        return out;
      }

      // Non-widget inputs at bottom: positioned after all widget rows
      var nonWidgetIndex = slot - numWidgetInputs;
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
    minHeight: minHeight
  };
}
