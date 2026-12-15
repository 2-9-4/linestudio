// Inscribed Square node — for each input cell, places a square of the given size
// at the cell centroid if it fits inside the polygon (using the fits-square algorithm).

function registerInscribedSquareNode() {
  var layout = layoutNodeWithBottomInputs(3, 1);  // 3 widget inputs, 1 non-widget input

  function InscribedSquareNode() {
    addWidgetInputs(this, [
      { name: "size",         type: 0, widgetType: "number", default: 20,       options: { min: 1, max: 2000, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5,      options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }
  InscribedSquareNode.title = "Inscribed Square";
  InscribedSquareNode.min_height = layout.minHeight;
  InscribedSquareNode.prototype.getConnectionPos = layout.getConnectionPos;

  InscribedSquareNode.prototype.onExecute = function () {
    var size = getWidgetInputValue(this, 0);
    var stroke = getWidgetInputValue(this, 1);
    var strokeWidth = getWidgetInputValue(this, 2);
    var cells = this.getInputData(3);
    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];
    for (var i = 0; i < cells.length; i++) {
      var pts = Voronoi.parsePathPoints(cells[i].d);
      if (!pts || pts.length < 3) continue;

      var sq = findFittingSquare(pts, size);
      if (sq) {
        var corners = squareCorners(sq.cx, sq.cy, size, sq.angle);
        result.push({
          d: Voronoi.polygonPath(corners),
          stroke: stroke,
          strokeWidth: String(strokeWidth)
        });
      } else {
        // Red X at centroid for cells where the square doesn't fit
        var cx = 0, cy = 0;
        for (var j = 0; j < pts.length; j++) { cx += pts[j][0]; cy += pts[j][1]; }
        cx /= pts.length;
        cy /= pts.length;
        var r = size / 2;
        result.push({
          d: "M" + (cx - r).toFixed(2) + "," + (cy - r).toFixed(2) +
             "L" + (cx + r).toFixed(2) + "," + (cy + r).toFixed(2) +
             "M" + (cx + r).toFixed(2) + "," + (cy - r).toFixed(2) +
             "L" + (cx - r).toFixed(2) + "," + (cy + r).toFixed(2),
          stroke: "#ff0000",
          strokeWidth: String(strokeWidth)
        });
      }
    }

    this.setOutputData(0, result);
  };

  // Find a position and rotation where a square of side `s` fits inside the polygon.
  // Tries centroid first, then samples a grid of candidate points with multiple angles.
  function findFittingSquare(poly, s) {
    if (poly.length < 3) return null;
    var area = Math.abs(Voronoi.polygonArea(poly));
    if (area < s * s) return null;

    // Bounding box
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < poly.length; i++) {
      if (poly[i][0] < minX) minX = poly[i][0];
      if (poly[i][1] < minY) minY = poly[i][1];
      if (poly[i][0] > maxX) maxX = poly[i][0];
      if (poly[i][1] > maxY) maxY = poly[i][1];
    }

    // Centroid
    var cx0 = 0, cy0 = 0;
    for (var i = 0; i < poly.length; i++) {
      cx0 += poly[i][0];
      cy0 += poly[i][1];
    }
    cx0 /= poly.length;
    cy0 /= poly.length;

    var ANGLES = 5;
    var half = s / 2;
    var maxDiag = Math.SQRT2 * half;
    var step = Math.max(2, s / 3);

    // Try centroid first (fast path)
    for (var a = 0; a < ANGLES; a++) {
      var theta = (a / (ANGLES - 1)) * Math.PI / 4;
      if (squareFitsAt(poly, cx0, cy0, s, theta)) {
        return { cx: cx0, cy: cy0, angle: theta };
      }
    }

    // Sample grid
    for (var gx = minX + maxDiag; gx <= maxX - maxDiag; gx += step) {
      for (var gy = minY + maxDiag; gy <= maxY - maxDiag; gy += step) {
        if (!ptInPoly(gx, gy, poly)) continue;
        for (var a = 0; a < ANGLES; a++) {
          var theta = (a / (ANGLES - 1)) * Math.PI / 4;
          if (squareFitsAt(poly, gx, gy, s, theta)) {
            return { cx: gx, cy: gy, angle: theta };
          }
        }
      }
    }

    return null;
  }

  // Check if a square centered at (cx,cy) with side s at rotation theta fits inside poly
  function squareFitsAt(poly, cx, cy, s, theta) {
    var cosT = Math.cos(theta);
    var sinT = Math.sin(theta);
    var half = s / 2;

    // Check all 4 corners
    var dx = [half, -half, -half, half];
    var dy = [half, half, -half, -half];
    for (var i = 0; i < 4; i++) {
      var px = cx + dx[i] * cosT - dy[i] * sinT;
      var py = cy + dx[i] * sinT + dy[i] * cosT;
      if (!ptInPoly(px, py, poly)) return false;
    }

    // Also check edge midpoints for concave polygons
    var mx = [half, 0, -half, 0];
    var my = [0, half, 0, -half];
    for (var i = 0; i < 4; i++) {
      var px = cx + mx[i] * cosT - my[i] * sinT;
      var py = cy + mx[i] * sinT + my[i] * cosT;
      if (!ptInPoly(px, py, poly)) return false;
    }

    return true;
  }

  // Compute square corner points
  function squareCorners(cx, cy, s, theta) {
    var cosT = Math.cos(theta);
    var sinT = Math.sin(theta);
    var half = s / 2;
    var dx = [half, -half, -half, half];
    var dy = [half, half, -half, -half];
    var corners = [];
    for (var i = 0; i < 4; i++) {
      corners.push([
        cx + dx[i] * cosT - dy[i] * sinT,
        cy + dx[i] * sinT + dy[i] * cosT
      ]);
    }
    return corners;
  }

  // Ray-casting point-in-polygon
  function ptInPoly(x, y, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1];
      var xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  LiteGraph.registerNodeType("deform/InscribedSquare", InscribedSquareNode);
}
