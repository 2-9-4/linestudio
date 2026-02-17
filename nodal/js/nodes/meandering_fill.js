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

    var x0 = margin;
    var y0 = margin;
    var x1 = w - margin;
    var y1 = h - margin;

    // Build single continuous path with back-and-forth lines and vertical connectors
    var pathParts = [];
    var y = y0;
    var lineIndex = 0;
    var isFirst = true;

    while (y <= y1) {
      if (isFirst) {
        if (lineIndex % 2 === 0) {
          pathParts.push("M " + x0.toFixed(2) + " " + y.toFixed(2) + " L " + x1.toFixed(2) + " " + y.toFixed(2));
        } else {
          pathParts.push("M " + x1.toFixed(2) + " " + y.toFixed(2) + " L " + x0.toFixed(2) + " " + y.toFixed(2));
        }
        isFirst = false;
      } else {
        // Vertical connector to next line
        var nextY = y + spacing;
        if (nextY <= y1) {
          if (lineIndex % 2 === 0) {
            // Currently ending at x1, go to x0
            pathParts.push(" L " + x1.toFixed(2) + " " + nextY.toFixed(2) + " L " + x0.toFixed(2) + " " + nextY.toFixed(2));
          } else {
            // Currently ending at x0, go to x1
            pathParts.push(" L " + x0.toFixed(2) + " " + nextY.toFixed(2) + " L " + x1.toFixed(2) + " " + nextY.toFixed(2));
          }
        }
      }
      y += spacing;
      lineIndex++;
    }

    var pathStr = pathParts.join("");
    var result = [{
      d: pathStr,
      stroke: stroke,
      strokeWidth: String(sw)
    }];

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("generate/MeanderingFill", MeanderingFillNode);
}
