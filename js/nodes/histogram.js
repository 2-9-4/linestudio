// Histogram — bins cells into N buckets based on a parallel attribute array
// Output: { cells, buckets, numBuckets } for downstream color/filter nodes

function registerHistogramNode() {
  var layout = layoutNodeWithBottomInputs(1, 2);

  function HistogramNode() {
    addWidgetInputs(this, [
      { name: "buckets", type: 0, widgetType: "number", default: 5, options: { min: 2, max: 30, step: 1 } },
    ]);
    this.addInput("cells", 0);
    this.addInput("attribute", 0);
    this.addOutput("histogram", 0);
    this.size = [210, layout.minHeight];
  }

  HistogramNode.title = "Histogram";
  HistogramNode.min_height = layout.minHeight;
  HistogramNode.prototype.getConnectionPos = layout.getConnectionPos;

  HistogramNode.prototype.onExecute = function () {
    var numBuckets = Math.max(2, Math.round(getWidgetInputValue(this, 0)));
    var cells = this.getInputData(1);
    var attrs = this.getInputData(2);

    if (!cells || !cells.length || !attrs || !attrs.length) {
      this.setOutputData(0, null);
      return;
    }

    var count = Math.min(cells.length, attrs.length);

    // Find min/max
    var minVal = attrs[0];
    var maxVal = attrs[0];
    for (var i = 1; i < count; i++) {
      if (attrs[i] < minVal) minVal = attrs[i];
      if (attrs[i] > maxVal) maxVal = attrs[i];
    }

    // Equal-width binning
    var range = maxVal - minVal;
    var bucketIndices = [];
    for (var i = 0; i < count; i++) {
      var normalized = range > 1e-9 ? (attrs[i] - minVal) / range : 0.5;
      var bucket = Math.floor(normalized * numBuckets);
      bucket = Math.min(bucket, numBuckets - 1);
      bucketIndices.push(bucket);
    }

    this.setOutputData(0, {
      cells: cells.slice(0, count),
      buckets: bucketIndices,
      numBuckets: numBuckets
    });
  };

  LiteGraph.registerNodeType("util/Histogram", HistogramNode);
}
