function registerSwitchNode() {
  var layout = layoutNodeWithBottomInputs(0, 2, 1);

  function SwitchNode() {
    this.widgets_up = true;
    this.addWidget("combo", "input", "A", function () {}, { values: ["A", "B"] });
    this.addInput("A", 0);
    this.addInput("B", 0);
    this.addOutput("svg_element", 0);
    this.size = [160, layout.minHeight];
  }
  SwitchNode.title = "Switch";
  SwitchNode.min_height = layout.minHeight;
  SwitchNode.prototype.getConnectionPos = layout.getConnectionPos;
  SwitchNode.prototype.onExecute = function () {
    var which = this.widgets[0].value === "A" ? 0 : 1;
    var cells = this.getInputData(which);
    this.setOutputData(0, cells || []);
  };
  LiteGraph.registerNodeType("util/Switch", SwitchNode);
}
