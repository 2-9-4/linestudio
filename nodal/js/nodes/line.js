// Line node — generates <line> SVG string

function registerLineNode() {
  function LineNode() {
    this.addOutput("svg_element", 0);
    this.addWidget("number", "x1", 10, function () {}, { min: 0, max: 2000, step: 1 });
    this.addWidget("number", "y1", 10, function () {}, { min: 0, max: 2000, step: 1 });
    this.addWidget("number", "x2", 290, function () {}, { min: 0, max: 2000, step: 1 });
    this.addWidget("number", "y2", 190, function () {}, { min: 0, max: 2000, step: 1 });
    this.addWidget("string", "stroke", "#000000");
    this.addWidget("number", "stroke_width", 2, function () {}, { min: 0.1, max: 50, step: 0.5 });
    this.size = [210, 200];
    this.title = "Line";
  }

  LineNode.title = "Line";

  LineNode.prototype.onExecute = function () {
    var x1 = this.widgets[0].value;
    var y1 = this.widgets[1].value;
    var x2 = this.widgets[2].value;
    var y2 = this.widgets[3].value;
    var stroke = this.widgets[4].value;
    var strokeWidth = this.widgets[5].value;
    var el = svgLine(x1, y1, x2, y2, stroke, strokeWidth);
    this.setOutputData(0, el);
  };

  LiteGraph.registerNodeType("svg/Line", LineNode);
}
