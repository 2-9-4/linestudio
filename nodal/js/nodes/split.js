function registerSplitNode() {
  var layout = layoutNodeWithBottomInputs(1, 1);

  function ensureSplitOutputs(node, count) {
    count = Math.max(2, Math.min(6, Math.round(count)));

    while (!node.outputs || node.outputs.length < count) {
      var index = node.outputs ? node.outputs.length : 0;
      node.addOutput("out_" + (index + 1), 0);
    }

    while (node.outputs && node.outputs.length > count) {
      node.removeOutput(node.outputs.length - 1);
    }
  }

  function SplitNode() {
    addWidgetInputs(this, [
      { name: "count", type: 0, widgetType: "number", default: 2, options: { min: 2, max: 6, step: 1 } },
    ]);
    this.addInput("input", 0);
    ensureSplitOutputs(this, 2);
    this.size = [170, layout.minHeight];
  }

  SplitNode.title = "Split";
  SplitNode.min_height = layout.minHeight;
  SplitNode.prototype.getConnectionPos = layout.getConnectionPos;

  SplitNode.prototype.onExecute = function () {
    var count = Math.max(2, Math.min(6, Math.round(getWidgetInputValue(this, 0))));
    ensureSplitOutputs(this, count);

    var data = this.getInputData(1);
    for (var i = 0; i < count; i++) {
      this.setOutputData(i, data);
    }
  };

  LiteGraph.registerNodeType("util/Split", SplitNode);
}
