// Spiral node — generates Archimedean spiral(s) with optional multi-start arms

function registerSpiralNode() {
  function SpiralNode() {
    addWidgetInputs(this, [
      { name: "cx",             type: 0, widgetType: "number", default: 450,      options: { min: 0,   max: 4000, step: 10  } },
      { name: "cy",             type: 0, widgetType: "number", default: 350,      options: { min: 0,   max: 4000, step: 10  } },
      { name: "starts",         type: 0, widgetType: "number", default: 1,        options: { min: 1,   max: 8,    step: 1   } },
      { name: "turns",          type: 0, widgetType: "number", default: 5,        options: { min: 0.5, max: 50,   step: 0.5 } },
      { name: "r_start",        type: 0, widgetType: "number", default: 0,        options: { min: 0,   max: 2000, step: 1   } },
      { name: "r_end",          type: 0, widgetType: "number", default: 300,      options: { min: 1,   max: 2000, step: 1   } },
      { name: "resolution",     type: 0, widgetType: "number", default: 60,       options: { min: 10,  max: 500,  step: 10  } },
      { name: "angular_res",    type: 0, widgetType: "number", default: 1,        options: { min: 0.1, max: 5,    step: 0.1 } },
      { name: "stroke",         type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width",   type: 0, widgetType: "number", default: 1,        options: { min: 0.1, max: 10,   step: 0.1 } },
    ]);
    this.addOutput("svg_element", 0);
    this.size = [210, 240];
    this.title = "Spiral";
  }

  SpiralNode.title = "Spiral";

  SpiralNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  SpiralNode.prototype.onExecute = function () {
    var cx           = getWidgetInputValue(this, 0);
    var cy           = getWidgetInputValue(this, 1);
    var starts       = Math.max(1, Math.round(getWidgetInputValue(this, 2)));
    var turns        = Math.max(0.5, getWidgetInputValue(this, 3));
    var rStart       = getWidgetInputValue(this, 4);
    var rEnd         = getWidgetInputValue(this, 5);
    var resolution   = Math.max(10, Math.round(getWidgetInputValue(this, 6)));
    var angularRes   = Math.max(0.1, getWidgetInputValue(this, 7));
    var stroke       = getWidgetInputValue(this, 8);
    var sw           = getWidgetInputValue(this, 9);

    var cells = [];
    var TAU = 2 * Math.PI;
    var totalPoints = Math.round(turns * resolution);

    // Generate one open-path cell per arm
    for (var arm = 0; arm < starts; arm++) {
      var phaseOffset = arm * TAU / starts;
      var parts = [];

      for (var p = 0; p <= totalPoints; p++) {
        var t = p / totalPoints;  // 0..1 along the arm
        
        // Apply angular resolution bias: t^exp concentrates points near center (exp > 1)
        // exp = 1 is linear, exp > 1 biases toward center, exp < 1 biases toward edge
        var tBias = Math.pow(t, angularRes);
        
        var theta = phaseOffset + tBias * TAU * turns;
        var r = rStart + (rEnd - rStart) * tBias;
        var x = cx + r * Math.cos(theta);
        var y = cy + r * Math.sin(theta);

        if (p === 0) {
          parts.push("M " + x.toFixed(2) + "," + y.toFixed(2));
        } else {
          parts.push("L " + x.toFixed(2) + "," + y.toFixed(2));
        }
      }

      cells.push({
        d: parts.join(" "),
        stroke: stroke,
        strokeWidth: String(sw)
      });
    }

    this.setOutputData(0, cells);
  };

  LiteGraph.registerNodeType("generate/Spiral", SpiralNode);
}
