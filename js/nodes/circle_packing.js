// Circle Packing node — largest-fit sphere packing with gradient-controlled radius

function registerCirclePackingNode() {
  var layout = layoutNodeWithBottomInputs(9, 1);  // 9 widget inputs, 1 non-widget input (gradient)

  function CirclePackingNode() {
    addWidgetInputs(this, [
      { name: "width",           type: 0, widgetType: "number", default: 800,   options: { min: 100,  max: 4000, step: 50  } },
      { name: "height",          type: 0, widgetType: "number", default: 600,   options: { min: 100,  max: 4000, step: 50  } },
      { name: "margin",          type: 0, widgetType: "number", default: 30,    options: { min: 0,    max: 200,  step: 5   } },
      { name: "min_radius",      type: 0, widgetType: "number", default: 2,     options: { min: 0.1,  max: 50,   step: 0.1 } },
      { name: "max_radius",      type: 0, widgetType: "number", default: 20,    options: { min: 1,    max: 100,  step: 1   } },
      { name: "attempts",        type: 0, widgetType: "number", default: 2000,  options: { min: 100,  max: 10000, step: 100 } },
      { name: "stroke",          type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width",    type: 0, widgetType: "number", default: 1,     options: { min: 0.1,  max: 10,   step: 0.1 } },
      { name: "seed",            type: 0, widgetType: "number", default: 0,     options: { min: 0,    max: 2147483647, step: 1 } },
    ]);

    // Add gradient input at bottom
    this.addInput("gradient", 0);

    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  CirclePackingNode.title = "Circle Packing";
  CirclePackingNode.min_height = layout.minHeight;
  CirclePackingNode.prototype.getConnectionPos = layout.getConnectionPos;

  CirclePackingNode.prototype.onExecute = function () {
    var width       = getWidgetInputValue(this, 0);
    var height      = getWidgetInputValue(this, 1);
    var margin      = getWidgetInputValue(this, 2);
    var minRadius   = getWidgetInputValue(this, 3);
    var maxRadius   = getWidgetInputValue(this, 4);
    var attempts    = Math.max(10, Math.round(getWidgetInputValue(this, 5)));
    var stroke      = getWidgetInputValue(this, 6);
    var strokeWidth = getWidgetInputValue(this, 7);
    var seed        = Math.floor(getWidgetInputValue(this, 8));
    var gradient    = this.getInputData(9);  // Optional gradient (after 9 widget inputs)

    var circles = CirclePackingNode.buildCircles(
      width, height, margin, attempts, minRadius, maxRadius, stroke, gradient, seed
    );

    var cells = [];
    for (var i = 0; i < circles.length; i++) {
      var c = circles[i];
      cells.push({
        d: CirclePackingNode.circlePath(c.cx, c.cy, c.radius),
        stroke: stroke,
        strokeWidth: strokeWidth.toFixed(2)
      });
    }

    this.setOutputData(0, cells);
  };

  CirclePackingNode.clamp = function(value, low, high) {
    return Math.max(low, Math.min(high, value));
  };

  CirclePackingNode.toneToRadius = function(tone, minRadius, maxRadius) {
    // tone comes pre-shaped by gradient (which may have Gamma node in pipeline)
    var normalizedTone = CirclePackingNode.clamp(tone, 0.0, 1.0);
    return maxRadius - (maxRadius - minRadius) * normalizedTone;
  };

  CirclePackingNode.circlePath = function(cx, cy, r) {
    var rFixed = r.toFixed(2);
    var cxFixed = cx.toFixed(2);
    var cyFixed = cy.toFixed(2);
    return (
      "M " + (cx + r).toFixed(2) + " " + cyFixed + " " +
      "A " + rFixed + " " + rFixed + " 0 1 0 " + (cx - r).toFixed(2) + " " + cyFixed + " " +
      "A " + rFixed + " " + rFixed + " 0 1 0 " + (cx + r).toFixed(2) + " " + cyFixed + " Z"
    );
  };

  CirclePackingNode.buildCircles = function(width, height, margin, attempts, minRadius, maxRadius, stroke, gradient, seed) {
    if (minRadius <= 0 || maxRadius <= 0) {
      throw new Error("Radii must be > 0.");
    }
    if (minRadius > maxRadius) {
      throw new Error("min_radius must be <= max_radius.");
    }

    var drawW = width - margin * 2;
    var drawH = height - margin * 2;
    if (drawW <= 0 || drawH <= 0) {
      throw new Error("Margins leave no drawable area.");
    }

    var left = margin;
    var right = width - margin;
    var top = margin;
    var bottom = height - margin;

    var circles = [];
    var spatialHash = new CirclePackingNode.SpatialHash(maxRadius * 1.25);
    var rng = new CirclePackingNode.Random(seed);
    var gap = 0;

    for (var attempt = 0; attempt < attempts; attempt++) {
      var bestX = 0;
      var bestY = 0;
      var bestRadius = -1;
      var bestScore = -1;

      // Sample focus_candidates random points and pick best relative fit
      var focusCandidates = 4;
      for (var cand = 0; cand < focusCandidates; cand++) {
        // Sample random point in bounds
        var x = left + rng.random() * drawW;
        var y = top + rng.random() * drawH;

        // Compute local max radius from gradient tone at (x, y)
        var tone = (height > 0) ? (y - top) / drawH : 0.5;
        if (gradient && gradient.tone) {
          tone = gradient.tone(x, y);
        }
        // Tone is already shaped by any Gamma node in the gradient pipeline
        var localMax = CirclePackingNode.toneToRadius(tone, minRadius, maxRadius);

        // Compute clearance (distance to boundary and nearest circle)
        var clearance = CirclePackingNode.localClearance(
          x, y, localMax, left, right, top, bottom, circles, spatialHash, maxRadius, minRadius
        );

        var radius = Math.min(localMax, clearance - gap);
        var score = (localMax > 1e-9) ? (radius / localMax) : 0;

        if (score > bestScore) {
          bestX = x;
          bestY = y;
          bestRadius = radius;
          bestScore = score;
        }

        if (bestScore >= 0.98) {
          break;  // Early exit if fit is good enough
        }
      }

      if (bestRadius < minRadius) {
        continue;  // Skip if circle is too small
      }

      circles.push({ cx: bestX, cy: bestY, radius: bestRadius });
      spatialHash.insert(circles.length - 1, { cx: bestX, cy: bestY, radius: bestRadius });
    }

    return circles;
  };

  CirclePackingNode.localClearance = function(x, y, localMaxRadius, left, right, top, bottom, circles, spatialHash, maxRadius, minRadius) {
    // Distance to boundary
    var clearance = Math.min(x - left, right - x, y - top, bottom - y);
    if (clearance <= 0) {
      return clearance;
    }

    // Distance to nearest circle
    var reach = Math.min(clearance, localMaxRadius) + maxRadius;
    var candidates = spatialHash.candidates(x, y, reach);
    for (var i = 0; i < candidates.length; i++) {
      var other = circles[candidates[i]];
      var dx = x - other.cx;
      var dy = y - other.cy;
      var d = Math.sqrt(dx * dx + dy * dy) - other.radius;
      if (d < clearance) {
        clearance = d;
        if (clearance <= minRadius) {
          break;
        }
      }
    }
    return clearance;
  };

  // Simple spatial hash for fast neighbor lookup
  CirclePackingNode.SpatialHash = function(cellSize) {
    this.cellSize = cellSize;
    this.cells = {};
  };

  CirclePackingNode.SpatialHash.prototype._key = function(x, y) {
    return Math.floor(x / this.cellSize) + "," + Math.floor(y / this.cellSize);
  };

  CirclePackingNode.SpatialHash.prototype.insert = function(index, circle) {
    var key = this._key(circle.cx, circle.cy);
    if (!this.cells[key]) {
      this.cells[key] = [];
    }
    this.cells[key].push(index);
  };

  CirclePackingNode.SpatialHash.prototype.candidates = function(x, y, reach) {
    var minX = Math.floor((x - reach) / this.cellSize);
    var maxX = Math.floor((x + reach) / this.cellSize);
    var minY = Math.floor((y - reach) / this.cellSize);
    var maxY = Math.floor((y + reach) / this.cellSize);
    var result = [];
    for (var cy = minY; cy <= maxY; cy++) {
      for (var cx = minX; cx <= maxX; cx++) {
        var key = cx + "," + cy;
        if (this.cells[key]) {
          result = result.concat(this.cells[key]);
        }
      }
    }
    return result;
  };

  // Seedable RNG for reproducibility
  CirclePackingNode.Random = function(seed) {
    this.seed = seed;
  };

  CirclePackingNode.Random.prototype.random = function() {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  };

  LiteGraph.registerNodeType("generate/CirclePacking", CirclePackingNode);
}
