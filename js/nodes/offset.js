// Offset/Inset closed polygons by fixed distance or gradient-sampled amount
function registerOffsetNode() {
  var layout = layoutNodeWithBottomInputs(1, 2, 4);  // 1 widget input (distance) + 4 extra widgets (mode, clamp, round, resolution) + 2 non-widget inputs

  function OffsetNode() {
    this.addWidget("combo", "mode", "Fixed", { values: ["Fixed", "Gradient"] });
    this.addWidget("toggle", "clamp", false);
    this.addWidget("toggle", "round", false);
    this.addWidget("number", "resolution", 8, function () {}, { min: 2, max: 32, step: 1 });
    addWidgetInputs(this, [
      { name: "distance", type: 0, widgetType: "number", default: -5, options: { min: -100, max: 100, step: 1 } },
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
    var mode       = this.widgets[0].value;
    var clamp      = this.widgets[1].value;
    var round      = this.widgets[2].value;
    var resolution = Math.max(2, Math.round(this.widgets[3].value));
    var distConn   = this.getInputData(0);
    var distance   = (distConn != null) ? distConn : this.widgets[4].value;
    var cells      = this.getInputData(1);
    var gradient   = this.getInputData(2);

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
      var points = cell.points || Voronoi.parsePathPoints(cell.d);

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

      var offsetPoints = offsetPolygon(points, offsetDist, clamp, round, resolution);
      if (offsetPoints && offsetPoints.length >= 3) {
        result.push({
          d: Voronoi.polygonPath(offsetPoints),
          points: offsetPoints,
          stroke: cell.stroke,
          strokeWidth: cell.strokeWidth,
          fill: cell.fill,
          fillOpacity: cell.fillOpacity
        });
      }
      // Cell collapsed entirely — omit from output
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/Offset", OffsetNode);
}

function registerTopoRoundNode() {
  var layout = layoutNodeWithBottomInputs(1, 1, 2);  // 1 widget input (radius) + 2 extra widgets (mode, resolution) + 1 non-widget input

  function TopoRoundNode() {
    this.addWidget("combo", "mode", "Out-In", function () {}, { values: ["Out-In", "In-Out"] });
    this.addWidget("number", "resolution", 8, function () {}, { min: 2, max: 32, step: 1 });
    addWidgetInputs(this, [
      { name: "radius", type: 0, widgetType: "number", default: 10, options: { min: 0, max: 200, step: 0.5 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  TopoRoundNode.title = "TopoRound";
  TopoRoundNode.min_height = layout.minHeight;
  TopoRoundNode.prototype.getConnectionPos = layout.getConnectionPos;

  TopoRoundNode.prototype.onExecute = function () {
    var mode = this.widgets[0].value;
    var resolution = Math.max(2, Math.round(this.widgets[1].value));
    var radiusConn = this.getInputData(0);
    var radius = Math.max(0, radiusConn != null ? radiusConn : this.widgets[2].value);
    var cells = this.getInputData(1);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    if (radius <= 1e-9) {
      this.setOutputData(0, cells);
      return;
    }

    var result = [];

    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      var points = cell.points || Voronoi.parsePathPoints(cell.d);

      if (!points || points.length < 3) {
        result.push(cell);
        continue;
      }

      var roundedPoints = topologicalRoundPolygon(points, radius, mode, resolution);
      if (roundedPoints && roundedPoints.length >= 3) {
        result.push({
          d: Voronoi.polygonPath(roundedPoints),
          points: roundedPoints,
          stroke: cell.stroke,
          strokeWidth: cell.strokeWidth,
          fill: cell.fill,
          fillOpacity: cell.fillOpacity
        });
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/TopoRound", TopoRoundNode);
}

// --- Polygon offset algorithm ---

function topologicalRoundPolygon(points, radius, mode, resolution) {
  if (!points || points.length < 3) return points;

  var amount = Math.abs(radius);
  if (amount <= 1e-9) return points;

  var minAmount = Math.max(1e-4, amount * 0.01);
  for (var attempt = 0; attempt < 8 && amount >= minAmount; attempt++) {
    var result = topologicalRoundPolygonOnce(points, amount, mode, resolution);
    if (result && result.length >= 3) return result;
    amount *= 0.5;
  }

  return points;
}

function topologicalRoundPolygonOnce(points, amount, mode, resolution) {
  if (!points || points.length < 3) return points;
  if (amount <= 1e-9) return points;

  var firstDir = mode === "In-Out" ? "in" : "out";
  var secondDir = firstDir === "out" ? "in" : "out";

  var firstPass = topologicalRoundStep(points, amount, firstDir, true, resolution);
  if (!firstPass || firstPass.length < 3) return null;

  var secondPass = topologicalRoundStep(firstPass, amount, secondDir, false, resolution);
  return (secondPass && secondPass.length >= 3) ? secondPass : null;
}

function topologicalRoundStep(points, amount, direction, round, resolution) {
  var area = offsetSignedArea(points);
  if (Math.abs(area) < 1e-10) return null;

  var sign = area > 0 ? 1 : -1;
  var distance = (direction === "out" ? -sign : sign) * amount;
  var clamp = distance * sign > 0;
  return offsetPolygon(points, distance, clamp, round, resolution);
}

function offsetPolygon(points, distance, clamp, round, resolution) {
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
  // Remove closing duplicate: fillet polygons land entry[0] == exit[last] when
  // td values fully consume a shared edge. The last point equals the first but
  // they aren't adjacent in the array, so the loop above misses it. That
  // zero-length wrap-around edge gets normal [0,0], which breaks the miter at
  // vertex 0 and produces a spike at the original unshifted position.
  if (clean.length > 1) {
    var lp = clean[clean.length - 1], fp = clean[0];
    if ((lp[0]-fp[0])*(lp[0]-fp[0]) + (lp[1]-fp[1])*(lp[1]-fp[1]) <= 1e-9) {
      clean.pop();
    }
  }
  if (clean.length < 3) return null;

  var origArea = offsetSignedArea(clean);
  if (Math.abs(origArea) < 1e-10) return null;
  var origSign = origArea > 0 ? 1 : -1;
  var insetAmount = distance * origSign;
  var inset = insetAmount > 0;

  if (!clamp) return buildOffsetPolygon(clean, distance, origSign, round, resolution);

  var result = buildOffsetPolygon(clean, distance, origSign, round, resolution);
  return offsetPolygonPassesClamp(clean, result, origArea, origSign, inset, insetAmount) ? result : null;
}


function buildOffsetPolygon(clean, distance, origSign, round, resolution) {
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

  // For inset operations, detect concave corners where the miter would extend
  // as a spike outside the polygon. At those corners use a bevel (the two
  // offset-edge endpoints) instead of the miter point. This prevents huge
  // spikes whose crossings land near segment endpoints and are then missed by
  // the self-intersection resolver (especially at mild / nearly-straight corners).
  var isInset = distance * origSign > 0;

  var raw = [];
  for (var i = 0; i < n; i++) {
    var inEdge = (i - 1 + n) % n;
    var e1 = oEdges[inEdge];
    var e2 = oEdges[i];
    var pt = offsetLineIntersect(e1.p0, e1.p1, e2.p0, e2.p1);

    // Miter is valid when:
    //  1. Intersection exists.
    //  2. Miter stays within the miter limit (10× offset distance). This
    //     prevents extreme spikes at near-straight corners — including the
    //     fillet-polygon junction points where exit[k]==entry[k+1] ideally
    //     but floating-point leaves a tiny (~2°) turn whose miter ratio is
    //     ~57×, which the self-intersection resolver cannot fully clean up.
    //  3. For inset: the miter must also fall on the correct (inset) side.
    var mdx = pt ? pt[0] - clean[i][0] : 0;
    var mdy = pt ? pt[1] - clean[i][1] : 0;
    var useMiter = pt &&
      (mdx * mdx + mdy * mdy) <= distance * distance * 100 &&  // 10× limit
      (!isInset || (mdx * normals[i][0] + mdy * normals[i][1]) * distance >= 0);

    if (useMiter) {
      raw.push(pt);
    } else {
      // Bevel: push the two offset-edge endpoints. For nearly-parallel normals
      // these are nearly identical; for anti-parallel (180° turn) they span
      // the gap cleanly. Any residual crossings are handled by the resolver.
      //
      // If the bevel gap is tiny relative to the offset distance (< 10% of
      // |distance|), collapse it to the midpoint. This prevents near-collinear
      // junction vertices in fillet polygons from creating tiny micro-edges
      // that produce large near-endpoint intersections the resolver misses.
      var bDx = e2.p0[0] - e1.p1[0], bDy = e2.p0[1] - e1.p1[1];
      var bGap2 = bDx * bDx + bDy * bDy;
      var gapThresh = distance * distance * 0.01;  // (0.1 × |distance|)²
      if (bGap2 < gapThresh) {
        raw.push([(e1.p1[0] + e2.p0[0]) * 0.5, (e1.p1[1] + e2.p0[1]) * 0.5]);
      } else {
        raw.push(e1.p1);
        raw.push(e2.p0);
      }
    }
  }

  if (raw.length < 3) return null;

  // Step 2: Remove self-intersections on the sharp polygon — clean topology first.
  var result = removeSelfIntersections(raw, origSign);
  if (!result || result.length < 3) return null;

  // Step 2b: Remove hairpin vertices — near-antiparallel consecutive edges that
  // slipped through the intersection resolver (near-endpoint crossing, eps miss).
  // Run a second intersection pass afterward in case hairpin removal exposes new ones.
  result = removeHairpins(result);
  if (!result || result.length < 3) return null;
  result = removeSelfIntersections(result, origSign);
  if (!result || result.length < 3) return null;

  // Step 2c: Remove mild concave artifacts — vertices whose concave turn angle
  // is < 30°. These are resolver leftovers: when an arc section is fully
  // collapsed by the inward offset, the 3 polyline vertices form a tiny
  // near-degenerate triangle whose self-crossings land too close to segment
  // endpoints for the resolver to detect. The result is a small concave notch
  // (a "kink") that should not exist in a properly offset convex polygon.
  // We iterate to catch cascading artifacts exposed by each removal.
  result = removeConcaveArtifacts(result, origSign);
  if (!result || result.length < 3) return null;

  // Step 3: Round corners on the already-clean polygon.
  // offsetFillet handles both convex outward bumps and inset concave corners
  // equally: it only rounds corners where the tangent distance fits within the
  // adjacent edges, so it's safe regardless of offset direction.
  if (round && Math.abs(distance) > 1e-9) {
    result = offsetFillet(result, Math.abs(distance), resolution || 8);
  }

  return (result && result.length >= 3) ? result : null;
}

// Fillet pass applied to an already-offset polygon. Used for rounded insets:
// rounds each convex corner of the result with a circular arc of the given radius.
function offsetFillet(pts, radius, res) {
  var n = pts.length;
  if (n < 3) return pts;

  // Per-edge direction and length
  var edir = [], elen = [];
  for (var i = 0; i < n; i++) {
    var a = pts[i], b = pts[(i + 1) % n];
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var L = Math.sqrt(dx * dx + dy * dy);
    elen[i] = L;
    edir[i] = L > 1e-9 ? [dx / L, dy / L] : [0, 0];
  }

  // Compute tangent distances (stable cap: half each adjacent edge)
  var td = [], turn = [], denom = [];
  for (var c = 0; c < n; c++) {
    var inE = (c - 1 + n) % n;
    var id = edir[inE], od = edir[c];
    var cr = id[0] * od[1] - id[1] * od[0];
    var dt = id[0] * od[0] + id[1] * od[1];
    var d  = 1 - dt;
    turn[c] = cr; denom[c] = d;
    if (Math.abs(cr) < 1e-9 || d < 1e-9) { td[c] = 0; continue; }
    var ideal = radius * d / Math.abs(cr);
    td[c] = Math.min(ideal, elen[inE] * 0.5, elen[c] * 0.5);
  }

  // Iterative proportional resolution (same as fillet.js proportional mode)
  for (var iter = 0; iter < n * 4; iter++) {
    var changed = false;
    for (var e = 0; e < n; e++) {
      var nc = (e + 1) % n;
      var sum = td[e] + td[nc];
      if (sum <= elen[e] + 1e-9 || sum <= 1e-9) continue;
      var scale = elen[e] / sum;
      td[e] *= scale; td[nc] *= scale;
      changed = true;
    }
    if (!changed) break;
  }

  var result = [];
  function addPt(p) {
    if (!result.length || Math.abs(result[result.length-1][0]-p[0]) > 1e-6 || Math.abs(result[result.length-1][1]-p[1]) > 1e-6)
      result.push(p);
  }

  for (var k = 0; k < n; k++) {
    var p = pts[k];
    var inE = (k - 1 + n) % n;
    var id2 = edir[inE], od2 = edir[k];
    var tdk = td[k];

    if (tdk <= 1e-6 || Math.abs(turn[k]) <= 1e-9 || denom[k] <= 1e-9) {
      addPt([p[0], p[1]]); continue;
    }

    var entry = [p[0] - id2[0] * tdk, p[1] - id2[1] * tdk];
    var exit  = [p[0] + od2[0] * tdk, p[1] + od2[1] * tdk];
    var actualR = tdk * Math.abs(turn[k]) / denom[k];
    var ts = turn[k] >= 0 ? 1 : -1;
    var inN  = ts > 0 ? [-id2[1], id2[0]] : [id2[1], -id2[0]];
    var outN = ts > 0 ? [-od2[1], od2[0]] : [od2[1], -od2[0]];
    var c0 = [entry[0] + inN[0]*actualR, entry[1] + inN[1]*actualR];
    var c2 = [exit[0]  + outN[0]*actualR, exit[1]  + outN[1]*actualR];
    var center = offsetLineIntersect(
      c0, [c0[0] + id2[0], c0[1] + id2[1]],
      c2, [c2[0] + od2[0], c2[1] + od2[1]]
    );
    if (!center || !isFinite(center[0])) { addPt([p[0],p[1]]); continue; }

    var sv = [entry[0]-center[0], entry[1]-center[1]];
    var ev = [exit[0] -center[0], exit[1] -center[1]];
    var sa = Math.atan2(sv[1], sv[0]);
    var dot = (sv[0]*ev[0]+sv[1]*ev[1]) / (actualR*actualR);
    var arc = Math.acos(Voronoi.clamp(dot, -1, 1));
    if (!isFinite(arc) || arc < 1e-6) { addPt(entry); addPt(exit); continue; }
    if ((sv[0]*ev[1]-sv[1]*ev[0]) < 0) arc *= -1;

    addPt(entry);
    for (var s = 1; s <= res - 2; s++) {
      var a = sa + arc * (s / (res - 1));
      addPt([center[0] + Math.cos(a)*actualR, center[1] + Math.sin(a)*actualR]);
    }
    addPt(exit);
  }

  return result.length >= 3 ? result : pts;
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

// Remove hairpin vertices: consecutive edges that nearly reverse direction.
// These are always spike artifacts in offset polygons — the intersection
// resolver misses them when the crossing is within eps of a segment endpoint.
// We iteratively remove any vertex whose incoming and outgoing edges have
// dot product < -0.9 (turn angle > ~154°) until none remain.
function removeHairpins(points) {
  var pts = points.slice();
  var changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    var next = [];
    var n = pts.length;
    for (var i = 0; i < n; i++) {
      var prev = pts[(i - 1 + n) % n];
      var curr = pts[i];
      var nx   = pts[(i + 1) % n];
      var ax = curr[0] - prev[0], ay = curr[1] - prev[1];
      var bx = nx[0]  - curr[0], by = nx[1]  - curr[1];
      var la = Math.sqrt(ax*ax + ay*ay), lb = Math.sqrt(bx*bx + by*by);
      if (la < 1e-9 || lb < 1e-9) continue; // degenerate edge — skip vertex
      var dot = (ax*bx + ay*by) / (la * lb);
      if (dot < -0.9) {
        // Hairpin — drop this vertex
        changed = true;
      } else {
        next.push(curr);
      }
    }
    if (changed) pts = next;
  }
  return pts.length >= 3 ? pts : points;
}

// Remove mild concave artifacts left by the self-intersection resolver.
// When an arc section collapses fully under inward offset, its 3 polyline
// vertices form a tiny near-degenerate triangle. The crossings inside that
// triangle land too close to segment endpoints (t ≈ 0 or t ≈ 1) for the
// resolver to detect, leaving a small concave kink vertex in the output.
//
// We drop any vertex whose turn is concave (wrong winding) AND whose
// |sin(turn)| < sin(30°) ≈ 0.5 — meaning the concave deviation is mild
// enough to be an artifact rather than genuine geometry. Genuine concave
// corners in non-convex offset results have larger angles (> 30°).
// Iterates until stable.
function removeConcaveArtifacts(points, origSign) {
  var SIN_THRESH = 0.5; // sin(30°)
  var pts = points.slice();
  var changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    var n = pts.length;
    var next = [];
    for (var i = 0; i < n; i++) {
      var prev = pts[(i - 1 + n) % n];
      var curr = pts[i];
      var nxt  = pts[(i + 1) % n];
      var ax = curr[0] - prev[0], ay = curr[1] - prev[1];
      var bx = nxt[0]  - curr[0], by = nxt[1]  - curr[1];
      var cross = ax * by - ay * bx;
      var la = Math.sqrt(ax * ax + ay * ay);
      var lb = Math.sqrt(bx * bx + by * by);
      // Concave = wrong winding. Only remove if the concave angle is mild
      // (|sin| < 0.5 → turn angle between 0° and 30°).
      if (cross * origSign < 0 && la > 1e-9 && lb > 1e-9 &&
          Math.abs(cross) / (la * lb) < SIN_THRESH) {
        changed = true; // drop this vertex
      } else {
        next.push(curr);
      }
    }
    if (changed) pts = next;
  }
  return pts.length >= 3 ? pts : points;
}

// Iteratively find and resolve self-intersections.
// When two non-adjacent edges cross, split into two loops and keep the one
// with the correct winding (same as original). Repeat until clean.
function removeSelfIntersections(points, origSign) {
  var maxIter = points.length * 4;  // safety bound — arcs can add many intersection opportunities

  for (var iter = 0; iter < maxIter; iter++) {
    var n = points.length;
    if (n < 3) return null;

    var found = false;

    for (var i = 0; i < n && !found; i++) {
      var a = points[i];
      var b = points[(i + 1) % n];

      for (var j = i + 2; j < n; j++) {
        // Note: edge 0 and edge n-1 share vertex 0, but offsetSegmentIntersect
        // uses strict interior parameters (t>0, t<1, u>0, u<1), which naturally
        // excludes the shared endpoint. We no longer skip this pair so that a
        // genuine interior crossing at the seam (closing edge) is detected.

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

  // Use eps=0 (strict interior) — the adjacency gap (j >= i+2) already
  // prevents trivially-adjacent shared-vertex false positives. Near-endpoint
  // crossings are the exact case we need to catch to fix seam kinks.
  if (t > 0 && t < 1 && u > 0 && u < 1) {
    return [a[0] + t * dx1, a[1] + t * dy1];
  }
  return null;
}

registerOffsetNode();
registerTopoRoundNode();
