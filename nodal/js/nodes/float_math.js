// Float Math — arithmetic operation on two numeric inputs

function registerFloatMathNode() {
  var OPS = ["+", "-", "*", "/", "%", "^", "max", "min"];
  var FUNCS = {
    "+": function (a, b) { return a + b; },
    "-": function (a, b) { return a - b; },
    "*": function (a, b) { return a * b; },
    "/": function (a, b) { return a / b; },
    "%": function (a, b) { return a % b; },
    "^": function (a, b) { return Math.pow(a, b); },
    "max": function (a, b) { return Math.max(a, b); },
    "min": function (a, b) { return Math.min(a, b); }
  };

  var layout = layoutNodeWithBottomInputs(2, 0, 1); // 2 widget inputs, 0 non-widget inputs, 1 extra row for combo

  function FloatMathNode() {
    addWidgetInputs(this, [
      { name: "A", type: 0, widgetType: "number", default: 0, options: { min: -99999, max: 99999, step: 0.01 } },
      { name: "B", type: 0, widgetType: "number", default: 0, options: { min: -99999, max: 99999, step: 0.01 } },
    ]);
    this.addWidget("combo", "op", "+", function (v) {}, { values: OPS });
    this.addOutput("result", 0);
    this.size = [180, layout.minHeight];
  }

  FloatMathNode.title = "Math";
  FloatMathNode.min_height = layout.minHeight;
  FloatMathNode.prototype.getConnectionPos = layout.getConnectionPos;

  FloatMathNode.prototype.getTitle = function () {
    var op = this.widgets[2].value;
    if (op === "max" || op === "min") return op + "(A,B)";
    return "A " + op + " B";
  };

  FloatMathNode.prototype.onExecute = function () {
    var a = getWidgetInputValue(this, 0);
    var b = getWidgetInputValue(this, 1);
    var op = this.widgets[2].value;
    var fn = FUNCS[op];
    this.setOutputData(0, fn ? fn(a, b) : 0);
  };

  LiteGraph.registerNodeType("util/Math", FloatMathNode);
}
