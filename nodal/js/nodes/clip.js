// Clip Boundary — clips or removes cells that extend beyond a boundary

function registerClipBoundaryNode() {
  function ClipBoundaryNode() {
    addWidgetInputs(this, [
      { name: "cx",     type: 0, widgetType: "number", default: 450, options: { min: -2000, max: 4000, step: 1 } },
      { name: "cy",     type: 0, widgetType: "number", default: 350, options: { min: -2000, max: 4000, step: 1 } },
      { name: "width",  type: 0, widgetType: "number", default: 900, options: { min: 10, max: 4000, step: 10 } },
      { name: "height", type: 0, widgetType: "number", default: 700, options: { min: 10, max: 4000, step: 10 } },
    ]);
    this.addWidget("combo", "shape", "rectangle", function () {}, { values: ["rectangle", "circle"] });
    this.addWidget("combo", "mode", "clip", function () {}, { values: ["clip", "remove"] });
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, 170];
    this.serialize_widgets = true;
  }

  ClipBoundaryNode.title = "Clip Boundary";

  ClipBoundaryNode.prototype.onConfigure = function (info) {
    // Restore combo widget values from serialized state
    if (info && info.widgets) {
      if (info.widgets[4] !== undefined) this.widgets[4].value = info.widgets[4];
      if (info.widgets[5] !== undefined) this.widgets[5].value = info.widgets[5];
    }
  };

  ClipBoundaryNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    if (is_input && slot === 4) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  // Clip polygon ([x,y] arrays) to axis-aligned rect [x0,y0]-[x1,y1]
  function clipPolyToRect(poly, x0, y0, x1, y1) {
    // left edge
    poly = Voronoi.clipPolygonHalfplane(poly, 1, 0, x0);
    if (poly.length < 3) return poly;
    // right edge
    poly = Voronoi.clipPolygonHalfplane(poly, -1, 0, -x1);
    if (poly.length < 3) return poly;
    // top edge
    poly = Voronoi.clipPolygonHalfplane(poly, 0, 1, y0);
    if (poly.length < 3) return poly;
    // bottom edge
    poly = Voronoi.clipPolygonHalfplane(poly, 0, -1, -y1);
    return poly;
  }

  // Clip polygon to ellipse centered at (cx,cy) with radii (rx,ry)
  function clipPolyToEllipse(points, cx, cy, rx, ry) {
    if (points.length < 3) return [];

    function inside(p) {
      var dx = (p[0] - cx) / rx;
      var dy = (p[1] - cy) / ry;
      return dx * dx + dy * dy <= 1.0001;
    }

    function intersectEdgeEllipse(a, b) {
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var ex = (a[0] - cx) / rx, ey = (a[1] - cy) / ry;
      var fdx = dx / rx, fdy = dy / ry;
      var A = fdx * fdx + fdy * fdy;
      var B = 2 * (ex * fdx + ey * fdy);
      var C = ex * ex + ey * ey - 1;
      var disc = B * B - 4 * A * C;
      if (disc < 0) return [];
      var sq = Math.sqrt(disc);
      var hits = [];
      var t1 = (-B - sq) / (2 * A);
      var t2 = (-B + sq) / (2 * A);
      if (t1 > 0.0001 && t1 < 0.9999) hits.push(t1);
      if (t2 > 0.0001 && t2 < 0.9999) hits.push(t2);
      return hits;
    }

    var result = [];
    for (var i = 0; i < points.length; i++) {
      var a = points[i];
      var b = points[(i + 1) % points.length];
      var aIn = inside(a);
      var bIn = inside(b);

      var dx = b[0] - a[0], dy = b[1] - a[1];
      var ts = intersectEdgeEllipse(a, b);
      ts.sort(function (x, y) { return x - y; });

      if (aIn && bIn) {
        result.push(a);
      } else if (aIn && !bIn) {
        result.push(a);
        if (ts.length > 0) {
          var t = ts[0];
          result.push([a[0] + t * dx, a[1] + t * dy]);
        }
      } else if (!aIn && bIn) {
        if (ts.length > 0) {
          var t = ts[ts.length - 1];
          result.push([a[0] + t * dx, a[1] + t * dy]);
        }
      } else {
        if (ts.length >= 2) {
          result.push([a[0] + ts[0] * dx, a[1] + ts[0] * dy]);
          result.push([a[0] + ts[1] * dx, a[1] + ts[1] * dy]);
        }
      }
    }

    return result;
  }

  // Test if all points are inside axis-aligned rect
  function allInsideRect(points, x0, y0, x1, y1) {
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (p[0] < x0 - 0.001 || p[0] > x1 + 0.001 || p[1] < y0 - 0.001 || p[1] > y1 + 0.001) return false;
    }
    return true;
  }

  // Test if all points are inside ellipse
  function allInsideEllipse(points, cx, cy, rx, ry) {
    for (var i = 0; i < points.length; i++) {
      var dx = (points[i][0] - cx) / rx;
      var dy = (points[i][1] - cy) / ry;
      if (dx * dx + dy * dy > 1.0001) return false;
    }
    return true;
  }

  ClipBoundaryNode.prototype.onExecute = function () {
    var cx    = getWidgetInputValue(this, 0);
    var cy    = getWidgetInputValue(this, 1);
    var w     = getWidgetInputValue(this, 2);
    var h     = getWidgetInputValue(this, 3);
    var shape = this.widgets[4].value;
    var mode  = this.widgets[5].value;
    var cellSvg = this.getInputData(4);

    if (!cellSvg) {
      this.setOutputData(0, "");
      return;
    }

    var parsed = Voronoi.parseCellSvg(cellSvg);
    var result = [];

    var isCircle = (shape === "circle");
    var rx = w / 2, ry = h / 2;
    var x0 = cx - rx, y0 = cy - ry, x1 = cx + rx, y1 = cy + ry;

    if (mode === "remove") {
      for (var i = 0; i < parsed.length; i++) {
        var pts = parsed[i].points;
        if (pts.length < 3) continue;
        var keep = isCircle
          ? allInsideEllipse(pts, cx, cy, rx, ry)
          : allInsideRect(pts, x0, y0, x1, y1);
        if (keep) result.push(parsed[i]);
      }
    } else {
      for (var i = 0; i < parsed.length; i++) {
        var pts = parsed[i].points;
        if (pts.length < 3) continue;

        var fullyInside = isCircle
          ? allInsideEllipse(pts, cx, cy, rx, ry)
          : allInsideRect(pts, x0, y0, x1, y1);
        if (fullyInside) {
          result.push(parsed[i]);
          continue;
        }

        var clipped;
        if (isCircle) {
          clipped = clipPolyToEllipse(pts, cx, cy, rx, ry);
        } else {
          clipped = clipPolyToRect(pts, x0, y0, x1, y1);
        }

        if (clipped.length >= 3) {
          var d = Voronoi.polygonPath(clipped);
          if (d) {
            result.push({ d: d, stroke: parsed[i].stroke, strokeWidth: parsed[i].strokeWidth });
          }
        }
      }
    }

    this.setOutputData(0, result.length > 0 ? Voronoi.buildCellSvg(result) : "");
  };

  LiteGraph.registerNodeType("svg/ClipBoundary", ClipBoundaryNode);
}
