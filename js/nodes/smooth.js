// Smooth — applies Catmull-Rom spline smoothing to cell edges

function registerSmoothNode() {
  var layout = layoutNodeWithBottomInputs(2, 1);

  function SmoothNode() {
    addWidgetInputs(this, [
      { name: "iterations", type: 0, widgetType: "number", default: 2, options: { min: 1, max: 10, step: 1 } },
      { name: "tension",    type: 0, widgetType: "number", default: 0.5, options: { min: 0, max: 1, step: 0.05 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  SmoothNode.title = "Smooth";
  SmoothNode.min_height = layout.minHeight;
  SmoothNode.prototype.getConnectionPos = layout.getConnectionPos;

  // Catmull-Rom spline interpolation
  // t: 0 to 1 along segment from p1 to p2
  // tension: 0 to 1, controls curve tightness (0 = tighter, 1 = looser)
  function catmullRom(p0, p1, p2, p3, t, tension) {
    // Adjust tension (higher tension = less curvature)
    var tau = (1 - tension) * 0.5;
    var t2 = t * t;
    var t3 = t2 * t;

    var v0 = (p2 - p0) * tau;
    var v1 = (p3 - p1) * tau;

    var a = 2 * p1 - 2 * p2 + v0 + v1;
    var b = -3 * p1 + 3 * p2 - 2 * v0 - v1;
    var c = v0;
    var d = p1;

    return a * t3 + b * t2 + c * t + d;
  }

  // Smooth a polygon using Catmull-Rom splines
  // isClosed: if true, treat as closed polygon; if false, don't wrap around at edges
  function smoothPolygon(points, iterations, tension, isClosed) {
    var poly = points.slice();

    for (var iter = 0; iter < iterations; iter++) {
      var smoothed = [];
      var n = poly.length;
      var maxI = isClosed ? n : (n - 1);

      for (var i = 0; i < maxI; i++) {
        var p0, p1, p2, p3;

        if (isClosed) {
          p0 = poly[(i - 1 + n) % n];
          p1 = poly[i];
          p2 = poly[(i + 1) % n];
          p3 = poly[(i + 2) % n];
        } else {
          // Open path: use edge points, no wrapping
          p1 = poly[i];
          p2 = poly[i + 1];
          // Extrapolate p0 and p3 for curve computation
          p0 = i === 0 ? [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]] : poly[i - 1];
          p3 = i === n - 2 ? [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]] : poly[i + 2];
        }

        // Subdivide each edge: add original point + 1 interpolated point
        smoothed.push([p1[0], p1[1]]);

        // Interpolate 1 point between p1 and p2
        var t = 0.5;
        var x = catmullRom(p0[0], p1[0], p2[0], p3[0], t, tension);
        var y = catmullRom(p0[1], p1[1], p2[1], p3[1], t, tension);
        smoothed.push([x, y]);
      }

      // For closed paths, add final point; for open paths, add last point
      if (!isClosed && poly.length > 0) {
        smoothed.push([poly[n - 1][0], poly[n - 1][1]]);
      }

      poly = smoothed;
    }

    return poly;
  }

  SmoothNode.prototype.onExecute = function () {
    var iterations = Math.max(1, Math.round(getWidgetInputValue(this, 0)));
    var tension = Voronoi.clamp(getWidgetInputValue(this, 1), 0, 1);
    var cells = this.getInputData(2);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];

    for (var i = 0; i < cells.length; i++) {
      var pts = cells[i].points || Voronoi.parsePathPoints(cells[i].d);
      if (pts.length < 2) {
        result.push(cells[i]);
        continue;
      }

      // Check if original path is closed
      var isClosed = /[Zz]\s*$/.test(cells[i].d);

      var smoothed = smoothPolygon(pts, iterations, tension, isClosed);
      if (smoothed.length >= 2) {
        // Rebuild path, preserving closed/open state
        var pathStr = "M " + smoothed[0][0].toFixed(2) + " " + smoothed[0][1].toFixed(2);
        for (var pi = 1; pi < smoothed.length; pi++) {
          pathStr += " L " + smoothed[pi][0].toFixed(2) + " " + smoothed[pi][1].toFixed(2);
        }
        if (isClosed) pathStr += " Z";

        result.push({ d: pathStr, stroke: cells[i].stroke, strokeWidth: cells[i].strokeWidth });
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/Smooth", SmoothNode);
}
