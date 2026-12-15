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
// the polygon at any rotation. Uses sampling: test candidate center points and
// check if all 4 corners of the rotated square are inside the polygon.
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
// Samples candidate points and rotations; returns true if any configuration fits.
function squareFitsInPoly(poly, s) {
  if (poly.length < 3) return false;
  var area = Math.abs(Voronoi.polygonArea(poly));
  if (area < s * s) return false; // Too small overall
  
  // Compute bounding box for sampling
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (var i = 0; i < poly.length; i++) {
    if (poly[i][0] < minX) minX = poly[i][0];
    if (poly[i][1] < minY) minY = poly[i][1];
    if (poly[i][0] > maxX) maxX = poly[i][0];
    if (poly[i][1] > maxY) maxY = poly[i][1];
  }
  
  // Sample grid of candidate center points
  var half = s / 2;
  var maxDiag = Math.sqrt(2) * half; // Distance from center to corner
  var STEP = Math.max(2, s / 3); // Sample every s/3 units
  
  // Sample 5 angles from 0° to 45° (square symmetry)
  var ANGLES = 5;
  
  for (var cx = minX + maxDiag; cx <= maxX - maxDiag; cx += STEP) {
    for (var cy = minY + maxDiag; cy <= maxY - maxDiag; cy += STEP) {
      // Quick reject: center must be inside polygon
      if (!pointInPolygon(cx, cy, poly)) continue;
      
      // Test each angle
      for (var a = 0; a < ANGLES; a++) {
        var theta = (a / (ANGLES - 1)) * Math.PI / 4; // 0 to 45 degrees
        if (squareFitsAtPoint(poly, cx, cy, s, theta)) return true;
      }
    }
  }
  
  return false;
}

// Check if a square centered at (cx,cy) with side s at rotation theta fits inside poly
function squareFitsAtPoint(poly, cx, cy, s, theta) {
  var cosT = Math.cos(theta);
  var sinT = Math.sin(theta);
  var half = s / 2;
  
  // Compute 4 corners of rotated square
  var corners = [
    [cx + half * (cosT - sinT), cy + half * (sinT + cosT)], // top-right
    [cx + half * (-cosT - sinT), cy + half * (-sinT + cosT)], // top-left
    [cx + half * (-cosT + sinT), cy + half * (-sinT - cosT)], // bottom-left
    [cx + half * (cosT + sinT), cy + half * (sinT - cosT)] // bottom-right
  ];
  
  // All corners must be inside polygon
  for (var i = 0; i < 4; i++) {
    if (!pointInPolygon(corners[i][0], corners[i][1], poly)) return false;
  }
  
  return true;
}

// Ray-casting point-in-polygon test
function pointInPolygon(x, y, poly) {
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
