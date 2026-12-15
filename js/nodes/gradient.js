// Gradient nodes — produce gradient objects with tone(x,y) method

function registerLinearGradientNode() {
  function LinearGradientNode() {
    addWidgetInputs(this, [
      { name: "top",    type: 0, widgetType: "number", default: 0,   options: { min: -1000, max: 4000, step: 1 } },
      { name: "bottom", type: 0, widgetType: "number", default: 700, options: { min: -1000, max: 4000, step: 1 } },
    ]);
    this.addOutput("gradient", 0);
    this.size = [210, 80];
  }

  LinearGradientNode.title = "Linear Gradient";

  LinearGradientNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  LinearGradientNode.prototype.onExecute = function () {
    var top = getWidgetInputValue(this, 0);
    var bottom = getWidgetInputValue(this, 1);
    this.setOutputData(0, {
      kind: "vertical",
      top: top,
      bottom: bottom,
      tone: function (x, y) {
        if (bottom === top) return 0;
        return Voronoi.clamp((y - top) / (bottom - top), 0, 1);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Linear", LinearGradientNode);
}

function registerRadialGradientNode() {
  function RadialGradientNode() {
    addWidgetInputs(this, [
      { name: "cx",     type: 0, widgetType: "number", default: 450, options: { min: -1000, max: 4000, step: 1 } },
      { name: "cy",     type: 0, widgetType: "number", default: 350, options: { min: -1000, max: 4000, step: 1 } },
      { name: "radius", type: 0, widgetType: "number", default: 300, options: { min: 1, max: 4000, step: 1 } },
    ]);
    this.addOutput("gradient", 0);
    this.size = [210, 100];
  }

  RadialGradientNode.title = "Radial Gradient";

  RadialGradientNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  RadialGradientNode.prototype.onExecute = function () {
    var cx = getWidgetInputValue(this, 0);
    var cy = getWidgetInputValue(this, 1);
    var radius = getWidgetInputValue(this, 2);
    this.setOutputData(0, {
      kind: "radial",
      cx: cx,
      cy: cy,
      radius: radius,
      tone: function (x, y) {
        if (radius <= 0) return 0;
        return Voronoi.clamp(Math.hypot(x - cx, y - cy) / radius, 0, 1);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Radial", RadialGradientNode);
}

function registerGammaNode() {
  var layout = layoutNodeWithBottomInputs(1, 1);

  function GammaNode() {
    addWidgetInputs(this, [
      { name: "gamma", type: 0, widgetType: "number", default: 1.2, options: { min: 0.01, max: 10, step: 0.05 } },
    ]);
    this.addInput("gradient/attribute", 0);
    this.addOutput("gradient/attribute", 0);
    this.size = [210, layout.minHeight];
  }

  GammaNode.title = "Gamma";
  GammaNode.min_height = layout.minHeight;
  GammaNode.prototype.getConnectionPos = layout.getConnectionPos;

  GammaNode.prototype.onExecute = function () {
    var gamma = getWidgetInputValue(this, 0);
    var input = this.getInputData(1);
    if (!input) {
      this.setOutputData(0, null);
      return;
    }

    // Check if input is a gradient (has tone method) or attribute array
    if (input.tone) {
      // Gradient input
      var srcTone = input.tone;
      this.setOutputData(0, {
        kind: input.kind + "+gamma",
        tone: function (x, y) {
          return Math.pow(Voronoi.clamp(srcTone(x, y), 0, 1), gamma);
        }
      });
    } else if (Array.isArray(input)) {
      // Attribute array input (no clamping — preserve original numeric values)
      var result = [];
      for (var i = 0; i < input.length; i++) {
        result.push(Math.pow(input[i], gamma));
      }
      this.setOutputData(0, result);
    } else {
      this.setOutputData(0, null);
    }
  };

  LiteGraph.registerNodeType("gradient/Gamma", GammaNode);
}

function registerLogNode() {
  var layout = layoutNodeWithBottomInputs(2, 1);

  function LogNode() {
    addWidgetInputs(this, [
      { name: "base",      type: 0, widgetType: "number", default: 2.0, options: { min: 1.01, max: 10, step: 0.1 } },
      { name: "amplitude", type: 0, widgetType: "number", default: 1.0, options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    this.addInput("gradient/attribute", 0);
    this.addOutput("gradient/attribute", 0);
    this.size = [210, layout.minHeight];
  }

  LogNode.title = "Log";
  LogNode.min_height = layout.minHeight;
  LogNode.prototype.getConnectionPos = layout.getConnectionPos;

  LogNode.prototype.onExecute = function () {
    var base = getWidgetInputValue(this, 0);
    var amplitude = getWidgetInputValue(this, 1);
    var input = this.getInputData(2);
    if (!input) {
      this.setOutputData(0, null);
      return;
    }

    var logBase = Math.log(base);

    // Check if input is a gradient (has tone method) or attribute array
    if (input.tone) {
      // Gradient input: apply amplitude * log_base(1 + x)
      var srcTone = input.tone;
      this.setOutputData(0, {
        kind: input.kind + "+log",
        tone: function (x, y) {
          var val = Voronoi.clamp(srcTone(x, y), 0, 1);
          return Voronoi.clamp(amplitude * Math.log(1 + val) / logBase, 0, 1);
        }
      });
    } else if (Array.isArray(input)) {
      // Attribute array input (no clamping — preserve original numeric values)
      var result = [];
      for (var i = 0; i < input.length; i++) {
        result.push(amplitude * Math.log(1 + input[i]) / logBase);
      }
      this.setOutputData(0, result);
    } else {
      this.setOutputData(0, null);
    }
  };

  LiteGraph.registerNodeType("gradient/Log", LogNode);
}

function registerInvertNode() {
  function InvertNode() {
    this.addInput("gradient", 0);
    this.addOutput("gradient", 0);
    this.size = [210, 40];
  }

  InvertNode.title = "Invert";

  InvertNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    out[0] = is_input ? this.pos[0] : this.pos[0] + this.size[0];
    out[1] = this.pos[1] + this.size[1] * 0.5;
    return out;
  };

  InvertNode.prototype.onExecute = function () {
    var input = this.getInputData(0);
    if (!input) {
      this.setOutputData(0, null);
      return;
    }
    var srcTone = input.tone;
    this.setOutputData(0, {
      kind: input.kind + "+invert",
      tone: function (x, y) {
        return 1.0 - Voronoi.clamp(srcTone(x, y), 0, 1);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Invert", InvertNode);
}

function registerSineNode() {
  var layout = layoutNodeWithBottomInputs(2, 1);

  function SineNode() {
    addWidgetInputs(this, [
      { name: "frequency", type: 0, widgetType: "number", default: 3,   options: { min: 0.1, max: 50, step: 0.1 } },
      { name: "phase",     type: 0, widgetType: "number", default: 0,   options: { min: -6.28, max: 6.28, step: 0.05 } },
    ]);
    this.addInput("gradient", 0);
    this.addOutput("gradient", 0);
    this.size = [210, layout.minHeight];
  }

  SineNode.title = "Sine";
  SineNode.min_height = layout.minHeight;
  SineNode.prototype.getConnectionPos = layout.getConnectionPos;

  SineNode.prototype.onExecute = function () {
    var freq = getWidgetInputValue(this, 0);
    var phase = getWidgetInputValue(this, 1);
    var input = this.getInputData(2);
    if (!input) {
      this.setOutputData(0, null);
      return;
    }
    var srcTone = input.tone;
    this.setOutputData(0, {
      kind: input.kind + "+sine",
      tone: function (x, y) {
        var t = Voronoi.clamp(srcTone(x, y), 0, 1);
        return Voronoi.clamp(0.5 + 0.5 * Math.sin(t * freq * Math.PI * 2 + phase), 0, 1);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Sine", SineNode);
}

function registerPerlinNoiseNode() {
  function PerlinNoiseNode() {
    addWidgetInputs(this, [
      { name: "seed",         type: 0, widgetType: "number", default: 42,    options: { min: 0, max: 99999, step: 1 } },
      { name: "noise_scale",  type: 0, widgetType: "number", default: 120,   options: { min: 1, max: 1000, step: 1 } },
      { name: "octaves",      type: 0, widgetType: "number", default: 3,     options: { min: 1, max: 10, step: 1 } },
      { name: "persistence",  type: 0, widgetType: "number", default: 0.5,   options: { min: 0, max: 1, step: 0.05 } },
      { name: "lacunarity",   type: 0, widgetType: "number", default: 2.0,   options: { min: 1, max: 4, step: 0.1 } },
    ]);
    this.addOutput("gradient", 0);
    this.size = [210, 140];
    this._perlin = null;
    this._lastKey = "";
  }

  PerlinNoiseNode.title = "Perlin Noise";

  PerlinNoiseNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  PerlinNoiseNode.prototype.onExecute = function () {
    var seed = getWidgetInputValue(this, 0);
    var noiseScale = getWidgetInputValue(this, 1) + 0.001;  // epsilon to prevent grid alignment
    var octaves = getWidgetInputValue(this, 2);
    var persistence = getWidgetInputValue(this, 3);
    var lacunarity = getWidgetInputValue(this, 4);

    // Cache perlin object based on seed
    var key = seed + ":" + octaves + ":" + persistence + ":" + lacunarity;
    if (this._lastKey !== key) {
      this._perlin = new Voronoi.Perlin2D(seed);
      this._lastKey = key;
    }

    var perlin = this._perlin;
    var sc = Math.max(1e-6, noiseScale);

    this.setOutputData(0, {
      kind: "perlin_noise",
      seed: seed,
      noiseScale: noiseScale,
      octaves: octaves,
      persistence: persistence,
      lacunarity: lacunarity,
      tone: function (x, y) {
        var nval = Voronoi.fbmNoise(perlin, x / sc, y / sc, octaves, persistence, lacunarity);
        return (nval + 1) * 0.5;  // Normalize from [-1, 1] to [0, 1]
      }
    });
  };

  LiteGraph.registerNodeType("gradient/PerlinNoise", PerlinNoiseNode);
}

function registerFlameNoiseNode() {
  function FlameNoiseNode() {
    addWidgetInputs(this, [
      { name: "seed",        type: 0, widgetType: "number", default: 42,   options: { min: 0, max: 99999, step: 1 } },
      { name: "scale",       type: 0, widgetType: "number", default: 100,  options: { min: 1, max: 1000, step: 1 } },
      { name: "stretch",     type: 0, widgetType: "number", default: 3.0,  options: { min: 1, max: 10, step: 0.1 } },
      { name: "rise_speed",  type: 0, widgetType: "number", default: 80,   options: { min: 0, max: 500, step: 5 } },
      { name: "time",        type: 0, widgetType: "number", default: 0,    options: { min: -100, max: 100, step: 0.01 } },
      { name: "octaves",     type: 0, widgetType: "number", default: 5,    options: { min: 1, max: 10, step: 1 } },
      { name: "persistence", type: 0, widgetType: "number", default: 0.45, options: { min: 0, max: 1, step: 0.05 } },
      { name: "lacunarity",  type: 0, widgetType: "number", default: 2.2,  options: { min: 1, max: 4, step: 0.1 } },
    ]);
    this.addOutput("gradient", 0);
    this.size = [210, 210];
    this._perlin = null;
    this._lastSeed = -1;
  }

  FlameNoiseNode.title = "Flame Noise";

  FlameNoiseNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  FlameNoiseNode.prototype.onExecute = function () {
    var seed = getWidgetInputValue(this, 0);
    var scale = Math.max(1e-6, getWidgetInputValue(this, 1));
    var stretch = getWidgetInputValue(this, 2);
    var riseSpeed = getWidgetInputValue(this, 3);
    var time = getWidgetInputValue(this, 4);
    var octaves = getWidgetInputValue(this, 5);
    var persistence = getWidgetInputValue(this, 6);
    var lacunarity = getWidgetInputValue(this, 7);

    if (this._lastSeed !== seed) {
      this._perlin = new Voronoi.Perlin3D(seed);
      this._lastSeed = seed;
    }

    var perlin = this._perlin;

    this.setOutputData(0, {
      kind: "flame_noise",
      tone: function (x, y) {
        // Stretch y for tall flame shapes, drift upward with time
        var nx = x / scale;
        var ny = (y - riseSpeed * time) / (scale * stretch);
        var nz = time * 0.8;
        // Billowing noise: abs() creates rounded bubble/flame shapes
        var nval = Voronoi.fbmNoise3D(perlin, nx, ny, nz, octaves, persistence, lacunarity);
        var billow = Math.abs(nval);
        // Invert so bright areas become the flame body
        return 1.0 - Voronoi.clamp(billow * 2, 0, 1);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/FlameNoise", FlameNoiseNode);
}

function registerGradientMathNode() {
  var layout = layoutNodeWithBottomInputs(1, 2, 1);

  function GradientMathNode() {
    this.addWidget("combo", "mode", "add", function () {}, {
      values: ["add", "subtract", "scale", "add scalar"]
    });
    addWidgetInputs(this, [
      { name: "value", type: 0, widgetType: "number", default: 1, options: { min: -10, max: 10, step: 0.05 } },
    ]);
    this.addInput("gradient_a", 0);
    this.addInput("gradient_b", 0);
    this.addOutput("gradient", 0);
    this.size = [210, layout.minHeight];
  }

  GradientMathNode.title = "Gradient Math";
  GradientMathNode.min_height = layout.minHeight;
  GradientMathNode.prototype.getConnectionPos = layout.getConnectionPos;

  GradientMathNode.prototype.onExecute = function () {
    var mode = this.widgets[0].value;
    var valueInput = this.getInputData(0);
    var value = valueInput != null ? valueInput : this.widgets[1].value;
    var gradA = this.getInputData(1);
    var gradB = this.getInputData(2);

    if (!gradA || !gradA.tone) {
      this.setOutputData(0, null);
      return;
    }

    if ((mode === "add" || mode === "subtract") && (!gradB || !gradB.tone)) {
      this.setOutputData(0, null);
      return;
    }

    var toneA = gradA.tone;
    var toneB = gradB && gradB.tone;

    this.setOutputData(0, {
      kind: "gradient_math:" + mode,
      tone: function (x, y) {
        var a = toneA(x, y);
        var b;

        if (mode === "add") {
          b = toneB(x, y);
          return Voronoi.clamp(a + b, 0, 1);
        }
        if (mode === "subtract") {
          b = toneB(x, y);
          return Voronoi.clamp(a - b, 0, 1);
        }
        if (mode === "scale") {
          return Voronoi.clamp(a * value, 0, 1);
        }
        return Voronoi.clamp(a + value, 0, 1);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Math", GradientMathNode);
}

function registerGradientOffsetNode() {
  var layout = layoutNodeWithBottomInputs(2, 1);

  function GradientOffsetNode() {
    addWidgetInputs(this, [
      { name: "offset_x", type: 0, widgetType: "number", default: 0, options: { min: -4000, max: 4000, step: 1 } },
      { name: "offset_y", type: 0, widgetType: "number", default: 0, options: { min: -4000, max: 4000, step: 1 } },
    ]);
    this.addInput("gradient", 0);
    this.addOutput("gradient", 0);
    this.size = [210, layout.minHeight];
  }

  GradientOffsetNode.title = "Gradient Offset";
  GradientOffsetNode.min_height = layout.minHeight;
  GradientOffsetNode.prototype.getConnectionPos = layout.getConnectionPos;

  GradientOffsetNode.prototype.onExecute = function () {
    var offsetX = getWidgetInputValue(this, 0);
    var offsetY = getWidgetInputValue(this, 1);
    var input = this.getInputData(2);
    if (!input || !input.tone) {
      this.setOutputData(0, null);
      return;
    }

    var srcTone = input.tone;
    this.setOutputData(0, {
      kind: input.kind + "+offset",
      tone: function (x, y) {
        return srcTone(x - offsetX, y - offsetY);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Offset", GradientOffsetNode);
}


function registerGradientPreviewNode() {
  var layout = layoutNodeWithBottomInputs(2, 1);

  function GradientPreviewNode() {
    addWidgetInputs(this, [
      { name: "width",  type: 0, widgetType: "number", default: 900, options: { min: 10, max: 4000, step: 10 } },
      { name: "height", type: 0, widgetType: "number", default: 700, options: { min: 10, max: 4000, step: 10 } },
    ]);
    this.addInput("gradient", 0);
    this.size = [210, 200];  // Will be adjusted based on gradient aspect ratio
    this._canvas = null;
    this._lastKey = "";
  }

  GradientPreviewNode.title = "Gradient Preview";
  GradientPreviewNode.min_height = layout.minHeight;
  GradientPreviewNode.prototype.getConnectionPos = layout.getConnectionPos;

  GradientPreviewNode.prototype.onExecute = function () {
    var gw = getWidgetInputValue(this, 0);
    var gh = getWidgetInputValue(this, 1);
    var gradient = this.getInputData(2);
    this._gradient = gradient;
    this._gw = gw;
    this._gh = gh;

    // Adjust node height to match gradient aspect ratio
    var nodeWidth = 210;
    var previewWidth = nodeWidth - 8;
    var previewHeight = Math.max(150, previewWidth * gh / gw);
    var totalHeight = layout.minHeight + previewHeight + 8;
    this.size = [nodeWidth, totalHeight];

    this.setDirtyCanvas(true);
  };

  GradientPreviewNode.prototype.onDrawForeground = function (ctx) {
    if (this.flags.collapsed) return;
    var gradient = this._gradient;
    if (!gradient) return;

    var gw = this._gw || 900;
    var gh = this._gh || 700;

    // Preview area below widgets + gradient input
    var py = layout.minHeight + 4;
    var pw = this.size[0] - 8;
    var ph = this.size[1] - py - 4;
    if (pw < 4 || ph < 4) return;

    // Render at reduced resolution then scale for performance
    var res = 2;
    var iw = Math.ceil(pw / res);
    var ih = Math.ceil(ph / res);

    if (!this._canvas || this._canvas.width !== iw || this._canvas.height !== ih) {
      this._canvas = document.createElement("canvas");
      this._canvas.width = iw;
      this._canvas.height = ih;
    }

    var ictx = this._canvas.getContext("2d");
    var imgData = ictx.createImageData(iw, ih);
    var data = imgData.data;

    for (var row = 0; row < ih; row++) {
      var sy = (row / ih) * gh;
      for (var col = 0; col < iw; col++) {
        var sx = (col / iw) * gw;
        var t = Voronoi.clamp(gradient.tone(sx, sy), 0, 1);
        var v = (t * 255) | 0;
        var idx = (row * iw + col) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }

    ictx.putImageData(imgData, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this._canvas, 4, py, pw, ph);
  };

  LiteGraph.registerNodeType("gradient/Preview", GradientPreviewNode);
}

function registerRemapNode() {
  var layout = layoutNodeWithBottomInputs(8, 1);

  function RemapNode() {
    addWidgetInputs(this, [
      { name: "out_min", type: 0, widgetType: "number", default: 0, options: { min: -10, max: 10, step: 0.1 } },
      { name: "out_max", type: 0, widgetType: "number", default: 1, options: { min: -10, max: 10, step: 0.1 } },
      { name: "in_min", type: 0, widgetType: "number", default: 0, options: { min: -10, max: 10, step: 0.01 } },
      { name: "in_max", type: 0, widgetType: "number", default: 0, options: { min: -10, max: 10, step: 0.01 } },
      { name: "startx", type: 0, widgetType: "number", default: 0, options: { min: -4000, max: 4000, step: 10 } },
      { name: "starty", type: 0, widgetType: "number", default: 0, options: { min: -4000, max: 4000, step: 10 } },
      { name: "width", type: 0, widgetType: "number", default: 1000, options: { min: 1, max: 4000, step: 10 } },
      { name: "height", type: 0, widgetType: "number", default: 1000, options: { min: 1, max: 4000, step: 10 } },
    ]);
    this.addInput("gradient", 0);
    this.addOutput("gradient", 0);
    this.size = [210, layout.minHeight];
  }

  RemapNode.title = "Remap";
  RemapNode.min_height = layout.minHeight;
  RemapNode.prototype.getConnectionPos = layout.getConnectionPos;

  RemapNode.prototype.onExecute = function () {
    var outMin = getWidgetInputValue(this, 0);
    var outMax = getWidgetInputValue(this, 1);
    var manualInMin = getWidgetInputValue(this, 2);
    var manualInMax = getWidgetInputValue(this, 3);
    var startx = getWidgetInputValue(this, 4);
    var starty = getWidgetInputValue(this, 5);
    var width = getWidgetInputValue(this, 6);
    var height = getWidgetInputValue(this, 7);
    var input = this.getInputData(8);
    if (!input) {
      this.setOutputData(0, null);
      return;
    }

    var srcTone = input.tone;
    var inMin, inMax;

    if (manualInMin !== 0 || manualInMax !== 0) {
      // Manual in_min/in_max: deterministic, no flickering in parallel rendering
      inMin = manualInMin;
      inMax = manualInMax;
    } else {
      // Auto-sample gradient to find its min/max across the specified bounding area
      inMin = Infinity;
      inMax = -Infinity;
      var samples = 20;
      for (var sy = 0; sy < samples; sy++) {
        var y = starty + (sy / samples) * height;
        for (var sx = 0; sx < samples; sx++) {
          var x = startx + (sx / samples) * width;
          var val = srcTone(x, y);
          if (val < inMin) inMin = val;
          if (val > inMax) inMax = val;
        }
      }
    }

    var inRange = inMax - inMin;
    var outRange = outMax - outMin;

    this.setOutputData(0, {
      kind: input.kind + "+remap",
      tone: function (x, y) {
        var val = srcTone(x, y);
        if (Math.abs(inRange) < 1e-6) return outMin;
        var normalized = (val - inMin) / inRange;
        return outMin + normalized * outRange;
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Remap", RemapNode);
}
