// Fill Color — sets fill color on SVG elements with gradient and palette support

function registerFillColorNode() {
  var layout = layoutNodeWithBottomInputs(2, 1, 2);  // 2 widget inputs, 1 non-widget input, 2 extra toggle rows

  function FillColorNode() {
    addWidgetInputs(this, [
      { name: "color_index", type: 0, widgetType: "number", default: 1, options: { min: 1, max: 20, step: 1 } },
      { name: "opacity", type: 0, widgetType: "number", default: 1.0, options: { min: 0, max: 1, step: 0.05 } },
    ]);
    this.addWidget("combo", "palette", "default", function () {}, { values: ["default", "warm", "cool", "earth", "vivid", "pastel", "monochrome"] });
    this.addWidget("toggle", "use_gradient", false, function () {}, { on: "on", off: "off" });
    this.addInput("cells", 0);
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  FillColorNode.title = "Fill Color";
  FillColorNode.min_height = layout.minHeight;
  FillColorNode.prototype.getConnectionPos = layout.getConnectionPos;

  // Pre-defined color palettes
  var PALETTES = {
    "default": [
      "#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f",
      "#edc948", "#b07aa1", "#ff9da7", "#9c755f", "#bab0ac",
      "#1f77b4", "#2ca02c", "#d62728", "#9467bd", "#8c564b"
    ],
    "warm": [
      "#ff6b6b", "#feca57", "#ff9ff3", "#f368e0", "#ff9f43",
      "#ee5a24", "#c23616", "#f0932b", "#eb4d4b", "#6ab04c"
    ],
    "cool": [
      "#4834d4", "#686de0", "#30336b", "#22a6b3", "#7ed6df",
      "#22a6b3", "#130f40", "#3c40c6", "#0fbcf9", "#0c2461"
    ],
    "earth": [
      "#8b4513", "#a0522d", "#cd853f", "#d2691e", "#daa520",
      "#556b2f", "#6b8e23", "#808000", "#9acd32", "#bdb76b"
    ],
    "vivid": [
      "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff",
      "#00ffff", "#ff6600", "#9900ff", "#009900", "#ff0099"
    ],
    "pastel": [
      "#ffb3ba", "#ffdfba", "#ffffba", "#baffc9", "#bae1ff",
      "#d4b3ff", "#ffb3e6", "#bae6e6", "#e6e6ba", "#e6baff"
    ],
    "monochrome": [
      "#000000", "#1a1a1a", "#333333", "#4d4d4d", "#666666",
      "#808080", "#999999", "#b3b3b3", "#cccccc", "#e6e6e6"
    ]
  };

  FillColorNode.prototype.onExecute = function () {
    var paletteName = this.widgets[2].value;
    var colorIndex = Math.max(1, Math.round(getWidgetInputValue(this, 0))) - 1;
    var opacity = getWidgetInputValue(this, 1);
    var useGradient = this.widgets[3].value;
    var cells = this.getInputData(2);
    var gradient = this.getInputData(3);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    // Get palette
    var palette = PALETTES[paletteName] || PALETTES["default"];
    var baseColor = palette[colorIndex % palette.length];

    // Parse base color to RGB
    var rgb = hexToRgb(baseColor);

    var result = [];
    for (var i = 0; i < cells.length; i++) {
      var cell = cells[i];
      var fillColor = baseColor;
      var fillOpacity = opacity;

      // If gradient is provided and enabled, modulate color based on gradient tone
      if (useGradient && gradient && gradient.tone) {
        // Parse path to get centroid for gradient sampling
        var points = Voronoi.parsePathPoints(cell.d);
        if (points.length > 0) {
          var centroid = computeCentroid(points);
          var tone = Voronoi.clamp(gradient.tone(centroid[0], centroid[1]), 0, 1);
          
          // Interpolate between base color and white based on tone
          var r = Math.round(rgb.r * (1 - tone) + 255 * tone);
          var g = Math.round(rgb.g * (1 - tone) + 255 * tone);
          var b = Math.round(rgb.b * (1 - tone) + 255 * tone);
          fillColor = rgbToHex(r, g, b);
        }
      }

      result.push({
        d: cell.d,
        stroke: cell.stroke || "none",
        strokeWidth: cell.strokeWidth || 0,
        fill: fillColor,
        fillOpacity: fillOpacity
      });
    }

    this.setOutputData(0, result);
  };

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

  // Helper: hex to RGB
  function hexToRgb(hex) {
    var result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
      r: parseInt(result[1], 16),
      g: parseInt(result[2], 16),
      b: parseInt(result[3], 16)
    } : { r: 0, g: 0, b: 0 };
  }

  // Helper: RGB to hex
  function rgbToHex(r, g, b) {
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  LiteGraph.registerNodeType("color/FillColor", FillColorNode);
}
