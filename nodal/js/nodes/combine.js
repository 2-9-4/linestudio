// Combine SVGs — merges multiple SVG cell arrays into one

function registerCombineSVGsNode() {
  function CombineSVGsNode() {
    // Add up to 4 cell inputs (configurable count)
    addWidgetInputs(this, [
      { name: "count", type: 0, widgetType: "number", default: 2, options: { min: 2, max: 4, step: 1 } },
    ]);

    this.addInput("svg_1", 0);
    this.addInput("svg_2", 0);
    this.addInput("svg_3", 0);
    this.addInput("svg_4", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, 140];
  }

  CombineSVGsNode.title = "Combine SVGs";

  CombineSVGsNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    if (is_input && slot >= 1) {
      // Position cell inputs below widgets
      out[0] = this.pos[0];
      out[1] = this.pos[1] + 25 + (slot - 1) * 20;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out, 4);
  };

  CombineSVGsNode.prototype.onExecute = function () {
    var count = Math.max(2, Math.min(4, Math.round(getWidgetInputValue(this, 0))));
    var result = [];

    // Combine all requested cell inputs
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

  LiteGraph.registerNodeType("util/CombineSVGs", CombineSVGsNode);
}
