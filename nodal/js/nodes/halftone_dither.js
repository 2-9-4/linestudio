// HalftoneDither — generates halftone dot patterns with gradient-controlled sizing
// Supports dots, squares, and diamonds; Bayer 4x4 dithering for smoother transitions

function registerHalftoneDitherNode() {
  // 9 widget inputs, 1 non-widget input (gradient), 2 extra widget rows (pattern + color)
  var layout = layoutNodeWithBottomInputs(9, 1, 2);

  function HalftoneDitherNode() {
    addWidgetInputs(this, [
      { name: "width",            type: 0, widgetType: "number", default: 400,  options: { min: 10, max: 2000, step: 10 } },
      { name: "height",           type: 0, widgetType: "number", default: 300,  options: { min: 10, max: 2000, step: 10 } },
      { name: "cell_size",        type: 0, widgetType: "number", default: 12,   options: { min: 2, max: 100, step: 1 } },
      { name: "size_min",         type: 0, widgetType: "number", default: 0.05, options: { min: 0, max: 1, step: 0.05 } },
      { name: "size_max",         type: 0, widgetType: "number", default: 0.9,  options: { min: 0, max: 1, step: 0.05 } },
      { name: "tone_gamma",       type: 0, widgetType: "number", default: 1.1,  options: { min: 0.5, max: 3, step: 0.1 } },
      { name: "dither_strength",  type: 0, widgetType: "number", default: 0.7,  options: { min: 0, max: 1, step: 0.1 } },
      { name: "fill",             type: 0, widgetType: "toggle", default: true },
      { name: "crop_overlaps",    type: 0, widgetType: "toggle", default: false },
    ]);
    this.addWidget("combo", "pattern", "dots", function () {}, { values: ["dots", "squares", "diamonds"] });
    this.addWidget("text", "color", "#000000", function () {});
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  HalftoneDitherNode.title = "HalftoneDither";
  HalftoneDitherNode.min_height = layout.minHeight;
  HalftoneDitherNode.prototype.getConnectionPos = layout.getConnectionPos;

  // Bayer 4x4 ordered dither matrix
  var BAYER4 = [
    [ 0,  8,  2, 10],
    [12,  4, 14,  6],
    [ 3, 11,  1,  9],
    [15,  7, 13,  5]
  ];

  function ditherValue(i, j) {
    return (BAYER4[j & 3][i & 3] + 0.5) / 16;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function clipPolygonToCell(points, left, top, right, bottom) {
    var boundaries = [
      { inside: function (p) { return p[0] >= left; }, edge: left, axis: 0 },
      { inside: function (p) { return p[0] <= right; }, edge: right, axis: 0 },
      { inside: function (p) { return p[1] >= top; }, edge: top, axis: 1 },
      { inside: function (p) { return p[1] <= bottom; }, edge: bottom, axis: 1 }
    ];
    boundaries.forEach(function (boundary) {
      var output = [];
      if (!points.length) return;
      var previous = points[points.length - 1];
      var previousInside = boundary.inside(previous);
      points.forEach(function (current) {
        var currentInside = boundary.inside(current);
        if (currentInside !== previousInside) {
          var otherAxis = 1 - boundary.axis;
          var t = (boundary.edge - previous[boundary.axis]) / (current[boundary.axis] - previous[boundary.axis]);
          var intersection = [];
          intersection[boundary.axis] = boundary.edge;
          intersection[otherAxis] = previous[otherAxis] + t * (current[otherAxis] - previous[otherAxis]);
          output.push(intersection);
        }
        if (currentInside) output.push(current);
        previous = current;
        previousInside = currentInside;
      });
      points = output;
    });
    return points;
  }

  HalftoneDitherNode.prototype.onExecute = function () {
    var width          = getWidgetInputValue(this, 0);
    var height         = getWidgetInputValue(this, 1);
    var cellSize       = getWidgetInputValue(this, 2);
    var sizeMin        = getWidgetInputValue(this, 3);
    var sizeMax        = getWidgetInputValue(this, 4);
    var toneGamma      = getWidgetInputValue(this, 5);
    var ditherStrength = getWidgetInputValue(this, 6);
    var fillEnabled    = getWidgetInputValue(this, 7);
    var cropOverlaps   = getWidgetInputValue(this, 8);

    // Extra (non-input) widgets start at index 9
    var pattern = this.widgets[9].value;
    var color   = this.widgets[10].value || "#000000";

    // Non-widget input: gradient (slot 9, after 9 widget inputs)
    var gradient = this.getInputData(9);
    if (!gradient) gradient = { tone: function () { return 0.5; } };

    cellSize = Math.max(2, cellSize);

    var cols = Math.ceil(width  / cellSize);
    var rows = Math.ceil(height / cellSize);
    var result = [];

    for (var row = 0; row < rows; row++) {
      for (var col = 0; col < cols; col++) {
        var x = (col + 0.5) * cellSize;
        var y = (row + 0.5) * cellSize;

        // Sample gradient and apply Bayer dithering
        var tone = clamp(gradient.tone(x, y), 0, 1);
        var dv   = ditherValue(col, row);
        tone = clamp(tone + (dv - 0.5) * ditherStrength, 0, 1);

        // Map tone to size: high tone = large dot
        var weight = Math.pow(tone, toneGamma);
        var size = (sizeMin + (sizeMax - sizeMin) * weight) * cellSize;
        if (size < 0.1) continue;

        var d;
        if (pattern === "dots") {
          var r = size * 0.5;
          if (cropOverlaps) {
            var circlePoints = [];
            for (var pointIndex = 0; pointIndex < 32; pointIndex++) {
              var angle = pointIndex / 32 * Math.PI * 2;
              circlePoints.push([x + Math.cos(angle) * r, y + Math.sin(angle) * r]);
            }
            circlePoints = clipPolygonToCell(circlePoints, x - cellSize * 0.5, y - cellSize * 0.5,
              x + cellSize * 0.5, y + cellSize * 0.5);
            if (circlePoints.length < 3) continue;
            d = "M " + circlePoints.map(function (point) {
              return point[0].toFixed(2) + " " + point[1].toFixed(2);
            }).join(" L ") + " Z";
          } else {
            // SVG circle approximated with two arcs
            d = "M " + (x - r).toFixed(2) + " " + y.toFixed(2) +
                " A " + r.toFixed(2) + " " + r.toFixed(2) + " 0 1 0 " + (x + r).toFixed(2) + " " + y.toFixed(2) +
                " A " + r.toFixed(2) + " " + r.toFixed(2) + " 0 1 0 " + (x - r).toFixed(2) + " " + y.toFixed(2) + " Z";
          }
        } else if (pattern === "squares") {
          var h = size * 0.5;
          d = "M " + (x - h).toFixed(2) + " " + (y - h).toFixed(2) +
              " L " + (x + h).toFixed(2) + " " + (y - h).toFixed(2) +
              " L " + (x + h).toFixed(2) + " " + (y + h).toFixed(2) +
              " L " + (x - h).toFixed(2) + " " + (y + h).toFixed(2) + " Z";
        } else {  // diamonds
          var h = size * 0.5;
          d = "M " + x.toFixed(2) + " " + (y - h).toFixed(2) +
              " L " + (x + h).toFixed(2) + " " + y.toFixed(2) +
              " L " + x.toFixed(2) + " " + (y + h).toFixed(2) +
              " L " + (x - h).toFixed(2) + " " + y.toFixed(2) + " Z";
        }

        result.push({ d: d, fill: fillEnabled ? color : "none", stroke: "none", strokeWidth: "0" });
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("generate/HalftoneDither", HalftoneDitherNode);
}
