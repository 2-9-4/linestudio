// FilletCorners — rounds polygon corners using actual polyline points
// Short edges between two corners merge into a single cubic arc spanning both,
// so the fillet never disappears due to nearby corners.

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

  // Build the filleted polygon as actual [x,y] points.
  //
  // Normal corner: quadratic arc from entry (r back on incoming edge) to exit (r forward on outgoing edge).
  //
  // Merged pair: when the edge between two corners is shorter than 2*radius, those two
  // corners are replaced by a single cubic bezier arc — entry[A] → A → B → exit[B] —
  // so both corners stay visibly rounded regardless of how short the shared edge is.
  function filletPoints(points, radius, resolution) {
    var n = points.length;
    if (n < 3) return points;
    var res = Math.max(2, Math.round(resolution));

    // Per-edge geometry: direction (unit vector A→B) and length
    var edir = new Array(n), elen = new Array(n);
    for (var i = 0; i < n; i++) {
      var a = points[i], b = points[(i + 1) % n];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var L = Math.sqrt(dx * dx + dy * dy);
      elen[i] = L;
      edir[i] = L > 1e-9 ? [dx / L, dy / L] : [0, 0];
    }

    // Mark short edges that should be merged.
    // A "merged" edge means the two corners at its endpoints combine into one cubic arc.
    var merged = new Array(n).fill(false);
    for (var i = 0; i < n; i++) {
      if (elen[i] > 1e-9 && 2 * radius > elen[i]) merged[i] = true;
    }
    // Resolve consecutive merges greedily (two passes covers wrap-around)
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < n; i++) {
        if (merged[i] && merged[(i + 1) % n]) merged[(i + 1) % n] = false;
      }
    }

    // For each vertex, compute entry and exit points.
    // merged incoming edge → entry = vertex itself (the vertex is "second" in a merge, consumed).
    // merged outgoing edge → exit = vertex itself (arc is handled by the cubic starting here).
    // Otherwise: cap radius to half the edge length so entry/exit don't overshoot midpoint.
    var entryPt = new Array(n), exitPt = new Array(n);
    for (var i = 0; i < n; i++) {
      var p = points[i];
      var inEdge = (i - 1 + n) % n;
      var r_in  = merged[inEdge] ? 0 : (elen[inEdge] > 1e-9 ? Math.min(radius, elen[inEdge] / 2) : 0);
      var r_out = merged[i]      ? 0 : (elen[i]      > 1e-9 ? Math.min(radius, elen[i]      / 2) : 0);
      // entry: walk back along INCOMING edge direction
      var din = edir[inEdge];
      entryPt[i] = [p[0] - din[0] * r_in,  p[1] - din[1] * r_in];
      // exit: walk forward along OUTGOING edge direction
      var dout = edir[i];
      exitPt[i]  = [p[0] + dout[0] * r_out, p[1] + dout[1] * r_out];
    }

    // Find a starting vertex whose incoming edge is NOT merged, so we never
    // start mid-way through a merged pair.
    var start = 0;
    for (var k = 0; k < n; k++) {
      if (!merged[(k - 1 + n) % n]) { start = k; break; }
    }

    // Collect arc descriptors in path order
    var arcs = [];
    var consumed = new Array(n).fill(false);
    for (var step = 0; step < n; step++) {
      var i = (start + step) % n;
      if (consumed[i]) continue;
      var j = (i + 1) % n;
      if (merged[i]) {
        // Cubic spanning corners i and j
        arcs.push({ cubic: true, P0: entryPt[i], P1: points[i], P2: points[j], P3: exitPt[j] });
        consumed[j] = true;
      } else {
        // Quadratic at corner i
        arcs.push({ cubic: false, P0: entryPt[i], P1: points[i], P2: exitPt[i] });
      }
    }

    // Tessellate arcs into actual points
    var result = [];
    for (var a = 0; a < arcs.length; a++) {
      var arc = arcs[a];
      // Arc start → implicit straight line from previous arc's end
      result.push(arc.P0);

      if (!arc.cubic) {
        // Quadratic bezier: sample t = 1/(res-1) … (res-2)/(res-1)
        var P0 = arc.P0, P1 = arc.P1, P2 = arc.P2;
        for (var s = 1; s <= res - 2; s++) {
          var t = s / (res - 1), mt = 1 - t;
          result.push([mt * mt * P0[0] + 2 * mt * t * P1[0] + t * t * P2[0],
                       mt * mt * P0[1] + 2 * mt * t * P1[1] + t * t * P2[1]]);
        }
        result.push(P2);
      } else {
        // Cubic bezier spanning two merged corners: sample t = 1/(res-1) … (res-2)/(res-1)
        var P0 = arc.P0, P1 = arc.P1, P2 = arc.P2, P3 = arc.P3;
        for (var s = 1; s <= res - 2; s++) {
          var t = s / (res - 1), mt = 1 - t;
          result.push([mt*mt*mt*P0[0] + 3*mt*mt*t*P1[0] + 3*mt*t*t*P2[0] + t*t*t*P3[0],
                       mt*mt*mt*P0[1] + 3*mt*mt*t*P1[1] + 3*mt*t*t*P2[1] + t*t*t*P3[1]]);
        }
        result.push(P3);
      }
    }

    return result;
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
