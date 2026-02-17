// Line node — generates <line> SVG string

function registerLineNode() {
  function LineNode() {
    addWidgetInputs(this, [
      { name: "x1",           type: 0, widgetType: "number", default: 10,        options: { min: 0, max: 2000, step: 1 } },
      { name: "y1",           type: 0, widgetType: "number", default: 10,        options: { min: 0, max: 2000, step: 1 } },
      { name: "x2",           type: 0, widgetType: "number", default: 290,       options: { min: 0, max: 2000, step: 1 } },
      { name: "y2",           type: 0, widgetType: "number", default: 190,       options: { min: 0, max: 2000, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 2,         options: { min: 0.1, max: 50, step: 0.5 } },
    ]);
    this.addOutput("svg_element", 0);
    this.size = [210, 170];
    this.title = "Line";
  }

  LineNode.title = "Line";

  LineNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  LineNode.prototype.onExecute = function () {
    var x1     = getWidgetInputValue(this, 0);
    var y1     = getWidgetInputValue(this, 1);
    var x2     = getWidgetInputValue(this, 2);
    var y2     = getWidgetInputValue(this, 3);
    var stroke = getWidgetInputValue(this, 4);
    var sw     = getWidgetInputValue(this, 5);
    // Output as cell object array format (compatible with deform nodes)
    var d = "M " + x1.toFixed(2) + " " + y1.toFixed(2) + " L " + x2.toFixed(2) + " " + y2.toFixed(2);
    this.setOutputData(0, [{ d: d, stroke: stroke, strokeWidth: String(sw) }]);
  };

  LiteGraph.registerNodeType("generate/Line", LineNode);
}
