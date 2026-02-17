// Fisheye — applies barrel distortion to cell geometry

function registerFisheyeNode() {
  function FisheyeNode() {
    addWidgetInputs(this, [
      { name: "strength", type: 0, widgetType: "number", default: 0.5, options: { min: 0, max: 2, step: 0.05 } },
      { name: "centerX", type: 0, widgetType: "number", default: 450, options: { min: 0, max: 2000, step: 10 } },
      { name: "centerY", type: 0, widgetType: "number", default: 350, options: { min: 0, max: 2000, step: 10 } },
      { name: "radius", type: 0, widgetType: "number", default: 400, options: { min: 10, max: 2000, step: 10 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, 140];
  }

  FisheyeNode.title = "Fisheye";

  FisheyeNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    if (is_input && slot === 4) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  // Apply fisheye barrel distortion to a point
  function applyFisheye(point, centerX, centerY, strength, radius) {
    var dx = point[0] - centerX;
    var dy = point[1] - centerY;
    var dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < radius) {
      // Barrel distortion formula: r' = r * (1 + k * (r/R)^2)
      var normalized = dist / radius;
      var distortion = 1 + strength * normalized * normalized;
      return [
        centerX + dx * distortion,
        centerY + dy * distortion
      ];
    }

    return point; // Outside radius, no distortion
  }

  FisheyeNode.prototype.onExecute = function () {
    var strength = getWidgetInputValue(this, 0);
    var centerX = getWidgetInputValue(this, 1);
    var centerY = getWidgetInputValue(this, 2);
    var radius = Math.max(10, getWidgetInputValue(this, 3));
    var cells = this.getInputData(4);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];

    for (var i = 0; i < cells.length; i++) {
      var pts = cells[i].points || Voronoi.parsePathPoints(cells[i].d);
      if (pts.length < 3) {
        result.push(cells[i]);
        continue;
      }

      var distorted = [];
      for (var j = 0; j < pts.length; j++) {
        distorted.push(applyFisheye(pts[j], centerX, centerY, strength, radius));
      }

      var d = Voronoi.polygonPath(distorted);
      if (d) {
        result.push({ d: d, stroke: cells[i].stroke, strokeWidth: cells[i].strokeWidth });
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/Fisheye", FisheyeNode);
}
