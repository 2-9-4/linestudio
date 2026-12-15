// Float — constant numeric value output

function registerFloatNode() {
  function FloatNode() {
    addWidgetInputs(this, [
      { name: "value", type: 0, widgetType: "number", default: 1.0, options: { min: -99999, max: 99999, step: 0.01 } },
    ]);
    this.addOutput("value", 0);
    this.size = [160, 50];
  }

  FloatNode.title = "Float";
  FloatNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };
  FloatNode.prototype.onExecute = function () {
    this.setOutputData(0, getWidgetInputValue(this, 0));
  };

  LiteGraph.registerNodeType("util/Float", FloatNode);
}
