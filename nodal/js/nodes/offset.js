// Offset/Inset closed polygons by fixed distance or gradient-sampled amount
function registerOffsetNode() {
  var layout = layoutNodeWithBottomInputs(1, 2, 2);  // 1 widget input (distance) + 2 extra widgets (mode, clamp) + 2 non-widget inputs

  function OffsetNode() {
    this.addWidget("combo", "mode", "Fixed", { values: ["Fixed", "Gradient"] });
    this.addWidget("toggle", "clamp", false);
    addWidgetInputs(this, [
      { name: "distance", type: 0, widgetType: "number", default: -5, options: { min: -100, max: 100, step: 1 } }
    ]);
    this.addInput("cells", 0);
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  OffsetNode.title = "Offset";
  OffsetNode.min_height = layout.minHeight;
  OffsetNode.prototype.getConnectionPos = layout.getConnectionPos;

  OffsetNode.prototype.onExecute = function () {
    var mode = this.widgets[0].value;
    var clamp = this.widgets[1].value;
    var distanceConnected = this.getInputData(0);
    var distance = (distanceConnected != null) ? distanceConnected : this.widgets[2].value;
    var cells = this.getInputData(1);
    var gradient = this.getInputData(2);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    if (!gradient) {
      gradient = { tone: function () { return 0.5; } };
    }

    var result = [];

    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      var points = Voronoi.parsePathPoints(cell.d);

      if (!points || points.length < 3) {
        result.push(cell);
        continue;
      }

      var offsetDist = distance;
      if (mode === "Gradient") {
        var centroid = offsetCentroid(points);
        var tone = Voronoi.clamp(gradient.tone(centroid[0], centroid[1]), 0, 1);
        offsetDist = distance * tone;
      }

      var offsetPoints = offsetPolygon(points, offsetDist, clamp);
      if (offsetPoints && offsetPoints.length >= 3) {
        result.push({
          d: Voronoi.polygonPath(offsetPoints),
          stroke: cell.stroke,
          strokeWidth: cell.strokeWidth
        });
      }
      // Cell collapsed entirely — omit from output
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/Offset", OffsetNode);
}

// --- Polygon offset algorithm ---

function offsetPolygon(points, distance, clamp) {
  if (!points || points.length < 3 || distance === 0) return points;

  // Clean consecutive duplicate points
  var clean = [];
  for (var i = 0; i < points.length; i++) {
    var p = points[i];
    var prev = clean.length > 0 ? clean[clean.length - 1] : null;
    if (!prev || (p[0] - prev[0]) * (p[0] - prev[0]) + (p[1] - prev[1]) * (p[1] - prev[1]) > 1e-12) {
      clean.push(p);
    }
  }
  if (clean.length < 3) return null;

  var origArea = offsetSignedArea(clean);
  if (Math.abs(origArea) < 1e-10) return null;
  var origSign = origArea > 0 ? 1 : -1;
  var insetAmount = distance * origSign;
  var inset = insetAmount > 0;

  if (!clamp) return buildOffsetPolygon(clean, distance, origSign);

  var result = buildOffsetPolygon(clean, distance, origSign);
  return offsetPolygonPassesClamp(clean, result, origArea, origSign, inset, insetAmount) ? result : null;
}

function buildOffsetPolygon(clean, distance, origSign) {
  // Step 1: Compute raw offset — parallel-shift each edge, intersect adjacent pairs
  var n = clean.length;
  var normals = [];
  for (var i = 0; i < n; i++) {
    var p0 = clean[i];
    var p1 = clean[(i + 1) % n];
    var dx = p1[0] - p0[0];
    var dy = p1[1] - p0[1];
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-12) {
      normals.push([0, 0]);
    } else {
      normals.push([-dy / len, dx / len]);
    }
  }

  // Build offset edge pairs
  var oEdges = [];
  for (var i = 0; i < n; i++) {
    var p0 = clean[i];
    var p1 = clean[(i + 1) % n];
    var nx = normals[i][0] * distance;
    var ny = normals[i][1] * distance;
    oEdges.push({
      p0: [p0[0] + nx, p0[1] + ny],
      p1: [p1[0] + nx, p1[1] + ny]
    });
  }

  // Find intersection of each adjacent pair of offset edges → raw offset vertices
  var raw = [];
  for (var i = 0; i < n; i++) {
    var e1 = oEdges[i];
    var e2 = oEdges[(i + 1) % n];
    var pt = offsetLineIntersect(e1.p0, e1.p1, e2.p0, e2.p1);
    raw.push(pt || e1.p1);
  }

  if (raw.length < 3) return null;

  // Step 2: Remove self-intersections by detecting non-adjacent edge crossings
  var result = removeSelfIntersections(raw, origSign);
  return (result && result.length >= 3) ? result : null;
}

function offsetPolygonPassesClamp(original, result, origArea, origSign, inset, insetAmount) {
  if (!result || result.length < 3) return false;

  var resultArea = offsetSignedArea(result);
  if (Math.abs(resultArea) < 1e-8) return false;
  if ((resultArea > 0 ? 1 : -1) !== origSign) return false;

  if (!inset) return true;
  if (Math.abs(resultArea) > Math.abs(origArea) + 1e-6) return false;
  if (!offsetPolygonSatisfiesInsetHalfPlanes(original, result, insetAmount, origSign)) return false;

  for (var i = 0; i < result.length; i++) {
    if (!offsetPointInPolygonOrOnEdge(result[i], original)) return false;
  }

  return true;
}

function offsetPolygonSatisfiesInsetHalfPlanes(original, result, insetDistance, origSign) {
  var eps = 1e-6;

  for (var ei = 0; ei < original.length; ei++) {
    var p0 = original[ei];
    var p1 = original[(ei + 1) % original.length];
    var dx = p1[0] - p0[0];
    var dy = p1[1] - p0[1];
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-12) continue;

    var nx = -dy / len;
    var ny = dx / len;

    for (var vi = 0; vi < result.length; vi++) {
      var pt = result[vi];
      var signedInset = origSign * ((pt[0] - p0[0]) * nx + (pt[1] - p0[1]) * ny);
      if (signedInset < insetDistance - eps) return false;
    }
  }

  return true;
}

// Iteratively find and resolve self-intersections.
// When two non-adjacent edges cross, split into two loops and keep the one
// with the correct winding (same as original). Repeat until clean.
function removeSelfIntersections(points, origSign) {
  var maxIter = points.length;  // safety bound

  for (var iter = 0; iter < maxIter; iter++) {
    var n = points.length;
    if (n < 3) return null;

    var found = false;

    for (var i = 0; i < n && !found; i++) {
      var a = points[i];
      var b = points[(i + 1) % n];

      for (var j = i + 2; j < n; j++) {
        // Skip the pair that wraps around (edge n-1 is adjacent to edge 0)
        if (i === 0 && j === n - 1) continue;

        var c = points[j];
        var d = points[(j + 1) % n];

        var inter = offsetSegmentIntersect(a, b, c, d);
        if (!inter) continue;

        // Split into two loops at the intersection point
        // Loop 1: inter → vertices (i+1 .. j) → inter
        var loop1 = [inter];
        for (var k = i + 1; k <= j; k++) loop1.push(points[k]);

        // Loop 2: inter → vertices (j+1 .. n-1, 0 .. i) → inter
        var loop2 = [inter];
        for (var k = j + 1; k < n; k++) loop2.push(points[k]);
        for (var k = 0; k <= i; k++) loop2.push(points[k]);

        // Keep the loop whose winding matches the original
        var s1 = offsetSignedArea(loop1) > 0 ? 1 : -1;
        var s2 = offsetSignedArea(loop2) > 0 ? 1 : -1;

        if (s1 === origSign && s2 !== origSign) {
          points = loop1;
        } else if (s2 === origSign && s1 !== origSign) {
          points = loop2;
        } else {
          // Both same winding — keep the larger
          points = Math.abs(offsetSignedArea(loop1)) >= Math.abs(offsetSignedArea(loop2))
            ? loop1 : loop2;
        }

        found = true;
        break;
      }
    }

    if (!found) break;  // No more self-intersections
  }

  return points.length >= 3 ? points : null;
}

// --- Geometry helpers (scoped names to avoid collisions) ---

function offsetCentroid(pts) {
  var cx = 0, cy = 0;
  for (var i = 0; i < pts.length; i++) { cx += pts[i][0]; cy += pts[i][1]; }
  return [cx / pts.length, cy / pts.length];
}

function offsetSignedArea(pts) {
  var a = 0;
  for (var i = 0; i < pts.length; i++) {
    var p0 = pts[i], p1 = pts[(i + 1) % pts.length];
    a += p0[0] * p1[1] - p1[0] * p0[1];
  }
  return a * 0.5;
}

// Ray-casting point-in-polygon test
function offsetPointInPolygon(pt, poly) {
  var x = pt[0], y = pt[1];
  var inside = false;
  for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    var xi = poly[i][0], yi = poly[i][1];
    var xj = poly[j][0], yj = poly[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function offsetPointInPolygonOrOnEdge(pt, poly) {
  if (offsetPointOnPolygonEdge(pt, poly)) return true;
  return offsetPointInPolygon(pt, poly);
}

function offsetPointOnPolygonEdge(pt, poly) {
  for (var i = 0; i < poly.length; i++) {
    if (offsetPointOnSegment(pt, poly[i], poly[(i + 1) % poly.length], 1e-6)) return true;
  }
  return false;
}

function offsetPointOnSegment(pt, a, b, eps) {
  var dx = b[0] - a[0];
  var dy = b[1] - a[1];
  var len2 = dx * dx + dy * dy;
  if (len2 < eps * eps) {
    return (pt[0] - a[0]) * (pt[0] - a[0]) + (pt[1] - a[1]) * (pt[1] - a[1]) <= eps * eps;
  }

  var t = ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / len2;
  if (t < -eps || t > 1 + eps) return false;

  var projX = a[0] + dx * t;
  var projY = a[1] + dy * t;
  var errX = pt[0] - projX;
  var errY = pt[1] - projY;
  return errX * errX + errY * errY <= eps * eps;
}

// Line-line intersection (infinite lines through p0→p1 and p2→p3)
function offsetLineIntersect(p0, p1, p2, p3) {
  var d = (p0[0] - p1[0]) * (p2[1] - p3[1]) - (p0[1] - p1[1]) * (p2[0] - p3[0]);
  if (Math.abs(d) < 1e-10) return null;
  var t = ((p0[0] - p2[0]) * (p2[1] - p3[1]) - (p0[1] - p2[1]) * (p2[0] - p3[0])) / d;
  return [p0[0] + t * (p1[0] - p0[0]), p0[1] + t * (p1[1] - p0[1])];
}

// Segment-segment intersection (returns point only if strictly inside both segments)
function offsetSegmentIntersect(a, b, c, d) {
  var dx1 = b[0] - a[0], dy1 = b[1] - a[1];
  var dx2 = d[0] - c[0], dy2 = d[1] - c[1];
  var denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-10) return null;

  var t = ((c[0] - a[0]) * dy2 - (c[1] - a[1]) * dx2) / denom;
  var u = ((c[0] - a[0]) * dy1 - (c[1] - a[1]) * dx1) / denom;

  var eps = 1e-6;
  if (t > eps && t < 1 - eps && u > eps && u < 1 - eps) {
    return [a[0] + t * dx1, a[1] + t * dy1];
  }
  return null;
}

registerOffsetNode();
