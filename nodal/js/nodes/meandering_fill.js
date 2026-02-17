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

    var result = [];
    var x0 = margin;
    var y0 = margin;
    var x1 = w - margin;
    var y1 = h - margin;

    // Generate horizontal back-and-forth lines
    var y = y0;
    var lineIndex = 0;
    while (y <= y1) {
      var pathStr;
      if (lineIndex % 2 === 0) {
        // Even lines: left to right
        pathStr = "M " + x0.toFixed(2) + " " + y.toFixed(2) + " L " + x1.toFixed(2) + " " + y.toFixed(2);
      } else {
        // Odd lines: right to left
        pathStr = "M " + x1.toFixed(2) + " " + y.toFixed(2) + " L " + x0.toFixed(2) + " " + y.toFixed(2);
      }
      result.push({
        d: pathStr,
        stroke: stroke,
        strokeWidth: String(sw)
      });
      y += spacing;
      lineIndex++;
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("generate/MeanderingFill", MeanderingFillNode);
}
