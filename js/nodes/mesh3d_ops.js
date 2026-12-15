// 3D pipeline nodes — Translate, Combine, Noise, Scale, and Viewer for mesh3d data.
// mesh3d format: [{ pts: [[x,y],...], height: number, stroke: "#hex", holes: [[x,y],...] | null }, ...]

// ---- Translate 3D ----
// Offsets all mesh3d geometry by (x, y, z). Z shifts the extrusion base upward.

function registerTranslate3dNode() {
  function Translate3dNode() {
    addWidgetInputs(this, [
      { name: "x", type: 0, widgetType: "number", default: 0, options: { min: -5000, max: 5000, step: 1 } },
      { name: "y", type: 0, widgetType: "number", default: 0, options: { min: -5000, max: 5000, step: 1 } },
      { name: "z", type: 0, widgetType: "number", default: 0, options: { min: -5000, max: 5000, step: 1 } },
    ]);
    this.addInput("mesh3d", 0);
    this.addOutput("mesh3d", 0);
    this.size = [210, 110];
  }
  Translate3dNode.title = "Translate 3D";
  Translate3dNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out, 1);
  };
  Translate3dNode.prototype.onExecute = function () {
    var tx = getWidgetInputValue(this, 0);
    var ty = getWidgetInputValue(this, 1);
    var tz = getWidgetInputValue(this, 2);
    var mesh = this.getInputData(3);

    if (!mesh || !mesh.length) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];
    for (var i = 0; i < mesh.length; i++) {
      var m = mesh[i];
      // Offset pts
      var newPts = [];
      for (var j = 0; j < m.pts.length; j++) {
        newPts.push([m.pts[j][0] + tx, m.pts[j][1] + ty]);
      }
      // Offset holes
      var newHoles = null;
      if (m.holes) {
        newHoles = [];
        for (var h = 0; h < m.holes.length; h++) {
          var hPts = [];
          for (var j = 0; j < m.holes[h].length; j++) {
            hPts.push([m.holes[h][j][0] + tx, m.holes[h][j][1] + ty]);
          }
          newHoles.push(hPts);
        }
      }
      result.push({
        pts: newPts,
        height: m.height,
        zOffset: (m.zOffset || 0) + tz,
        stroke: m.stroke,
        holes: newHoles
      });
    }

    this.setOutputData(0, result);
  };
  LiteGraph.registerNodeType("3d/Translate3D", Translate3dNode);
}


// ---- Combine 3D ----
// Merges up to 4 mesh3d arrays into one.

function registerCombine3dNode() {
  var layout = layoutNodeWithBottomInputs(1, 4);

  function Combine3dNode() {
    addWidgetInputs(this, [
      { name: "count", type: 0, widgetType: "number", default: 2, options: { min: 2, max: 4, step: 1 } },
    ]);
    this.addInput("mesh3d_1", 0);
    this.addInput("mesh3d_2", 0);
    this.addInput("mesh3d_3", 0);
    this.addInput("mesh3d_4", 0);
    this.addOutput("mesh3d", 0);
    this.size = [210, layout.minHeight];
  }
  Combine3dNode.title = "Combine 3D";
  Combine3dNode.min_height = layout.minHeight;
  Combine3dNode.prototype.getConnectionPos = layout.getConnectionPos;
  Combine3dNode.prototype.onExecute = function () {
    var count = Math.max(2, Math.min(4, Math.round(getWidgetInputValue(this, 0))));
    var result = [];
    for (var i = 1; i <= count; i++) {
      var data = this.getInputData(i);
      if (data && Array.isArray(data)) {
        for (var j = 0; j < data.length; j++) {
          result.push(data[j]);
        }
      }
    }
    this.setOutputData(0, result);
  };
  LiteGraph.registerNodeType("3d/Combine3D", Combine3dNode);
}


// ---- 3D Viewer ----
// Takes mesh3d data and displays it in the WebGL viewer.

function registerViewer3dNode() {
  var layout = layoutNodeWithBottomInputs(0, 1);

  function Viewer3dNode() {
    this.addInput("mesh3d", 0);
    this.size = [160, layout.minHeight];
  }
  Viewer3dNode.title = "3D Viewer";
  Viewer3dNode.min_height = layout.minHeight;
  Viewer3dNode.prototype.getConnectionPos = layout.getConnectionPos;
  Viewer3dNode.prototype.onExecute = function () {
    var mesh = this.getInputData(0);
    if (!mesh || !mesh.length) {
      return;
    }
    Viewer3D.update(mesh);
  };
  LiteGraph.registerNodeType("3d/Viewer3D", Viewer3dNode);
}


// ---- Perlin Noise 3D ----
// Outputs a 2D gradient using 3D Perlin noise. The time input drives the Z
// axis so the noise field evolves smoothly over time.

function registerNoise3dNode() {
  function Noise3dNode() {
    addWidgetInputs(this, [
      { name: "seed",         type: 0, widgetType: "number", default: 42,   options: { min: 0, max: 99999, step: 1 } },
      { name: "noise_scale",  type: 0, widgetType: "number", default: 120,  options: { min: 1, max: 1000, step: 1 } },
      { name: "time_scale",   type: 0, widgetType: "number", default: 1.0,  options: { min: 0.01, max: 10, step: 0.01 } },
      { name: "octaves",      type: 0, widgetType: "number", default: 3,    options: { min: 1, max: 10, step: 1 } },
      { name: "persistence",  type: 0, widgetType: "number", default: 0.5,  options: { min: 0, max: 1, step: 0.05 } },
      { name: "lacunarity",   type: 0, widgetType: "number", default: 2.0,  options: { min: 1, max: 4, step: 0.1 } },
      { name: "time",         type: 0, widgetType: "number", default: 0,    options: { min: -1000, max: 1000, step: 0.01 } },
    ]);
    this.addOutput("gradient", 0);
    this.size = [210, 190];
    this._perlin = null;
    this._lastSeed = -1;
  }
  Noise3dNode.title = "Perlin Noise 3D";
  Noise3dNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };
  Noise3dNode.prototype.onExecute = function () {
    var seed        = Math.floor(getWidgetInputValue(this, 0));
    var noiseScale  = getWidgetInputValue(this, 1) + 0.001;
    var timeScale   = getWidgetInputValue(this, 2);
    var octaves     = Math.round(getWidgetInputValue(this, 3));
    var persistence = getWidgetInputValue(this, 4);
    var lacunarity  = getWidgetInputValue(this, 5);
    var time        = getWidgetInputValue(this, 6);

    if (seed !== this._lastSeed) {
      this._perlin = new Voronoi.Perlin3D(seed);
      this._lastSeed = seed;
    }
    var perlin = this._perlin;
    var sc = Math.max(1e-6, noiseScale);
    var tz = time * timeScale;

    this.setOutputData(0, {
      kind: "perlin_noise_3d",
      seed: seed,
      tone: function (x, y) {
        var n = Voronoi.fbmNoise3D(perlin, x / sc, y / sc, tz, octaves, persistence, lacunarity);
        return Voronoi.clamp(n * 0.5 + 0.5, 0, 1);
      }
    });
  };
  LiteGraph.registerNodeType("gradient/PerlinNoise3D", Noise3dNode);
}


// ---- Multiply ----
// Multiplies two float inputs together.

function registerScale3dNode() {
  var layout = layoutNodeWithBottomInputs(0, 2);

  function MultiplyNode() {
    this.addInput("a", 0);
    this.addInput("b", 0);
    this.addOutput("result", 0);
    this.size = [160, layout.minHeight];
  }
  MultiplyNode.title = "Multiply";
  MultiplyNode.min_height = layout.minHeight;
  MultiplyNode.prototype.getConnectionPos = layout.getConnectionPos;
  MultiplyNode.prototype.onExecute = function () {
    var a = this.getInputData(0);
    var b = this.getInputData(1);
    if (a == null || b == null) {
      this.setOutputData(0, null);
      return;
    }
    this.setOutputData(0, a * b);
  };
  LiteGraph.registerNodeType("util/Multiply", MultiplyNode);
}
