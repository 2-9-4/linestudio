// Meandering Fill — rectilinear fill pattern (like 3D printer infill)

function registerMeanderingFillNode() {
  function MeanderingFillNode() {
    addWidgetInputs(this, [
      { name: "width",        type: 0, widgetType: "number", default: 300,       options: { min: 10, max: 4000, step: 10 } },
      { name: "height",       type: 0, widgetType: "number", default: 300,       options: { min: 10, max: 4000, step: 10 } },
      { name: "spacing",      type: 0, widgetType: "number", default: 20,        options: { min: 1, max: 200, step: 1 } },
      { name: "margin",       type: 0, widgetType: "number", default: 10,        options: { min: 0, max: 500, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 1,         options: { min: 0.1, max: 50, step: 0.5 } },
    ]);
    this.addOutput("svg_element", 0);
    this.size = [210, 170];
    this.title = "Meandering Fill";
  }

  MeanderingFillNode.title = "Meandering Fill";

  MeanderingFillNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  MeanderingFillNode.prototype.onExecute = function () {
    var w       = getWidgetInputValue(this, 0);
    var h       = getWidgetInputValue(this, 1);
    var spacing = getWidgetInputValue(this, 2);
    var margin  = getWidgetInputValue(this, 3);
    var stroke  = getWidgetInputValue(this, 4);
    var sw      = getWidgetInputValue(this, 5);

    // Hard clamp spacing to minimum of 1
    spacing = Math.max(1, spacing);

    var x0 = margin;
    var y0 = margin;
    var x1 = w - margin;
    var y1 = h - margin;

    // Build single continuous path: start at top-left, go back and forth with vertical connectors
    var pathStr = "M " + x0.toFixed(2) + " " + y0.toFixed(2);
    var y = y0;
    var goingRight = true; // First line goes left to right

    // First horizontal line
    pathStr += " L " + (goingRight ? x1 : x0).toFixed(2) + " " + y0.toFixed(2);

    // Add subsequent lines with vertical connectors
    while (y + spacing <= y1) {
      y += spacing;
      goingRight = !goingRight; // Toggle direction

      // Vertical connector: drop down to next line height at the current x
      var connectorX = goingRight ? x0 : x1; // Go to the starting x of the next line
      pathStr += " L " + connectorX.toFixed(2) + " " + y.toFixed(2);

      // Horizontal line at new y
      pathStr += " L " + (goingRight ? x1 : x0).toFixed(2) + " " + y.toFixed(2);
    }

    var result = [{
      d: pathStr,
      stroke: stroke,
      strokeWidth: String(sw)
    }];

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("generate/MeanderingFill", MeanderingFillNode);
}
