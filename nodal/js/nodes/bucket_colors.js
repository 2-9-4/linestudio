// BucketColors — assigns palette colors to cells based on histogram bucket index

function registerBucketColorsNode() {
  var layout = layoutNodeWithBottomInputs(1, 1);

  function BucketColorsNode() {
    addWidgetInputs(this, [
      { name: "colors", type: 0, widgetType: "number", default: 5, options: { min: 1, max: 30, step: 1 } },
    ]);
    this.addInput("histogram", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  BucketColorsNode.title = "Bucket Colors";
  BucketColorsNode.min_height = layout.minHeight;
  BucketColorsNode.prototype.getConnectionPos = layout.getConnectionPos;

  BucketColorsNode.prototype.onExecute = function () {
    var numColors = Math.max(1, Math.round(getWidgetInputValue(this, 0)));
    var histo = this.getInputData(1);

    if (!histo || !histo.cells || !histo.buckets) {
      this.setOutputData(0, []);
      return;
    }

    var palette = Voronoi.paletteColors(numColors);
    var cells = histo.cells;
    var buckets = histo.buckets;
    var numBuckets = histo.numBuckets;
    var result = [];

    for (var i = 0; i < cells.length; i++) {
      var colorIdx = Math.floor((buckets[i] / numBuckets) * numColors);
      colorIdx = Math.min(colorIdx, numColors - 1);
      result.push({
        d: cells[i].d,
        stroke: palette[colorIdx],
        strokeWidth: cells[i].strokeWidth
      });
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("color/BucketColors", BucketColorsNode);
}
