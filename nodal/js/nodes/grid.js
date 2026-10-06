// Grid nodes — generate regular tilings as SVG cell groups

function registerSquareGridNode() {
  function SquareGridNode() {
    addWidgetInputs(this, [
      { name: "width",        type: 0, widgetType: "number", default: 900,      options: { min: 10, max: 4000, step: 10 } },
      { name: "height",       type: 0, widgetType: "number", default: 700,      options: { min: 10, max: 4000, step: 10 } },
      { name: "cols",         type: 0, widgetType: "number", default: 12,       options: { min: 1, max: 200, step: 1 } },
      { name: "rows",         type: 0, widgetType: "number", default: 10,       options: { min: 1, max: 200, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5,      options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    this.addOutput("svg_element", 0);
    this.size = [210, 170];
  }

  SquareGridNode.title = "Square Grid";

  SquareGridNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  SquareGridNode.prototype.onExecute = function () {
    var w    = getWidgetInputValue(this, 0);
    var h    = getWidgetInputValue(this, 1);
    var cols = Math.max(1, Math.round(getWidgetInputValue(this, 2)));
    var rows = Math.max(1, Math.round(getWidgetInputValue(this, 3)));
    var stroke = getWidgetInputValue(this, 4);
    var sw     = getWidgetInputValue(this, 5);

    var cw = w / cols;
    var ch = h / rows;
    var cells = [];

    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var x = c * cw;
        var y = r * ch;
        var d = "M" + x + "," + y +
                "L" + (x + cw) + "," + y +
                "L" + (x + cw) + "," + (y + ch) +
                "L" + x + "," + (y + ch) + "Z";
        cells.push({ d: d, stroke: stroke, strokeWidth: String(sw) });
      }
    }

    this.setOutputData(0, cells);
  };

  LiteGraph.registerNodeType("generate/SquareGrid", SquareGridNode);
}


function registerLineGridNode() {
  function LineGridNode() {
    addWidgetInputs(this, [
      { name: "width",        type: 0, widgetType: "number", default: 900,      options: { min: 10, max: 4000, step: 10 } },
      { name: "height",       type: 0, widgetType: "number", default: 700,      options: { min: 10, max: 4000, step: 10 } },
      { name: "cols",         type: 0, widgetType: "number", default: 12,       options: { min: 1, max: 200, step: 1 } },
      { name: "rows",         type: 0, widgetType: "number", default: 10,       options: { min: 1, max: 200, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5,      options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    this.addOutput("svg_element", 0);
    this.size = [210, 170];
  }

  LineGridNode.title = "Line Grid";

  LineGridNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  LineGridNode.prototype.onExecute = function () {
    var w    = getWidgetInputValue(this, 0);
    var h    = getWidgetInputValue(this, 1);
    var cols = Math.max(1, Math.round(getWidgetInputValue(this, 2)));
    var rows = Math.max(1, Math.round(getWidgetInputValue(this, 3)));
    var stroke = getWidgetInputValue(this, 4);
    var sw     = getWidgetInputValue(this, 5);

    var cw = w / cols;
    var ch = h / rows;
    var lines = [];

    for (var r = 0; r <= rows; r++) {
      var y = r * ch;
      lines.push({ d: "M0," + y + "L" + w + "," + y, stroke: stroke, strokeWidth: String(sw) });
    }
    for (var c = 0; c <= cols; c++) {
      var x = c * cw;
      lines.push({ d: "M" + x + ",0L" + x + "," + h, stroke: stroke, strokeWidth: String(sw) });
    }

    this.setOutputData(0, lines);
  };

  LiteGraph.registerNodeType("generate/LineGrid", LineGridNode);
}


function registerHexGridNode() {
  function HexGridNode() {
    addWidgetInputs(this, [
      { name: "width",        type: 0, widgetType: "number", default: 900,      options: { min: 10, max: 4000, step: 10 } },
      { name: "height",       type: 0, widgetType: "number", default: 700,      options: { min: 10, max: 4000, step: 10 } },
      { name: "size",         type: 0, widgetType: "number", default: 30,       options: { min: 2, max: 500, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5,      options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    this.addWidget("combo", "shape", "hexagon", function () {}, { values: ["hexagon", "circle"] });
    this.addOutput("svg_element", 0);
    this.size = [210, 180];
  }

  HexGridNode.title = "Hex Grid";

  HexGridNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  HexGridNode.prototype.onExecute = function () {
    var w      = getWidgetInputValue(this, 0);
    var h      = getWidgetInputValue(this, 1);
    var size   = Math.max(2, getWidgetInputValue(this, 2));
    var stroke = getWidgetInputValue(this, 3);
    var sw     = getWidgetInputValue(this, 4);
    var shape  = this.widgets[5].value;

    // Flat-top hex layout
    var hexW = size * 2;           // horizontal span of one hex
    var hexH = size * Math.sqrt(3); // vertical span
    var colStep = hexW * 0.75;     // horizontal distance between hex centers
    var rowStep = hexH;            // vertical distance between hex centers

    // Overshoot by one hex on each side so we cover the canvas
    var cols = Math.ceil(w / colStep) + 2;
    var rows = Math.ceil(h / rowStep) + 2;

    var cells = [];
    var useCircle = (shape === "circle");

    for (var c = -1; c < cols; c++) {
      var cx = c * colStep;
      var yOff = (c % 2 !== 0) ? rowStep * 0.5 : 0;
      for (var r = -1; r < rows; r++) {
        var cy = r * rowStep + yOff;

        if (useCircle) {
          // Circle: approximate as a path so it works with parseCellSvg
          var radius = size * 0.5 * Math.sqrt(3); // inscribed circle radius
          var segs = 24;
          var pts = [];
          for (var si = 0; si < segs; si++) {
            var angle = (si / segs) * Math.PI * 2;
            pts.push((cx + radius * Math.cos(angle)).toFixed(2) + "," +
                     (cy + radius * Math.sin(angle)).toFixed(2));
          }
          cells.push({ d: "M" + pts.join("L") + "Z", stroke: stroke, strokeWidth: String(sw) });
        } else {
          // Flat-top hexagon
          var pts = [];
          for (var vi = 0; vi < 6; vi++) {
            var angle = (Math.PI / 3) * vi;
            pts.push((cx + size * Math.cos(angle)).toFixed(2) + "," +
                     (cy + size * Math.sin(angle)).toFixed(2));
          }
          cells.push({ d: "M" + pts.join("L") + "Z", stroke: stroke, strokeWidth: String(sw) });
        }
      }
    }

    this.setOutputData(0, cells);
  };

  LiteGraph.registerNodeType("generate/HexGrid", HexGridNode);
}
