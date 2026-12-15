// FilletCorners — rounds polygon corners with sampled circular arcs.

function registerFilletCornersNode() {
  var layout = layoutNodeWithBottomInputs(2, 2, 1);

  function FilletCornersNode() {
    addWidgetInputs(this, [
      { name: "radius",     type: 0, widgetType: "number", default: 10, options: { min: 0,   max: 200, step: 0.5 } },
      { name: "resolution", type: 0, widgetType: "number", default: 8,  options: { min: 2,   max: 32,  step: 1   } },
    ]);
    this.addWidget("combo", "mode", "proportional", function () {}, {
      values: ["proportional", "stable", "merge"]
    });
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

  function filletLength(dx, dy) {
    return Math.sqrt(dx * dx + dy * dy);
  }

  function filletNormalize(dx, dy) {
    var len = filletLength(dx, dy);
    return len > 1e-9 ? [dx / len, dy / len] : null;
  }

  function filletCross(a, b) {
    return a[0] * b[1] - a[1] * b[0];
  }

  function filletDot(a, b) {
    return a[0] * b[0] + a[1] * b[1];
  }

  function pointsAlmostEqual(a, b, eps) {
    var dx = a[0] - b[0];
    var dy = a[1] - b[1];
    return dx * dx + dy * dy <= eps * eps;
  }

  function cleanPolygonPoints(points) {
    var eps = 1e-6;
    var clean = [];

    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (clean.length === 0 || !pointsAlmostEqual(clean[clean.length - 1], p, eps)) {
        clean.push([p[0], p[1]]);
      }
    }

    if (clean.length > 1 && pointsAlmostEqual(clean[0], clean[clean.length - 1], eps)) {
      clean.pop();
    }

    if (clean.length < 3) return clean;

    var reduced = [];
    for (var j = 0; j < clean.length; j++) {
      var prev = clean[(j - 1 + clean.length) % clean.length];
      var curr = clean[j];
      var next = clean[(j + 1) % clean.length];
      var inDir = filletNormalize(curr[0] - prev[0], curr[1] - prev[1]);
      var outDir = filletNormalize(next[0] - curr[0], next[1] - curr[1]);
      if (!inDir || !outDir) continue;

      var turn = Math.abs(filletCross(inDir, outDir));
      var align = filletDot(inDir, outDir);
      if (turn < 1e-6 && align > 0.999999) continue;
      reduced.push(curr);
    }

    return reduced.length >= 3 ? reduced : clean;
  }

  function lineIntersectFromPointDir(p0, d0, p1, d1) {
    var denom = filletCross(d0, d1);
    if (Math.abs(denom) < 1e-9) return null;
    var dx = p1[0] - p0[0];
    var dy = p1[1] - p0[1];
    var t = (dx * d1[1] - dy * d1[0]) / denom;
    return [p0[0] + d0[0] * t, p0[1] + d0[1] * t];
  }

  function addPoint(result, point) {
    if (result.length === 0 || !pointsAlmostEqual(result[result.length - 1], point, 1e-6)) {
      result.push(point);
    }
  }

  // "merge" mode pre-processor: repeatedly drop the least-sharp vertex on any
  // edge where the two adjacent fillet arcs would overlap, until no edge is
  // over-subscribed.  This lets the remaining corners reach the full radius
  // instead of being capped by a nearby neighbour.
  function mergeForRadius(points, radius) {
    var pts = points.map(function (p) { return [p[0], p[1]]; });

    for (var iter = 0; iter < pts.length * 4; iter++) {
      var n = pts.length;
      if (n < 3) return points; // degenerate – bail to original

      var edir = [], elen = [];
      for (var i = 0; i < n; i++) {
        var a = pts[i], b = pts[(i + 1) % n];
        var dx = b[0] - a[0], dy = b[1] - a[1];
        var L = filletLength(dx, dy);
        elen[i] = L;
        edir[i] = L > 1e-9 ? [dx / L, dy / L] : [0, 0];
      }

      // Ideal (uncapped) tangent distance for each corner.
      var idealTd = [];
      for (var c = 0; c < n; c++) {
        var inE = (c - 1 + n) % n;
        var cross = filletCross(edir[inE], edir[c]);
        var dot   = filletDot(edir[inE], edir[c]);
        var d     = 1 - dot;
        idealTd[c] = (Math.abs(cross) > 1e-9 && d > 1e-9) ? radius * d / Math.abs(cross) : 0;
      }

      // Find the edge with the largest arc-overlap (two arc tangent distances
      // summing to more than the edge length).
      var worstEdge = -1, worstExcess = 1e-9;
      for (var e = 0; e < n; e++) {
        var excess = idealTd[e] + idealTd[(e + 1) % n] - elen[e];
        if (excess > worstExcess) { worstExcess = excess; worstEdge = e; }
      }

      if (worstEdge < 0) break; // converged – no more violations

      // Drop whichever endpoint of the violated edge has the smaller idealTd
      // (the "less important" / shallower corner).
      var va = worstEdge, vb = (worstEdge + 1) % n;
      pts.splice(idealTd[va] <= idealTd[vb] ? va : vb, 1);
    }

    return pts.length >= 3 ? pts : points;
  }

  function filletPoints(points, radius, resolution, mode) {
    var clean = cleanPolygonPoints(points);
    var n = clean.length;
    if (n < 3 || radius <= 1e-9) return clean.length >= 3 ? clean : points;
    var res = Math.max(2, Math.round(resolution));
    var stableMode = mode === "stable";
    var mergeMode  = mode === "merge";

    // Merge mode: collapse vertices that are too close for the target radius
    // before filleting so the remaining corners aren't capped.
    if (mergeMode) {
      clean = mergeForRadius(clean, radius);
      n = clean.length;
      if (n < 3) return points;
    }

    // Per-edge unit direction and length
    var edir = new Array(n), elen = new Array(n);
    for (var i = 0; i < n; i++) {
      var a = clean[i], b = clean[(i + 1) % n];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var L = filletLength(dx, dy);
      elen[i] = L;
      edir[i] = L > 1e-9 ? [dx / L, dy / L] : [0, 0];
    }

    // Per-corner ideal tangent distance = r / tan(theta / 2).
    // "proportional" preserves the current behavior by solving shared-edge
    // overlap proportionally between adjacent corners.
    // "stable" caps each corner locally to half of each adjacent edge so a
    // nearby corner cannot drag this one down further.
    // "merge" pre-removed offending vertices, so proportional sharing runs
    // cleanly on the reduced polygon.
    var td = new Array(n).fill(0);
    var turn = new Array(n).fill(0);
    var denom = new Array(n).fill(0);
    for (var c = 0; c < n; c++) {
      var inEdge = (c - 1 + n) % n;
      var inDir = edir[inEdge];
      var outDir = edir[c];
      var cross = filletCross(inDir, outDir);
      var turnMag = Math.abs(cross);
      var dot = filletDot(inDir, outDir);
      var d = 1 - dot;

      turn[c] = cross;
      denom[c] = d;

      if (turnMag < 1e-9 || d < 1e-9) continue;

      var ideal = radius * d / turnMag;
      var edgeFactor = stableMode ? 0.5 : 1;
      td[c] = Math.min(ideal, elen[inEdge] * edgeFactor, elen[c] * edgeFactor);
    }

    if (!stableMode) {
      for (var iter = 0; iter < n * 4; iter++) {
        var changed = false;
        for (var e = 0; e < n; e++) {
          var nextCorner = (e + 1) % n;
          var sum = td[e] + td[nextCorner];
          if (sum <= elen[e] + 1e-9 || sum <= 1e-9) continue;
          var scale = elen[e] / sum;
          td[e] *= scale;
          td[nextCorner] *= scale;
          changed = true;
        }
        if (!changed) break;
      }
    }

    var result = [];
    for (var k = 0; k < n; k++) {
      var p = clean[k];
      var inE = (k - 1 + n) % n;
      var inDir = edir[inE];
      var outDir = edir[k];
      var tangentDist = td[k];

      if (tangentDist <= 1e-6 || Math.abs(turn[k]) <= 1e-9 || denom[k] <= 1e-9) {
        addPoint(result, [p[0], p[1]]);
        continue;
      }

      var entry = [p[0] - inDir[0] * tangentDist, p[1] - inDir[1] * tangentDist];
      var exit = [p[0] + outDir[0] * tangentDist, p[1] + outDir[1] * tangentDist];
      var actualRadius = tangentDist * Math.abs(turn[k]) / denom[k];
      var turnSign = turn[k] >= 0 ? 1 : -1;
      var inNormal = turnSign > 0 ? [-inDir[1], inDir[0]] : [inDir[1], -inDir[0]];
      var outNormal = turnSign > 0 ? [-outDir[1], outDir[0]] : [outDir[1], -outDir[0]];
      var center = lineIntersectFromPointDir(
        [entry[0] + inNormal[0] * actualRadius, entry[1] + inNormal[1] * actualRadius],
        inDir,
        [exit[0] + outNormal[0] * actualRadius, exit[1] + outNormal[1] * actualRadius],
        outDir
      );

      if (!center || !isFinite(center[0]) || !isFinite(center[1])) {
        addPoint(result, [p[0], p[1]]);
        continue;
      }

      var startVec = [entry[0] - center[0], entry[1] - center[1]];
      var endVec = [exit[0] - center[0], exit[1] - center[1]];
      var startAngle = Math.atan2(startVec[1], startVec[0]);
      var dotRadial = filletDot(startVec, endVec) / (actualRadius * actualRadius);
      var arcAngle = Math.acos(Voronoi.clamp(dotRadial, -1, 1));
      if (!isFinite(arcAngle) || arcAngle < 1e-6) {
        addPoint(result, entry);
        addPoint(result, exit);
        continue;
      }

      if (filletCross(startVec, endVec) < 0) {
        arcAngle *= -1;
      }

      addPoint(result, entry);
      for (var s = 1; s <= res - 2; s++) {
        var angle = startAngle + arcAngle * (s / (res - 1));
        addPoint(result, [
          center[0] + Math.cos(angle) * actualRadius,
          center[1] + Math.sin(angle) * actualRadius
        ]);
      }
      addPoint(result, exit);
    }

    return result.length >= 3 ? result : points;
  }

  FilletCornersNode.prototype.onExecute = function () {
    var maxRadius  = getWidgetInputValue(this, 0);
    var resolution = getWidgetInputValue(this, 1);
    var mode       = this.widgets[2] ? this.widgets[2].value : "proportional";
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

      var pts = filletPoints(points, radius, resolution, mode);

      result.push({
        d: Voronoi.polygonPath(pts),
        stroke: cell.stroke,
        strokeWidth: cell.strokeWidth,
        fill: cell.fill,
        fillOpacity: cell.fillOpacity
      });
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/FilletCorners", FilletCornersNode);
}
