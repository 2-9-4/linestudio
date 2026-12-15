// HatchFill — fills closed cells with hatch lines
// Angle and spacing controlled by gradients, sampled at cell centroid

function registerHatchFillNode() {
  var layout = layoutNodeWithBottomInputs(4, 3);

  function HatchFillNode() {
    addWidgetInputs(this, [
      { name: "base_angle",   type: 0, widgetType: "number", default: 45, options: { min: 0, max: 360, step: 1 } },
      { name: "angle_range",  type: 0, widgetType: "number", default: 90, options: { min: 0, max: 180, step: 1 } },
      { name: "spacing_min",  type: 0, widgetType: "number", default: 5, options: { min: 1, max: 100, step: 1 } },
      { name: "spacing_max",  type: 0, widgetType: "number", default: 20, options: { min: 1, max: 200, step: 1 } },
    ]);
    this.addInput("cells", 0);
    this.addInput("angle_grad", 0);
    this.addInput("spacing_grad", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  HatchFillNode.title = "HatchFill";
  HatchFillNode.min_height = layout.minHeight;
  HatchFillNode.prototype.getConnectionPos = layout.getConnectionPos;

  // Helper: compute centroid of polygon points
  function computeCentroid(points) {
    if (!points || points.length === 0) return [0, 0];
    var cx = 0, cy = 0;
    for (var i = 0; i < points.length; i++) {
      cx += points[i][0];
      cy += points[i][1];
    }
    return [cx / points.length, cy / points.length];
  }

  // Helper: rotate point around center by angle (in radians)
  function rotatePoint(pt, cx, cy, angleRad) {
    var cos = Math.cos(angleRad);
    var sin = Math.sin(angleRad);
    var dx = pt[0] - cx;
    var dy = pt[1] - cy;
    return [
      cx + dx * cos - dy * sin,
      cy + dx * sin + dy * cos
    ];
  }

  // Helper: find x-intersections of horizontal line y with polygon edges
  function findScanlineIntersections(points, y) {
    var xs = [];
    var n = points.length;
    for (var i = 0; i < n; i++) {
      var p1 = points[i];
      var p2 = points[(i + 1) % n];

      // Check if horizontal line y intersects edge [p1, p2]
      if ((p1[1] <= y && p2[1] > y) || (p2[1] <= y && p1[1] > y)) {
        var t = (y - p1[1]) / (p2[1] - p1[1]);
        xs.push(p1[0] + t * (p2[0] - p1[0]));
      }
    }
    return xs.sort(function (a, b) { return a - b; });
  }

  // Generate hatch lines for a rotated polygon
  function generateHatchLines(rotatedPoints, spacing) {
    if (rotatedPoints.length < 3) return [];

    // Find bounding box of rotated polygon
    var minY = rotatedPoints[0][1];
    var maxY = rotatedPoints[0][1];
    for (var i = 1; i < rotatedPoints.length; i++) {
      minY = Math.min(minY, rotatedPoints[i][1]);
      maxY = Math.max(maxY, rotatedPoints[i][1]);
    }

    var lines = [];
    var y = minY + spacing * 0.5;
    while (y < maxY) {
      var xs = findScanlineIntersections(rotatedPoints, y);
      // Even-odd pairing: pairs [0,1], [2,3], etc.
      for (var i = 0; i + 1 < xs.length; i += 2) {
        lines.push([[xs[i], y], [xs[i + 1], y]]);
      }
      y += spacing;
    }
    return lines;
  }

  HatchFillNode.prototype.onExecute = function () {
    var baseAngle = getWidgetInputValue(this, 0);
    var angleRange = getWidgetInputValue(this, 1);
    var spacingMin = getWidgetInputValue(this, 2);
    var spacingMax = getWidgetInputValue(this, 3);
    var cells = this.getInputData(4);
    var angleGrad = this.getInputData(5);
    var spacingGrad = this.getInputData(6);

    // Fallback gradients
    if (!angleGrad) angleGrad = { tone: function () { return 0.5; } };
    if (!spacingGrad) spacingGrad = { tone: function () { return 0.5; } };

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];

    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];

      // Skip open (non-closed) paths
      if (!/[Zz]\s*$/.test(cell.d)) {
        continue;
      }

      var points = Voronoi.parsePathPoints(cell.d);
      if (points.length < 3) continue;

      // Compute centroid
      var centroid = computeCentroid(points);
      var cx = centroid[0];
      var cy = centroid[1];

      // Sample gradients at centroid
      var toneA = Voronoi.clamp(angleGrad.tone(cx, cy), 0, 1);
      var toneS = Voronoi.clamp(spacingGrad.tone(cx, cy), 0, 1);

      // Compute angle and spacing
      var angle = baseAngle + toneA * angleRange;
      var angleRad = (angle % 360) * Math.PI / 180;
      var spacing = spacingMin + toneS * (spacingMax - spacingMin);

      // Rotate polygon to axis-aligned
      var rotatedPoints = [];
      for (var pi = 0; pi < points.length; pi++) {
        rotatedPoints.push(rotatePoint(points[pi], cx, cy, -angleRad));
      }

      // Generate hatch lines in rotated space
      var hatchLines = generateHatchLines(rotatedPoints, spacing);

      // Rotate lines back and emit as open-path cells
      for (var li = 0; li < hatchLines.length; li++) {
        var line = hatchLines[li];
        var p1 = rotatePoint(line[0], cx, cy, angleRad);
        var p2 = rotatePoint(line[1], cx, cy, angleRad);

        var d = "M " + p1[0].toFixed(2) + " " + p1[1].toFixed(2) +
                " L " + p2[0].toFixed(2) + " " + p2[1].toFixed(2);

        result.push({
          d: d,
          stroke: cell.stroke,
          strokeWidth: cell.strokeWidth
        });
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/HatchFill", HatchFillNode);
}
