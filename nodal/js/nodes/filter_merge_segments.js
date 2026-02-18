// FilterMergeSmallSegments — removes/merges edges below a minimum length threshold
// Prevents crackle artifacts on tightly-packed geometry (like tight spiral centers)

function registerFilterMergeSmallSegmentsNode() {
  var layout = layoutNodeWithBottomInputs(1, 1);

  function FilterMergeSmallSegmentsNode() {
    addWidgetInputs(this, [
      { name: "min_length", type: 0, widgetType: "number", default: 1.0, options: { min: 0.1, max: 100, step: 0.1 } },
    ]);
    this.addInput("cells", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  FilterMergeSmallSegmentsNode.title = "Filter Merge Segments";
  FilterMergeSmallSegmentsNode.min_height = layout.minHeight;
  FilterMergeSmallSegmentsNode.prototype.getConnectionPos = layout.getConnectionPos;

  FilterMergeSmallSegmentsNode.prototype.onExecute = function () {
    var minLength = getWidgetInputValue(this, 0);
    var cells = this.getInputData(1);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];

    for (var ci = 0; ci < cells.length; ci++) {
      var cell = cells[ci];
      var points = cell.points || Voronoi.parsePathPoints(cell.d);

      if (points.length < 2) {
        // Can't merge single points; pass through
        result.push(cell);
        continue;
      }

      // Check if path is closed
      var isClosed = /[Zz]\s*$/.test(cell.d);

      // Keep points that are at least minLength away from the last kept point
      // This naturally merges short edges together
      var filtered = [];
      if (points.length === 0) continue;

      var lastKeptIdx = 0;
      filtered.push(points[0]);

      for (var pi = 1; pi < points.length; pi++) {
        var p = points[pi];
        var lastKept = points[lastKeptIdx];
        var distFromLast = Math.hypot(p[0] - lastKept[0], p[1] - lastKept[1]);

        if (distFromLast >= minLength) {
          filtered.push(p);
          lastKeptIdx = pi;
        }
      }

      // For open paths, always include the last point if not already there
      if (!isClosed && points.length > 0) {
        if (lastKeptIdx !== points.length - 1) {
          filtered.push(points[points.length - 1]);
        }
      }

      // Rebuild path from filtered points
      if (filtered.length >= 2) {
        var pathStr = "M " + filtered[0][0].toFixed(2) + " " + filtered[0][1].toFixed(2);
        for (var pi = 1; pi < filtered.length; pi++) {
          pathStr += " L " + filtered[pi][0].toFixed(2) + " " + filtered[pi][1].toFixed(2);
        }
        if (isClosed) pathStr += " Z";

        result.push({
          d: pathStr,
          stroke: cell.stroke,
          strokeWidth: cell.strokeWidth
        });
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("util/FilterMergeSegments", FilterMergeSmallSegmentsNode);
}
