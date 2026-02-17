// Color Assign — assigns a color to all cells

function registerColorAssignNode() {
  var layout = layoutNodeWithBottomInputs(1, 1);

  function ColorAssignNode() {
    addWidgetInputs(this, [
      { name: "color", type: 0, widgetType: "string", default: "#000000" },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  ColorAssignNode.title = "Color Assign";
  ColorAssignNode.min_height = layout.minHeight;
  ColorAssignNode.prototype.getConnectionPos = layout.getConnectionPos;

  ColorAssignNode.prototype.onExecute = function () {
    var color = getWidgetInputValue(this, 0);
    var cells = this.getInputData(1);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];
    for (var i = 0; i < cells.length; i++) {
      result.push({
        d: cells[i].d,
        stroke: color,
        strokeWidth: cells[i].strokeWidth
      });
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("color/ColorAssign", ColorAssignNode);
}
