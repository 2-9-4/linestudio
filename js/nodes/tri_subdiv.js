// TriSubdiv — fills canvas with equilateral triangle grid and recursively subdivides
// Subdivision depth per triangle controlled by gradient sampled at triangle centroid

function registerTriSubdivNode() {
  var layout = layoutNodeWithBottomInputs(8, 1, 1);

  function TriSubdivNode() {
    addWidgetInputs(this, [
      { name: "width",        type: 0, widgetType: "number", default: 500, options: { min: 10, max: 4000, step: 10 } },
      { name: "height",       type: 0, widgetType: "number", default: 500, options: { min: 10, max: 4000, step: 10 } },
      { name: "base_size",    type: 0, widgetType: "number", default: 80, options: { min: 5, max: 500, step: 1 } },
      { name: "max_level",    type: 0, widgetType: "number", default: 4, options: { min: 0, max: 8, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5, options: { min: 0.1, max: 10, step: 0.1 } },
      { name: "cx",           type: 0, widgetType: "number", default: 0, options: { min: -2000, max: 2000, step: 10 } },
      { name: "cy",           type: 0, widgetType: "number", default: 0, options: { min: -2000, max: 2000, step: 10 } },
    ]);
    this.addWidget("combo", "pattern", "triangle", function () {}, { values: ["triangle", "hexagon"] });
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  TriSubdivNode.title = "Tri Subdiv";
  TriSubdivNode.min_height = layout.minHeight;
  TriSubdivNode.prototype.getConnectionPos = layout.getConnectionPos;

  // Helper: compute centroid of three points
  function computeCentroid(a, b, c) {
    return [
      (a[0] + b[0] + c[0]) / 3,
      (a[1] + b[1] + c[1]) / 3
    ];
  }

  // Helper: compute midpoint of two points
  function midpoint(a, b) {
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }

  // Helper: create SVG path d from three points (closed triangle)
  function trianglePath(a, b, c) {
    return "M" + a[0].toFixed(2) + "," + a[1].toFixed(2) +
           "L" + b[0].toFixed(2) + "," + b[1].toFixed(2) +
           "L" + c[0].toFixed(2) + "," + c[1].toFixed(2) + "Z";
  }

  // Helper: generate 6 triangles from a flat-top hexagon (center to each adjacent vertex pair)
  function hexagonTriangles(hcx, hcy, size) {
    var verts = [];
    for (var vi = 0; vi < 6; vi++) {
      var angle = (Math.PI / 3) * vi;  // 0°, 60°, 120°, 180°, 240°, 300°
      verts.push([hcx + size * Math.cos(angle), hcy + size * Math.sin(angle)]);
    }
    var center = [hcx, hcy];
    var tris = [];
    for (var ti = 0; ti < 6; ti++) {
      tris.push([center, verts[ti], verts[(ti + 1) % 6]]);
    }
    return tris;
  }

  // Recursive subdivision
  function subdivide(a, b, c, level, maxLevel, gradient, cells, stroke, strokeWidth) {
    var centroid = computeCentroid(a, b, c);
    var tone = Voronoi.clamp(gradient.tone(centroid[0], centroid[1]), 0, 1);
    var targetLevel = Math.round(tone * maxLevel);

    if (level >= targetLevel) {
      // Terminal: emit cell
      cells.push({
        d: trianglePath(a, b, c),
        stroke: stroke,
        strokeWidth: String(strokeWidth)
      });
    } else {
      // Subdivide: compute edge midpoints
      var ab = midpoint(a, b);
      var bc = midpoint(b, c);
      var ca = midpoint(c, a);

      // Recurse into 4 sub-triangles
      subdivide(a, ab, ca, level + 1, maxLevel, gradient, cells, stroke, strokeWidth);
      subdivide(ab, b, bc, level + 1, maxLevel, gradient, cells, stroke, strokeWidth);
      subdivide(ca, bc, c, level + 1, maxLevel, gradient, cells, stroke, strokeWidth);
      subdivide(ab, bc, ca, level + 1, maxLevel, gradient, cells, stroke, strokeWidth);
    }
  }

  TriSubdivNode.prototype.onExecute = function () {
    var w = getWidgetInputValue(this, 0);
    var h = getWidgetInputValue(this, 1);
    var baseSize = Math.max(5, getWidgetInputValue(this, 2));
    var maxLevel = Math.max(0, Math.round(getWidgetInputValue(this, 3)));
    var stroke = getWidgetInputValue(this, 4);
    var sw = getWidgetInputValue(this, 5);
    var cx = getWidgetInputValue(this, 6);
    var cy = getWidgetInputValue(this, 7);
    var pattern = this.widgets[8].value;  // "triangle" or "hexagon"
    var gradient = this.getInputData(8);

    // Fallback gradient
    if (!gradient) {
      gradient = { tone: function () { return 0.5; } };
    }

    var cells = [];

    if (pattern === "triangle") {
      // Triangle grid mode (existing code)
      var rowHeight = baseSize * Math.sqrt(3) / 2;
      var numRows = Math.ceil(h / rowHeight) + 1;
      var numCols = Math.ceil(w / baseSize) + 1;

      for (var i = 0; i < numRows; i++) {
        var y = cy + i * rowHeight;
        var isOddRow = (i % 2) !== 0;

        for (var j = 0; j < numCols; j++) {
          var x = cx + j * baseSize;

          // Upward-pointing triangle
          var a1 = [x, y + rowHeight];
          var b1 = [x + baseSize, y + rowHeight];
          var c1 = [x + baseSize * 0.5, y];
          subdivide(a1, b1, c1, 0, maxLevel, gradient, cells, stroke, sw);

          // Downward-pointing triangle (only add if within bounds or slightly beyond)
          if (j < numCols) {
            var a2 = [x + baseSize * 0.5, y];
            var b2 = [x + baseSize * 1.5, y];
            var c2 = [x + baseSize, y + rowHeight];
            subdivide(a2, b2, c2, 0, maxLevel, gradient, cells, stroke, sw);
          }
        }
      }
    } else if (pattern === "hexagon") {
      // Hexagon grid mode (flat-top hex layout)
      var hexH = baseSize * Math.sqrt(3);
      var colStep = baseSize * 1.5;
      var rowStep = hexH;
      var cols = Math.ceil(w / colStep) + 2;
      var rows = Math.ceil(h / rowStep) + 2;

      for (var col = -1; col < cols; col++) {
        var hcx = cx + col * colStep;
        var yOff = (col % 2 !== 0) ? rowStep * 0.5 : 0;

        for (var row = -1; row < rows; row++) {
          var hcy = cy + row * rowStep + yOff;
          var tris = hexagonTriangles(hcx, hcy, baseSize);

          for (var ti = 0; ti < tris.length; ti++) {
            var tri = tris[ti];
            subdivide(tri[0], tri[1], tri[2], 0, maxLevel, gradient, cells, stroke, sw);
          }
        }
      }
    }

    this.setOutputData(0, cells);
  };

  LiteGraph.registerNodeType("generate/TriSubdiv", TriSubdivNode);
}
