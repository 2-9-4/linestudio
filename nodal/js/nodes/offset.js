// Offset/Inset closed polygons by fixed distance or gradient-sampled amount
function registerOffsetNode() {
  var layout = layoutNodeWithBottomInputs(1, 2, 1);  // 1 widget input (distance) + 1 extra widget (mode) + 2 non-widget inputs

  function OffsetNode() {
    // Mode combo (not connectable)
    this.addWidget("combo", "mode", "Fixed", { values: ["Fixed", "Gradient"] });

    // Distance widget input
    addWidgetInputs(this, [
      { name: "distance", type: 0, widgetType: "number", default: 5, options: { min: -100, max: 100, step: 1 } }
    ]);

    // Non-widget inputs
    this.addInput("cells", 0);
    this.addInput("gradient", 0);

    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  OffsetNode.title = "Offset";
  OffsetNode.min_height = layout.minHeight;
  OffsetNode.prototype.getConnectionPos = layout.getConnectionPos;

  OffsetNode.prototype.onExecute = function() {
    var mode = this.widgets[0].value;  // mode combo (widget 0)

    // distance: input slot 0 with fallback to widget 1
    var distanceConnected = this.getInputData(0);
    var distance = (distanceConnected != null) ? distanceConnected : this.widgets[1].value;

    var cells = this.getInputData(1);
    var gradient = this.getInputData(2);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    // Fallback gradient if not provided
    if (!gradient) {
      gradient = { tone: function() { return 0.5; } };
    }

    var result = [];

    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      var points = Voronoi.parsePathPoints(cell.d);

      // Skip open paths (less than 3 points or not closed)
      if (!points || points.length < 3) {
        result.push(cell);
        continue;
      }

      // Determine offset amount for this cell
      var offsetDist = distance;
      if (mode === "Gradient") {
        var centroid = computeCentroid(points);
        var tone = Voronoi.clamp(gradient.tone(centroid[0], centroid[1]), 0, 1);
        offsetDist = distance * tone;
      }

      // Offset the polygon
      var offsetPoints = offsetPolygon(points, offsetDist);
      if (offsetPoints && offsetPoints.length >= 3) {
        var newD = Voronoi.polygonPath(offsetPoints);
        result.push({
          d: newD,
          stroke: cell.stroke,
          strokeWidth: cell.strokeWidth
        });
      }
      // If offset fails or self-intersects, cell disappears (skip it entirely)
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/Offset", OffsetNode);
}

// Compute centroid of a point array
function computeCentroid(points) {
  if (!points || points.length === 0) return [0, 0];
  var cx = 0, cy = 0;
  for (var i = 0; i < points.length; i++) {
    cx += points[i][0];
    cy += points[i][1];
  }
  return [cx / points.length, cy / points.length];
}

// Offset a closed polygon by distance (positive = outward, negative = inward)
// Uses parallel offset algorithm: offset each edge, then find intersections
function offsetPolygon(points, distance) {
  if (!points || points.length < 3 || distance === 0) {
    return points;
  }

  // First, clean degenerate points (consecutive duplicates or near-duplicates)
  var cleanPoints = [];
  for (var i = 0; i < points.length; i++) {
    var p = points[i];
    var prev = cleanPoints.length > 0 ? cleanPoints[cleanPoints.length - 1] : null;
    if (!prev || Math.sqrt((p[0] - prev[0]) ** 2 + (p[1] - prev[1]) ** 2) > 1e-6) {
      cleanPoints.push(p);
    }
  }
  points = cleanPoints;

  if (points.length < 3) {
    return null;  // Degenerate polygon
  }

  // Compute original area to detect self-intersection later
  var originalArea = Math.abs(computeSignedArea(points));

  var n = points.length;

  // Step 1: Compute offset vertices by extending edges and finding intersections
  var offsetLines = [];

  for (var i = 0; i < n; i++) {
    var p0 = points[i];
    var p1 = points[(i + 1) % n];

    // Edge vector
    var dx = p1[0] - p0[0];
    var dy = p1[1] - p0[1];
    var edgeLen = Math.sqrt(dx * dx + dy * dy);

    if (edgeLen < 1e-6) {
      // Should not happen after cleaning, but handle safely
      offsetLines.push(null);
      continue;
    }

    // Perpendicular direction (outward normal for CCW polygon)
    // For CCW, normal is (-dy, dx) normalized
    var nx = -dy / edgeLen;
    var ny = dx / edgeLen;

    // Offset edge endpoints
    var offsetP0 = [p0[0] + nx * distance, p0[1] + ny * distance];
    var offsetP1 = [p1[0] + nx * distance, p1[1] + ny * distance];

    offsetLines.push({ p0: offsetP0, p1: offsetP1 });
  }

  // Step 2: Find intersections of adjacent offset edges
  var offsetPoints = [];

  for (var i = 0; i < n; i++) {
    var line1 = offsetLines[i];
    var line2 = offsetLines[(i + 1) % n];

    if (!line1 || !line2) continue;  // Skip degenerate edges

    // Find intersection of line1 (extended) and line2 (extended)
    var intersection = lineIntersection(
      line1.p0, line1.p1,
      line2.p0, line2.p1
    );

    if (intersection) {
      offsetPoints.push(intersection);
    } else {
      // If lines are parallel or degenerate, use endpoint
      offsetPoints.push(line1.p1);
    }
  }

  // Validate result: if area is too small or inverted, polygon has self-intersected
  // Skip it so the cell disappears gracefully as inset increases
  if (offsetPoints.length >= 3) {
    var resultArea = Math.abs(computeSignedArea(offsetPoints));
    // If area shrunk to less than 1% of original, polygon folded on itself
    if (resultArea > originalArea * 0.01) {
      return offsetPoints;
    }
  }

  // Self-intersecting or degenerate result—skip this cell
  return null;
}

// Compute signed area of polygon (shoelace formula)
function computeSignedArea(points) {
  var area = 0;
  for (var i = 0; i < points.length; i++) {
    var p0 = points[i];
    var p1 = points[(i + 1) % points.length];
    area += p0[0] * p1[1] - p1[0] * p0[1];
  }
  return area * 0.5;
}

// Find intersection of two lines defined by (p0, p1) and (p2, p3)
function lineIntersection(p0, p1, p2, p3) {
  var x1 = p0[0], y1 = p0[1];
  var x2 = p1[0], y2 = p1[1];
  var x3 = p2[0], y3 = p2[1];
  var x4 = p3[0], y4 = p3[1];

  var denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);

  if (Math.abs(denom) < 1e-6) {
    return null;  // Lines are parallel
  }

  var t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;

  var ix = x1 + t * (x2 - x1);
  var iy = y1 + t * (y2 - y1);

  return [ix, iy];
}

registerOffsetNode();
