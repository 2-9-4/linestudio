// Rotate — rotate cells around a center point

function registerRotateNode() {
  var layout = layoutNodeWithBottomInputs(3, 1);

  function RotateNode() {
    addWidgetInputs(this, [
      { name: "angle",   type: 0, widgetType: "number", default: 0,   options: { min: -360, max: 360, step: 1 } },
      { name: "center_x", type: 0, widgetType: "number", default: 150, options: { min: 0, max: 4000, step: 10 } },
      { name: "center_y", type: 0, widgetType: "number", default: 150, options: { min: 0, max: 4000, step: 10 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  RotateNode.title = "Rotate";
  RotateNode.min_height = layout.minHeight;
  RotateNode.prototype.getConnectionPos = layout.getConnectionPos;

  RotateNode.prototype.onExecute = function () {
    var angle = getWidgetInputValue(this, 0);
    var cx = getWidgetInputValue(this, 1);
    var cy = getWidgetInputValue(this, 2);
    var cells = this.getInputData(3);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    // Convert angle to radians
    var rad = angle * Math.PI / 180;
    var cos = Math.cos(rad);
    var sin = Math.sin(rad);

    // Rotate a point around center (cx, cy)
    function rotatePoint(px, py) {
      var dx = px - cx;
      var dy = py - cy;
      return [
        cx + dx * cos - dy * sin,
        cy + dx * sin + dy * cos
      ];
    }

    var result = [];
    for (var ci = 0; ci < cells.length; ci++) {
      var cell = cells[ci];
      var pts = Voronoi.parsePathPoints(cell.d);

      // Rotate all points
      var rotated = [];
      for (var pi = 0; pi < pts.length; pi++) {
        rotated.push(rotatePoint(pts[pi][0], pts[pi][1]));
      }

      // Rebuild path, preserving closed/open state of original
      var isClosed = /[Zz]\s*$/.test(cell.d);
      var pathStr = rotated.length < 2 ? "" :
        "M " + rotated[0][0].toFixed(2) + " " + rotated[0][1].toFixed(2);
      for (var pi = 1; pi < rotated.length; pi++) {
        pathStr += " L " + rotated[pi][0].toFixed(2) + " " + rotated[pi][1].toFixed(2);
      }
      if (isClosed) pathStr += " Z";

      result.push({
        d: pathStr,
        stroke: cell.stroke,
        strokeWidth: cell.strokeWidth
      });
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/Rotate", RotateNode);
}
