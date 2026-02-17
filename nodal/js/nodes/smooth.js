// Smooth — applies Catmull-Rom spline smoothing to cell edges

function registerSmoothNode() {
  function SmoothNode() {
    addWidgetInputs(this, [
      { name: "iterations", type: 0, widgetType: "number", default: 2, options: { min: 1, max: 10, step: 1 } },
      { name: "tension",    type: 0, widgetType: "number", default: 0.5, options: { min: 0, max: 1, step: 0.05 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, 100];
  }

  SmoothNode.title = "Smooth";

  SmoothNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    if (is_input && slot === 2) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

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
  function smoothPolygon(points, iterations, tension) {
    var poly = points.slice();

    for (var iter = 0; iter < iterations; iter++) {
      var smoothed = [];
      var n = poly.length;

      for (var i = 0; i < n; i++) {
        var p0 = poly[(i - 1 + n) % n];
        var p1 = poly[i];
        var p2 = poly[(i + 1) % n];
        var p3 = poly[(i + 2) % n];

        // Subdivide each edge: add original point + 1 interpolated point
        smoothed.push([p1[0], p1[1]]);

        // Interpolate 1 point between p1 and p2
        var t = 0.5;
        var x = catmullRom(p0[0], p1[0], p2[0], p3[0], t, tension);
        var y = catmullRom(p0[1], p1[1], p2[1], p3[1], t, tension);
        smoothed.push([x, y]);
      }

      poly = smoothed;
    }

    return poly;
  }

  SmoothNode.prototype.onExecute = function () {
    var iterations = Math.max(1, Math.round(getWidgetInputValue(this, 0)));
    var tension = Voronoi.clamp(getWidgetInputValue(this, 1), 0, 1);
    var cellSvg = this.getInputData(2);

    if (!cellSvg) {
      this.setOutputData(0, "");
      return;
    }

    var parsed = Voronoi.parseCellSvg(cellSvg);
    var result = [];

    for (var i = 0; i < parsed.length; i++) {
      var pts = parsed[i].points;
      if (pts.length < 3) {
        result.push(parsed[i]);
        continue;
      }

      var smoothed = smoothPolygon(pts, iterations, tension);
      if (smoothed.length >= 3) {
        var d = Voronoi.polygonPath(smoothed);
        if (d) {
          result.push({ d: d, stroke: parsed[i].stroke, strokeWidth: parsed[i].strokeWidth });
        }
      }
    }

    this.setOutputData(0, result.length > 0 ? Voronoi.buildCellSvg(result) : "");
  };

  LiteGraph.registerNodeType("svg/Smooth", SmoothNode);
}
