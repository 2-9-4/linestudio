// BucketFilter — keeps only cells within a specified bucket range from histogram output

function registerBucketFilterNode() {
  var layout = layoutNodeWithBottomInputs(2, 1);

  function BucketFilterNode() {
    addWidgetInputs(this, [
      { name: "bucket_min", type: 0, widgetType: "number", default: 0, options: { min: 0, max: 29, step: 1 } },
      { name: "bucket_max", type: 0, widgetType: "number", default: 4, options: { min: 0, max: 29, step: 1 } },
    ]);
    this.addInput("histogram", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  BucketFilterNode.title = "Bucket Filter";
  BucketFilterNode.min_height = layout.minHeight;
  BucketFilterNode.prototype.getConnectionPos = layout.getConnectionPos;

  BucketFilterNode.prototype.onExecute = function () {
    var bucketMin = Math.round(getWidgetInputValue(this, 0));
    var bucketMax = Math.round(getWidgetInputValue(this, 1));
    var histo = this.getInputData(2);

    if (!histo || !histo.cells || !histo.buckets) {
      this.setOutputData(0, []);
      return;
    }

    var result = [];
    for (var i = 0; i < histo.cells.length; i++) {
      if (histo.buckets[i] >= bucketMin && histo.buckets[i] <= bucketMax) {
        result.push(histo.cells[i]);
      }
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("util/BucketFilter", BucketFilterNode);
}
