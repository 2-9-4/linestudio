// Quantize gradient node — reduces continuous gradient to discrete levels

function registerGradientQuantizeNode() {
  var layout = layoutNodeWithBottomInputs(1, 1);

  function QuantizeNode() {
    addWidgetInputs(this, [
      { name: "levels", type: 0, widgetType: "number", default: 4, options: { min: 2, max: 16, step: 1 } },
    ]);
    this.addInput("gradient", 0);
    this.addOutput("gradient", 0);
    this.size = [210, layout.minHeight];
  }

  QuantizeNode.title = "Quantize";
  QuantizeNode.min_height = layout.minHeight;
  QuantizeNode.prototype.getConnectionPos = layout.getConnectionPos;

  QuantizeNode.prototype.onExecute = function () {
    var levels = Math.max(2, Math.round(getWidgetInputValue(this, 0)));
    var input = this.getInputData(1);
    if (!input) {
      this.setOutputData(0, null);
      return;
    }

    // Check if input is a gradient (has tone method) or attribute array
    if (input.tone) {
      // Gradient input — quantize the tone output
      var srcTone = input.tone;
      this.setOutputData(0, {
        kind: input.kind + "+quantize",
        tone: function (x, y) {
          var tone = Voronoi.clamp(srcTone(x, y), 0, 1);
          // Quantize to discrete levels
          return Math.round(tone * (levels - 1)) / (levels - 1);
        }
      });
    } else if (Array.isArray(input)) {
      // Attribute array input (quantize numeric values)
      var result = [];
      for (var i = 0; i < input.length; i++) {
        var val = Voronoi.clamp(input[i], 0, 1);
        result.push(Math.round(val * (levels - 1)) / (levels - 1));
      }
      this.setOutputData(0, result);
    } else {
      this.setOutputData(0, null);
    }
  };

  LiteGraph.registerNodeType("gradient/Quantize", QuantizeNode);
}
