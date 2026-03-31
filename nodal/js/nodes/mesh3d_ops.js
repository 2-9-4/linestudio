// 3D pipeline nodes — Translate, Combine, and Viewer for mesh3d data.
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
