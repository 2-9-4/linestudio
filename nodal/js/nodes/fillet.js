// FilletCorners — rounds polygon corners using quadratic bezier arcs.
//
// Uses the geometrically correct tangent distance R / tan(half_angle).
// Each corner's tangent distance is clamped to half the shortest adjacent
// edge, keeping arcs symmetric and preventing self-intersections.  The
// clamp is continuous so the shape varies smoothly with radius.

function registerFilletCornersNode() {
  var layout = layoutNodeWithBottomInputs(2, 2);

  function FilletCornersNode() {
    addWidgetInputs(this, [
      { name: "radius",     type: 0, widgetType: "number", default: 10, options: { min: 0,   max: 200, step: 0.5 } },
      { name: "resolution", type: 0, widgetType: "number", default: 8,  options: { min: 2,   max: 32,  step: 1   } },
    ]);
    this.addInput("cells", 0);
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  FilletCornersNode.title = "FilletCorners";
  FilletCornersNode.min_height = layout.minHeight;
  FilletCornersNode.prototype.getConnectionPos = layout.getConnectionPos;

  function computeCentroid(points) {
    var cx = 0, cy = 0;
    for (var i = 0; i < points.length; i++) { cx += points[i][0]; cy += points[i][1]; }
    return [cx / points.length, cy / points.length];
  }

  // Evaluate a bezier curve at parameter t using de Casteljau's algorithm.
  // ctrlPts: array of [x, y] control points (any degree).
  function bezierAt(ctrlPts, t) {
    var pts = ctrlPts.slice();
    for (var r = 1; r < ctrlPts.length; r++) {
      for (var j = 0; j < pts.length - 1; j++) {
        pts[j] = [(1 - t) * pts[j][0] + t * pts[j + 1][0],
                  (1 - t) * pts[j][1] + t * pts[j + 1][1]];
      }
      pts.length--;
    }
    return pts[0];
  }

  function filletPoints(points, radius, resolution) {
    var n = points.length;
    if (n < 3) return points;
    var res = Math.max(2, Math.round(resolution));

    // Per-edge unit direction and length
    var edir = new Array(n), elen = new Array(n);
    for (var i = 0; i < n; i++) {
      var a = points[i], b = points[(i + 1) % n];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var L = Math.sqrt(dx * dx + dy * dy);
      elen[i] = L;
      edir[i] = L > 1e-9 ? [dx / L, dy / L] : [0, 0];
    }

    // Per-corner ideal tangent distance = R / tan(half_angle).
    var td = new Array(n).fill(0);
    for (var i = 0; i < n; i++) {
      var din  = edir[(i - 1 + n) % n];
      var dout = edir[i];
      var dot  = -(din[0] * dout[0] + din[1] * dout[1]);         // cos(α)
      var sinA = Math.abs(din[1] * dout[0] - din[0] * dout[1]);  // |sin(α)|
      if (sinA < 1e-9) continue;   // straight — nothing to round
      var denom = 1 + dot;          // 1 + cos(α) = 0 at 180° U-turn
      if (denom < 1e-9) continue;
      td[i] = radius * denom / sinA;  // R / tan(α/2)
    }

    // Clamp each corner's tangent distance to at most half the shortest
    // adjacent edge.  This keeps entry/exit symmetric (true circular arc)
    // and guarantees adjacent corners never overlap — no self-intersections.
    // The clamp is continuous in radius: td grows linearly until it hits
    // the cap, then stays constant.
    var etd = new Array(n);
    for (var i = 0; i < n; i++) {
      var inEdge = (i - 1 + n) % n;
      var maxTd = Math.min(elen[inEdge], elen[i]) * 0.5;
      etd[i] = Math.min(td[i], maxTd);
    }

    // Build result: for each corner emit a quadratic bezier arc from
    // entry point through vertex to exit point.
    var result = [];
    for (var i = 0; i < n; i++) {
      var p    = points[i];
      var inE  = (i - 1 + n) % n;
      var din  = edir[inE], dout = edir[i];
      var entry = [p[0] - din[0] * etd[i], p[1] - din[1] * etd[i]];
      var exit  = [p[0] + dout[0] * etd[i], p[1] + dout[1] * etd[i]];

      result.push(entry);
      for (var s = 1; s <= res - 2; s++) {
        result.push(bezierAt([entry, p, exit], s / (res - 1)));
      }
      result.push(exit);
    }

    return result.length >= 3 ? result : points;
  }

  FilletCornersNode.prototype.onExecute = function () {
    var maxRadius  = getWidgetInputValue(this, 0);
    var resolution = getWidgetInputValue(this, 1);
    var cells      = this.getInputData(2);
    var gradient   = this.getInputData(3) || { tone: function () { return 1; } };

    if (!cells || !cells.length) { this.setOutputData(0, []); return; }

    var result = [];
    for (var i = 0; i < cells.length; i++) {
      var cell   = cells[i];
      var points = Voronoi.parsePathPoints(cell.d);
      if (!points || points.length < 3) { result.push(cell); continue; }

      var c      = computeCentroid(points);
      var tone   = Voronoi.clamp(gradient.tone(c[0], c[1]), 0, 1);
      var radius = tone * maxRadius;

      var pts = filletPoints(points, radius, resolution);

      result.push({ d: Voronoi.polygonPath(pts), stroke: cell.stroke, strokeWidth: cell.strokeWidth });
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/FilletCorners", FilletCornersNode);
}
