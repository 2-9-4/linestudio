function registerSeedVariationNode() {
  function SeedVariationNode() {
    addWidgetInputs(this, [
      { name: "base",    type: 0, widgetType: "number", default: 42, options: { min: -2147483647, max: 2147483647, step: 1 } },
      { name: "count",   type: 0, widgetType: "number", default: 8,  options: { min: 1, max: 500, step: 1 } },
      { name: "step",    type: 0, widgetType: "number", default: 1,  options: { min: 1, max: 100000, step: 1 } },
      { name: "preview", type: 0, widgetType: "number", default: 0,  options: { min: 0, max: 499, step: 1 } },
    ]);
    this.addOutput("value", 0);
    this.size = [190, 120];
  }

  SeedVariationNode.title = "Seed Variations";

  SeedVariationNode.prototype.getConnectionPos = function (is_input, slot, out) {
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  SeedVariationNode.prototype.getVariationCount = function () {
    return Math.max(1, Math.round(getWidgetInputValue(this, 1)));
  };

  SeedVariationNode.prototype.onExecute = function () {
    var base = Math.round(getWidgetInputValue(this, 0));
    var count = this.getVariationCount();
    var step = Math.max(1, Math.round(getWidgetInputValue(this, 2)));
    var previewIndex = Math.max(0, Math.round(getWidgetInputValue(this, 3)));
    var exportContext = window.__shadeExportContext || null;

    var index = previewIndex;
    if (exportContext && exportContext.active) {
      index = Math.min(exportContext.variationIndex || 0, count - 1);
    } else {
      index = Math.min(previewIndex, count - 1);
    }

    this.setOutputData(0, base + index * step);
  };

  LiteGraph.registerNodeType("util/SeedVariations", SeedVariationNode);
}
