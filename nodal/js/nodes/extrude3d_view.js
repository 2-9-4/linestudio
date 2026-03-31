// Extrude 3D node — converts 2D cells into 3D mesh data (pts + height + holes).
// Height per cell is controlled by a gradient sampled at centroid.
// Output is a mesh3d array consumed by Translate 3D, Combine 3D, or 3D Viewer.

function registerExtrude3dViewNode() {
  var layout = layoutNodeWithBottomInputs(3, 2);  // 3 widget inputs, 2 non-widget inputs

  function Extrude3dViewNode() {
    addWidgetInputs(this, [
      { name: "max_height",   type: 0, widgetType: "number", default: 60,       options: { min: 1, max: 500, step: 1 } },
      { name: "base_height",  type: 0, widgetType: "number", default: 2,        options: { min: 0, max: 100, step: 1 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
    ]);
    this.addInput("cells", 0);
    this.addInput("gradient", 0);
    this.addOutput("mesh3d", 0);
    this.size = [210, layout.minHeight];
  }
  Extrude3dViewNode.title = "Extrude 3D";
  Extrude3dViewNode.min_height = layout.minHeight;
  Extrude3dViewNode.prototype.getConnectionPos = layout.getConnectionPos;

  Extrude3dViewNode.prototype.onExecute = function () {
    var maxHeight  = getWidgetInputValue(this, 0);
    var baseHeight = getWidgetInputValue(this, 1);
    var stroke     = getWidgetInputValue(this, 2);
    var cells      = this.getInputData(3);
    var gradient   = this.getInputData(4);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    if (!gradient) {
      gradient = { tone: function () { return 0.5; } };
    }

    var meshData = [];
    for (var i = 0; i < cells.length; i++) {
      var pts = Voronoi.parsePathPoints(cells[i].d);
      if (!pts || pts.length < 3) continue;

      // Centroid
      var cx = 0, cy = 0;
      for (var j = 0; j < pts.length; j++) { cx += pts[j][0]; cy += pts[j][1]; }
      cx /= pts.length;
      cy /= pts.length;

      var tone = Voronoi.clamp(gradient.tone(cx, cy), 0, 1);
      var h = baseHeight + tone * (maxHeight - baseHeight);

      // Parse holes if present
      var cellHoles = null;
      if (cells[i].holes) {
        cellHoles = [];
        for (var k = 0; k < cells[i].holes.length; k++) {
          var hPts = Voronoi.parsePathPoints(cells[i].holes[k]);
          if (hPts && hPts.length >= 3) cellHoles.push(hPts);
        }
        if (cellHoles.length === 0) cellHoles = null;
      }

      meshData.push({
        pts: pts,
        height: h,
        stroke: stroke,
        holes: cellHoles
      });
    }

    this.setOutputData(0, meshData);
  };

  LiteGraph.registerNodeType("3d/Extrude3D", Extrude3dViewNode);
}
