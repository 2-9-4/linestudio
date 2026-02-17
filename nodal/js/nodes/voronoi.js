// Voronoi Fracture — samples sites, computes cells, outputs SVG paths
// Voronoi Crackle — jitters cell edges proportional to gradient, outputs SVG
// Cell Colors — assigns random palette colors to cell paths

function registerVoronoiFractureNode() {
  function VoronoiFractureNode() {
    addWidgetInputs(this, [
      { name: "width",        type: 0, widgetType: "number", default: 900,      options: { min: 10, max: 4000, step: 10 } },
      { name: "height",       type: 0, widgetType: "number", default: 700,      options: { min: 10, max: 4000, step: 10 } },
      { name: "margin",       type: 0, widgetType: "number", default: 30,       options: { min: 0, max: 500, step: 1 } },
      { name: "cells",        type: 0, widgetType: "number", default: 200,      options: { min: 1, max: 2000, step: 1 } },
      { name: "min_dist",     type: 0, widgetType: "number", default: 14,       options: { min: 1, max: 200, step: 1 } },
      { name: "max_dist",     type: 0, widgetType: "number", default: 52,       options: { min: 1, max: 400, step: 1 } },
      { name: "seed",         type: 0, widgetType: "number", default: 42,       options: { min: 0, max: 99999, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5,      options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    // Non-widget input at bottom
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);

    // Use layout helper — 9 widgets + 1 non-widget input
    var layout = layoutNodeWithBottomInputs(9, 1);
    this.size = layout.recommendedSize;
    this._layoutGetConnectionPos = layout.getConnectionPos;
  }

  VoronoiFractureNode.title = "Voronoi Fracture";

  VoronoiFractureNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return this._layoutGetConnectionPos.call(this, is_input, slot, out);
  };

  VoronoiFractureNode.prototype.onExecute = function () {
    var gradient = this.getInputData(9);
    if (!gradient) {
      gradient = { kind: "uniform", tone: function () { return 0.5; } };
    }

    var w       = getWidgetInputValue(this, 0);
    var h       = getWidgetInputValue(this, 1);
    var margin  = getWidgetInputValue(this, 2);
    var target  = getWidgetInputValue(this, 3);
    var minDist = getWidgetInputValue(this, 4);
    var maxDist = getWidgetInputValue(this, 5);
    var seed    = getWidgetInputValue(this, 6);
    var stroke  = getWidgetInputValue(this, 7);
    var sw      = getWidgetInputValue(this, 8);

    var boundary = Voronoi.makeBoundaryRect(w, h, margin);
    var basePoly = Voronoi.boundaryPolygon(boundary, 4);
    var sites = Voronoi.sampleSites(
      boundary, gradient, minDist, maxDist, 1.0, "dark",
      target, target * 200, seed
    );
    var cells = Voronoi.computeCells(sites, basePoly);

    var pathData = [];
    for (var i = 0; i < cells.length; i++) {
      var d = Voronoi.polygonPath(cells[i].polygon);
      if (d) pathData.push({ d: d, stroke: stroke, strokeWidth: String(sw) });
    }

    this.setOutputData(0, pathData);
  };

  LiteGraph.registerNodeType("generate/VoronoiFracture", VoronoiFractureNode);
}


function registerLineCrackleNode() {
  function LineCrackleNode() {
    addWidgetInputs(this, [
      { name: "jitter_min", type: 0, widgetType: "number", default: 0.4, options: { min: 0, max: 20, step: 0.1 } },
      { name: "jitter_max", type: 0, widgetType: "number", default: 6.0, options: { min: 0, max: 50, step: 0.1 } },
      { name: "segment",    type: 0, widgetType: "number", default: 6,   options: { min: 1, max: 30, step: 1 } },
    ]);
    // Non-widget inputs at bottom
    this.addInput("cells", 0);
    this.addInput("amplitude", 0);
    this.addInput("noise", 0);
    this.addOutput("svg_element", 0);

    // Use layout helper for robust positioning
    var layout = layoutNodeWithBottomInputs(3, 3);
    this.size = layout.recommendedSize;
    this._layoutGetConnectionPos = layout.getConnectionPos;
  }

  LineCrackleNode.title = "Line Crackle";

  LineCrackleNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return this._layoutGetConnectionPos.call(this, is_input, slot, out);
  };

  LineCrackleNode.prototype.onExecute = function () {
    var cells           = this.getInputData(3);
    var ampGradient     = this.getInputData(4);
    var noiseGradient   = this.getInputData(5);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    if (!ampGradient) {
      ampGradient = { kind: "uniform", tone: function () { return 0.5; } };
    }
    if (!noiseGradient) {
      noiseGradient = { kind: "uniform", tone: function () { return 0.5; } };
    }

    var jitterMin = getWidgetInputValue(this, 0);
    var jitterMax = getWidgetInputValue(this, 1);
    var segment   = getWidgetInputValue(this, 2);

    var result = [];

    for (var ci = 0; ci < cells.length; ci++) {
      var cell = cells[ci];
      var poly = cell.points || Voronoi.parsePathPoints(cell.d);
      if (poly.length < 3) continue;

      var jittered = [];
      for (var ei = 0; ei < poly.length; ei++) {
        var a = poly[ei];
        var b = poly[(ei + 1) % poly.length];
        var pts = jitterEdgeWithGradients(
          a, b, ampGradient, noiseGradient, 1.0, "dark", segment,
          jitterMin, jitterMax
        );
        if (ei > 0 && pts.length > 0) pts = pts.slice(1);
        for (var pi = 0; pi < pts.length; pi++) jittered.push(pts[pi]);
      }

      if (jittered.length > 2) {
        result.push({
          d: Voronoi.polygonPath(jittered),
          stroke: cell.stroke,
          strokeWidth: cell.strokeWidth
        });
      }
    }

    this.setOutputData(0, result);
  };

  // Helper: jitter edge using amplitude and noise gradients
  function jitterEdgeWithGradients(a, b, ampGradient, noiseGradient, gamma, mode, segment, minAmp, maxAmp) {
    var ax = a[0], ay = a[1], bx = b[0], by = b[1];
    var dx = bx - ax, dy = by - ay;
    var length = Math.hypot(dx, dy);
    if (length <= 1e-6) return [a];
    var ux = dx / length, uy = dy / length;
    var nx = -uy, ny = ux;
    var step = Math.max(1, segment);
    var steps = Math.max(2, Math.floor(length / step) + 1);
    var pts = [];
    for (var i = 0; i < steps; i++) {
      var t = i / (steps - 1);
      var px = ax + dx * t;
      var py = ay + dy * t;
      // Amplitude modulation from ampGradient
      var ampTone = Voronoi.clamp(ampGradient.tone(px, py), 0, 1);
      var w = mode === "dark" ? ampTone : (1 - ampTone);
      var amp = minAmp + (maxAmp - minAmp) * Math.pow(w, gamma);
      // Noise from noiseGradient
      var nval = Voronoi.clamp(noiseGradient.tone(px, py), 0, 1) * 2 - 1;  // Convert back to [-1, 1]
      var offset = nval * amp;
      pts.push([px + nx * offset, py + ny * offset]);
    }
    return pts;
  }

  LiteGraph.registerNodeType("deform/LineCrackle", LineCrackleNode);
}


function registerCellColorsNode() {
  function CellColorsNode() {
    addWidgetInputs(this, [
      { name: "colors", type: 0, widgetType: "number", default: 5,  options: { min: 1, max: 30, step: 1 } },
      { name: "seed",   type: 0, widgetType: "number", default: 44, options: { min: 0, max: 99999, step: 1 } },
    ]);
    this.addWidget("combo", "mode", "random", function () {}, { values: ["random", "gradient"] });
    // Non-widget inputs at bottom
    this.addInput("cells", 0);
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);

    // 2 widget inputs (colors, seed) + 1 combo widget + 2 non-widget inputs
    // Total height: 2*24 (widgets) + 24 (combo) + 15 (pad) + 25*2 (inputs) = 131 → use 160
    this.size = [210, 160];
  }

  CellColorsNode.title = "Cell Colors";

  CellColorsNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    var H = LiteGraph.NODE_WIDGET_HEIGHT; // 20
    var gap = 4;
    var widgetSpacing = H + gap; // 24

    if (is_input) {
      // Slots 0, 1: widget-aligned (colors, seed)
      if (slot < 2) {
        var widgetY = 2 + slot * widgetSpacing + H * 0.5;
        out[0] = this.pos[0];
        out[1] = this.pos[1] + widgetY;
        return out;
      }
      // Slots 2, 3: non-widget inputs (cells, gradient), positioned after 3 widget rows + padding
      var afterWidgets = 2 + 3 * widgetSpacing;  // After colors, seed, combo
      var nonWidgetIndex = slot - 2;
      var inputY = afterWidgets + 15 + nonWidgetIndex * 25;
      out[0] = this.pos[0];
      out[1] = this.pos[1] + inputY;
      return out;
    }

    // Output on right
    out[0] = this.pos[0] + this.size[0];
    out[1] = this.pos[1] + this.size[1] - 10;
    return out;
  };

  CellColorsNode.prototype.onExecute = function () {
    var numColors = getWidgetInputValue(this, 0);
    var seed      = getWidgetInputValue(this, 1);
    var mode      = this.widgets[2].value;
    var cells     = this.getInputData(2);
    var gradient  = this.getInputData(3);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    var palette = Voronoi.paletteColors(Math.max(1, Math.round(numColors)));
    var result = [];

    if (mode === "random") {
      // Random mode: use seed-based RNG
      var rng = Voronoi.mulberry32(seed);
      for (var i = 0; i < cells.length; i++) {
        result.push({
          d: cells[i].d,
          stroke: palette[(rng() * palette.length) | 0],
          strokeWidth: cells[i].strokeWidth
        });
      }
    } else {
      // Gradient mode: use gradient to assign colors
      if (!gradient) {
        gradient = { kind: "uniform", tone: function () { return 0.5; } };
      }

      for (var i = 0; i < cells.length; i++) {
        // Calculate cell center to sample gradient
        var pts = Voronoi.parsePathPoints(cells[i].d);
        var cx = 0, cy = 0;
        for (var pi = 0; pi < pts.length; pi++) {
          cx += pts[pi][0];
          cy += pts[pi][1];
        }
        cx /= pts.length;
        cy /= pts.length;

        // Sample gradient at cell center
        var tone = Voronoi.clamp(gradient.tone(cx, cy), 0, 1);
        var colorIdx = Math.floor(tone * palette.length);
        colorIdx = Math.min(colorIdx, palette.length - 1);

        result.push({
          d: cells[i].d,
          stroke: palette[colorIdx],
          strokeWidth: cells[i].strokeWidth
        });
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("color/CellColors", CellColorsNode);
}
