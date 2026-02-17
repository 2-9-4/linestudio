// Combine SVGs — merges multiple SVG cell arrays into one

function registerCombineSVGsNode() {
  var layout = layoutNodeWithBottomInputs(1, 4);

  function CombineSVGsNode() {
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

  CombineSVGsNode.title = "Combine SVGs";
  CombineSVGsNode.min_height = layout.minHeight;
  CombineSVGsNode.prototype.getConnectionPos = layout.getConnectionPos;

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
