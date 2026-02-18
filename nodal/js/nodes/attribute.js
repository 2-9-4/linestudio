// Attribute extraction nodes — take cell arrays, output parallel number arrays
// Used with Histogram node for attribute-based coloring/filtering

// Compact zero-widget node layout (like gradient/Invert)
function attributeNodeGetConnectionPos(is_input, slot, out) {
  out = out || new Float32Array(2);
  out[0] = is_input ? this.pos[0] : this.pos[0] + this.size[0];
  out[1] = this.pos[1] + this.size[1] * 0.5;
  return out;
}

// --- Area ---

function registerAreaAttributeNode() {
  function AreaNode() {
    this.addInput("cells", 0);
    this.addOutput("attribute", 0);
    this.size = [210, 40];
  }

  AreaNode.title = "Area";
  AreaNode.prototype.getConnectionPos = attributeNodeGetConnectionPos;

  AreaNode.prototype.onExecute = function () {
    var cells = this.getInputData(0);
    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }
    var attrs = [];
    for (var i = 0; i < cells.length; i++) {
      var pts = Voronoi.parsePathPoints(cells[i].d);
      attrs.push(Math.abs(Voronoi.polygonArea(pts)));
    }
    this.setOutputData(0, attrs);
  };

  LiteGraph.registerNodeType("attribute/Area", AreaNode);
}

// --- Perimeter ---

function registerPerimeterAttributeNode() {
  function PerimeterNode() {
    this.addInput("cells", 0);
    this.addOutput("attribute", 0);
    this.size = [210, 40];
  }

  PerimeterNode.title = "Perimeter";
  PerimeterNode.prototype.getConnectionPos = attributeNodeGetConnectionPos;

  PerimeterNode.prototype.onExecute = function () {
    var cells = this.getInputData(0);
    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }
    var attrs = [];
    for (var i = 0; i < cells.length; i++) {
      var pts = Voronoi.parsePathPoints(cells[i].d);
      var perim = 0;
      var isClosed = /[Zz]\s*$/.test(cells[i].d);
      var maxEdge = isClosed ? pts.length : (pts.length - 1);
      for (var j = 0; j < maxEdge; j++) {
        var a = pts[j];
        var b = pts[(j + 1) % pts.length];
        perim += Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));
      }
      attrs.push(perim);
    }
    this.setOutputData(0, attrs);
  };

  LiteGraph.registerNodeType("attribute/Perimeter", PerimeterNode);
}

// --- PointCount ---

function registerPointCountAttributeNode() {
  function PointCountNode() {
    this.addInput("cells", 0);
    this.addOutput("attribute", 0);
    this.size = [210, 40];
  }

  PointCountNode.title = "Point Count";
  PointCountNode.prototype.getConnectionPos = attributeNodeGetConnectionPos;

  PointCountNode.prototype.onExecute = function () {
    var cells = this.getInputData(0);
    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }
    var attrs = [];
    for (var i = 0; i < cells.length; i++) {
      var pts = Voronoi.parsePathPoints(cells[i].d);
      attrs.push(pts.length);
    }
    this.setOutputData(0, attrs);
  };

  LiteGraph.registerNodeType("attribute/PointCount", PointCountNode);
}
