// fitness/* nodes — cell quality evaluators
// Each outputs a { test(polygon) → bool } object. true = cell passes.

function registerMinAreaFitnessNode() {
  function MinAreaNode() {
    addWidgetInputs(this, [
      { name: "min_area", type: 0, widgetType: "number", default: 100, options: { min: 0, max: 10000, step: 10 } },
    ]);
    this.addOutput("fitness", 0);
    this.size = [160, 50];
  }
  MinAreaNode.title = "Min Area";
  MinAreaNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };
  MinAreaNode.prototype.onExecute = function () {
    var minArea = getWidgetInputValue(this, 0);
    this.setOutputData(0, {
      test: function (poly) {
        return Math.abs(Voronoi.polygonArea(poly)) >= minArea;
      }
    });
  };
  LiteGraph.registerNodeType("fitness/MinArea", MinAreaNode);
}


function registerMinAspectFitnessNode() {
  function MinAspectNode() {
    addWidgetInputs(this, [
      { name: "min_aspect", type: 0, widgetType: "number", default: 0.2, options: { min: 0, max: 1, step: 0.01 } },
    ]);
    this.addOutput("fitness", 0);
    this.size = [160, 50];
  }
  MinAspectNode.title = "Min Aspect";
  MinAspectNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };
  MinAspectNode.prototype.onExecute = function () {
    var minAspect = getWidgetInputValue(this, 0);
    this.setOutputData(0, {
      test: function (poly) {
        return polygonAspectRatio(poly) >= minAspect;
      }
    });
  };
  LiteGraph.registerNodeType("fitness/MinAspect", MinAspectNode);
}


// Combines up to 4 fitness evaluators — all must pass (AND)
function registerAllFitnessNode() {
  var layout = layoutNodeWithBottomInputs(1, 4);

  function AllFitnessNode() {
    addWidgetInputs(this, [
      { name: "count", type: 0, widgetType: "number", default: 2, options: { min: 2, max: 4, step: 1 } },
    ]);
    this.addInput("fitness_1", 0);
    this.addInput("fitness_2", 0);
    this.addInput("fitness_3", 0);
    this.addInput("fitness_4", 0);
    this.addOutput("fitness", 0);
    this.size = [160, layout.minHeight];
  }
  AllFitnessNode.title = "All Fitness";
  AllFitnessNode.min_height = layout.minHeight;
  AllFitnessNode.prototype.getConnectionPos = layout.getConnectionPos;
  AllFitnessNode.prototype.onExecute = function () {
    var count = Math.max(2, Math.min(4, Math.round(getWidgetInputValue(this, 0))));
    var evaluators = [];
    for (var i = 1; i <= count; i++) {
      var f = this.getInputData(i);
      if (f) evaluators.push(f);
    }
    this.setOutputData(0, {
      test: function (poly) {
        for (var i = 0; i < evaluators.length; i++) {
          if (!evaluators[i].test(poly)) return false;
        }
        return true;
      }
    });
  };
  LiteGraph.registerNodeType("fitness/All", AllFitnessNode);
}


// Fits Square — passes if a square of the given side length fits anywhere inside
// the polygon at any rotation. Uses Minkowski erosion: for each candidate angle,
// contract each polygon edge inward by the amount the rotated square projects onto
// that normal. If the contracted region is non-empty, the square fits.
function registerFitsSquareFitnessNode() {
  function FitsSquareNode() {
    addWidgetInputs(this, [
      { name: "size", type: 0, widgetType: "number", default: 20, options: { min: 1, max: 2000, step: 1 } },
    ]);
    this.addOutput("fitness", 0);
    this.size = [160, 50];
  }
  FitsSquareNode.title = "Fits Square";
  FitsSquareNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };
  FitsSquareNode.prototype.onExecute = function () {
    var size = getWidgetInputValue(this, 0);
    this.setOutputData(0, {
      test: function (poly) { return squareFitsInPoly(poly, size); }
    });
  };
  LiteGraph.registerNodeType("fitness/FitsSquare", FitsSquareNode);
}

// Check if a square of side s fits inside poly at any rotation.
// Samples 10 angles 0°–45° (full range due to square symmetry).
function squareFitsInPoly(poly, s) {
  if (poly.length < 3) return false;
  var edges = polyOutwardEdges(poly);
  if (edges.length < 3) return false;
  var STEPS = 10;
  for (var k = 0; k <= STEPS; k++) {
    var theta = (k / STEPS) * Math.PI / 4; // 0° to 45°
    if (squareFitsAtAngle(edges, s, theta)) return true;
  }
  return false;
}

// For a square at rotation theta, the feasible center region is the polygon
// eroded by the square. Each edge with outward normal (nx,ny) and offset c
// is contracted by s/2 * (|nx·cosθ + ny·sinθ| + |-nx·sinθ + ny·cosθ|).
// If the eroded region has positive area, the square fits.
function squareFitsAtAngle(edges, s, theta) {
  var cosT = Math.cos(theta), sinT = Math.sin(theta);
  var half = s / 2;
  var INF = 1e8;
  var region = [[-INF, -INF], [INF, -INF], [INF, INF], [-INF, INF]];
  for (var i = 0; i < edges.length; i++) {
    var nx = edges[i].nx, ny = edges[i].ny;
    var proj1 = Math.abs(nx * cosT + ny * sinT);
    var proj2 = Math.abs(-nx * sinT + ny * cosT);
    var c = edges[i].c - half * (proj1 + proj2);
    region = Voronoi.clipPolygonHalfplane(region, nx, ny, c);
    if (region.length < 3) return false;
  }
  return Math.abs(Voronoi.polygonArea(region)) > 1e-6;
}

// Extract outward edge normals from a polygon.
// Handles both CW (screen coords, area > 0) and CCW windings.
function polyOutwardEdges(poly) {
  var area = 0;
  for (var i = 0; i < poly.length; i++) {
    var j = (i + 1) % poly.length;
    area += poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
  }
  var sign = area > 0 ? 1 : -1; // CW in screen coords → sign=+1 → outward = (dy,-dx)/len
  var edges = [];
  for (var i = 0; i < poly.length; i++) {
    var j = (i + 1) % poly.length;
    var dx = poly[j][0] - poly[i][0];
    var dy = poly[j][1] - poly[i][1];
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-10) continue;
    var nx = sign * dy / len;
    var ny = sign * (-dx) / len;
    edges.push({ nx: nx, ny: ny, c: nx * poly[i][0] + ny * poly[i][1] });
  }
  return edges;
}


// Aspect ratio: min vertex distance from centroid / max vertex distance (0–1).
// 1 = perfectly regular, near 0 = thin sliver.
function polygonAspectRatio(poly) {
  var cx = 0, cy = 0;
  for (var i = 0; i < poly.length; i++) { cx += poly[i][0]; cy += poly[i][1]; }
  cx /= poly.length;
  cy /= poly.length;
  var minR = Infinity, maxR = 0;
  for (var i = 0; i < poly.length; i++) {
    var dx = poly[i][0] - cx, dy = poly[i][1] - cy;
    var r = Math.sqrt(dx * dx + dy * dy);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
  }
  return maxR > 1e-6 ? minR / maxR : 1;
}
