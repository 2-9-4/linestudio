// Voronoi Fracture — samples sites, computes cells
// Voronoi Crackle — jitters cell edges proportional to gradient, outputs SVG

function registerVoronoiFractureNode() {
  function VoronoiFractureNode() {
    addWidgetInputs(this, [
      { name: "width",     type: 0, widgetType: "number", default: 900, options: { min: 10, max: 4000, step: 10 } },
      { name: "height",    type: 0, widgetType: "number", default: 700, options: { min: 10, max: 4000, step: 10 } },
      { name: "margin",    type: 0, widgetType: "number", default: 30,  options: { min: 0, max: 500, step: 1 } },
      { name: "cells",     type: 0, widgetType: "number", default: 200, options: { min: 1, max: 2000, step: 1 } },
      { name: "min_dist",  type: 0, widgetType: "number", default: 14,  options: { min: 1, max: 200, step: 1 } },
      { name: "max_dist",  type: 0, widgetType: "number", default: 52,  options: { min: 1, max: 400, step: 1 } },
      { name: "seed",      type: 0, widgetType: "number", default: 42,  options: { min: 0, max: 99999, step: 1 } },
    ]);
    // Non-widget input added after widgets (renders at bottom)
    this.addInput("gradient", 0);

    this.addOutput("cells", 0);
    this.addOutput("gradient", 0);
    this.size = [210, 220];
  }

  VoronoiFractureNode.title = "Voronoi Fracture";

  VoronoiFractureNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    // Slot 7 is "gradient" non-widget input at bottom
    if (is_input && slot === 7) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  VoronoiFractureNode.prototype.onExecute = function () {
    // Slot 7 is the gradient non-widget input
    var gradient = this.getInputData(7);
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

    var boundary = Voronoi.makeBoundaryRect(w, h, margin);
    var basePoly = Voronoi.boundaryPolygon(boundary, 4);

    var sites = Voronoi.sampleSites(
      boundary, gradient, minDist, maxDist, 1.0, "dark",
      target, target * 200, seed
    );

    var cells = Voronoi.computeCells(sites, basePoly);

    this.setOutputData(0, { cells: cells, boundary: boundary, width: w, height: h });
    this.setOutputData(1, gradient);
  };

  LiteGraph.registerNodeType("voronoi/Fracture", VoronoiFractureNode);
}


function registerVoronoiCrackleNode() {
  function VoronoiCrackleNode() {
    addWidgetInputs(this, [
      { name: "jitter_min",   type: 0, widgetType: "number", default: 0.4,  options: { min: 0, max: 20, step: 0.1 } },
      { name: "jitter_max",   type: 0, widgetType: "number", default: 6.0,  options: { min: 0, max: 50, step: 0.1 } },
      { name: "noise_scale",  type: 0, widgetType: "number", default: 120,  options: { min: 1, max: 1000, step: 1 } },
      { name: "segment",      type: 0, widgetType: "number", default: 6,    options: { min: 1, max: 30, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.6,  options: { min: 0.1, max: 10, step: 0.1 } },
      { name: "seed",         type: 0, widgetType: "number", default: 43,   options: { min: 0, max: 99999, step: 1 } },
    ]);
    // Non-widget inputs added after widgets (rendered at bottom)
    this.addInput("cells", 0);
    this.addInput("gradient", 0);

    this.addOutput("svg_element", 0);
    this.size = [210, 230];
  }

  VoronoiCrackleNode.title = "Voronoi Crackle";

  VoronoiCrackleNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    // Slots 7,8 are non-widget inputs (cells, gradient) at bottom
    if (is_input && slot === 7) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 30;
      return out;
    }
    if (is_input && slot === 8) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  VoronoiCrackleNode.prototype.onExecute = function () {
    // Slots 7,8 are non-widget inputs
    var cellData = this.getInputData(7);
    var gradient = this.getInputData(8);

    if (!cellData || !cellData.cells) {
      this.setOutputData(0, "");
      return;
    }
    if (!gradient) {
      gradient = { kind: "uniform", tone: function () { return 0.5; } };
    }

    var jitterMin   = getWidgetInputValue(this, 0);
    var jitterMax   = getWidgetInputValue(this, 1);
    var noiseScale  = getWidgetInputValue(this, 2);
    var segment     = getWidgetInputValue(this, 3);
    var stroke      = getWidgetInputValue(this, 4);
    var strokeWidth = getWidgetInputValue(this, 5);
    var seed        = getWidgetInputValue(this, 6);

    var perlin = new Voronoi.Perlin2D(seed);
    var cells = cellData.cells;
    var pathData = []; // { d, color }

    for (var ci = 0; ci < cells.length; ci++) {
      var cell = cells[ci];
      var poly = cell.polygon;
      if (poly.length < 3) continue;

      var jittered = [];
      for (var ei = 0; ei < poly.length; ei++) {
        var a = poly[ei];
        var b = poly[(ei + 1) % poly.length];
        var pts = Voronoi.jitterEdge(
          a, b, gradient, perlin, noiseScale, 3, 0.5, 2.0,
          jitterMin, jitterMax, 1.0, "dark", segment
        );
        if (ei > 0 && pts.length > 0) pts = pts.slice(1);
        for (var pi = 0; pi < pts.length; pi++) jittered.push(pts[pi]);
      }

      if (jittered.length > 2) {
        pathData.push({ d: Voronoi.polygonPath(jittered), color: cell.color || null });
      }
    }

    if (pathData.length === 0) {
      this.setOutputData(0, "");
      return;
    }

    var svg = '<g fill="none" stroke-width="' + strokeWidth + '" stroke-linejoin="round">';
    for (var i = 0; i < pathData.length; i++) {
      var c = pathData[i].color || stroke;
      svg += '<path d="' + pathData[i].d + '" stroke="' + c + '"/>';
    }
    svg += '</g>';

    this.setOutputData(0, svg);
  };

  LiteGraph.registerNodeType("voronoi/Crackle", VoronoiCrackleNode);
}


function registerCellColorsNode() {
  function CellColorsNode() {
    addWidgetInputs(this, [
      { name: "colors", type: 0, widgetType: "number", default: 5,  options: { min: 1, max: 30, step: 1 } },
      { name: "seed",   type: 0, widgetType: "number", default: 44, options: { min: 0, max: 99999, step: 1 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("cells", 0);
    this.size = [210, 80];
  }

  CellColorsNode.title = "Cell Colors";

  CellColorsNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    if (is_input && slot === 2) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  CellColorsNode.prototype.onExecute = function () {
    var numColors = getWidgetInputValue(this, 0);
    var seed      = getWidgetInputValue(this, 1);
    var cellData  = this.getInputData(2);

    if (!cellData || !cellData.cells) {
      this.setOutputData(0, cellData);
      return;
    }

    var palette = Voronoi.paletteColors(Math.max(1, Math.round(numColors)));
    var rng = Voronoi.mulberry32(seed);
    var colored = [];
    for (var i = 0; i < cellData.cells.length; i++) {
      var c = cellData.cells[i];
      colored.push({
        site: c.site,
        polygon: c.polygon,
        color: palette[(rng() * palette.length) | 0]
      });
    }

    this.setOutputData(0, {
      cells: colored,
      boundary: cellData.boundary,
      width: cellData.width,
      height: cellData.height
    });
  };

  LiteGraph.registerNodeType("voronoi/CellColors", CellColorsNode);
}
