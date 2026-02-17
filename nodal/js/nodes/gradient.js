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
  function GammaNode() {
    addWidgetInputs(this, [
      { name: "gamma", type: 0, widgetType: "number", default: 1.2, options: { min: 0.01, max: 10, step: 0.05 } },
    ]);
    // Non-widget input at bottom
    this.addInput("gradient", 0);
    this.addOutput("gradient", 0);
    this.size = [210, 60];
  }

  GammaNode.title = "Gamma";

  GammaNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    // Slot 1 is the non-widget gradient input at bottom
    if (is_input && slot === 1) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  GammaNode.prototype.onExecute = function () {
    var gamma = getWidgetInputValue(this, 0);
    var input = this.getInputData(1);
    if (!input) {
      this.setOutputData(0, null);
      return;
    }
    var srcTone = input.tone;
    this.setOutputData(0, {
      kind: input.kind + "+gamma",
      tone: function (x, y) {
        return Math.pow(Voronoi.clamp(srcTone(x, y), 0, 1), gamma);
      }
    });
  };

  LiteGraph.registerNodeType("gradient/Gamma", GammaNode);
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
  function SineNode() {
    addWidgetInputs(this, [
      { name: "frequency", type: 0, widgetType: "number", default: 3,   options: { min: 0.1, max: 50, step: 0.1 } },
      { name: "phase",     type: 0, widgetType: "number", default: 0,   options: { min: -6.28, max: 6.28, step: 0.05 } },
    ]);
    this.addInput("gradient", 0);
    this.addOutput("gradient", 0);
    this.size = [210, 80];
  }

  SineNode.title = "Sine";

  SineNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    if (is_input && slot === 2) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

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
