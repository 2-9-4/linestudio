// SVG Output node — assembles SVG, renders to preview panel

function registerOutputNode() {
  function SVGOutputNode() {
    addWidgetInputs(this, [
      { name: "width",    type: 0, widgetType: "number", default: 300,       options: { min: 10, max: 4000, step: 10 } },
      { name: "height",   type: 0, widgetType: "number", default: 200,       options: { min: 10, max: 4000, step: 10 } },
      { name: "bg_color", type: 0, widgetType: "string", default: "#ffffff" },
    ]);
    this.addWidget("toggle", "background", true, function () {}, { on: "on", off: "off" });
    this.addInput("elements", 0);
    this.size = [210, 150];
    this.title = "SVG Output";
    this.serialize_widgets = true;
  }

  SVGOutputNode.title = "SVG Output";

  SVGOutputNode.prototype.onConfigure = function (info) {
    if (info && info.widgets) {
      if (info.widgets[3] !== undefined) this.widgets[3].value = info.widgets[3];
    }
  };

  SVGOutputNode.prototype.getConnectionPos = function (is_input, slot, out) {
    out = out || new Float32Array(2);
    // Slots 0-2 are widget-aligned, slot 3 is "elements" at bottom
    if (is_input && slot === 3) {
      out[0] = this.pos[0];
      out[1] = this.pos[1] + this.size[1] - 10;
      return out;
    }
    return widgetInputConnectionPos(this, is_input, slot, out);
  };

  SVGOutputNode.prototype.onExecute = function () {
    // Slot 3 is the elements input
    var elements = [];
    var data = this.getInputData(3);
    if (data) elements.push(data);

    var width   = getWidgetInputValue(this, 0);
    var height  = getWidgetInputValue(this, 1);
    var bgColor = getWidgetInputValue(this, 2);
    var showBg  = this.widgets[3].value;
    var inner = elements.join("\n  ");
    var svgStr = svgWrap(width, height, showBg ? bgColor : null, inner);

    // Update preview
    var preview = document.getElementById("preview");
    if (preview) {
      preview.innerHTML = svgStr;
      var svgEl = preview.querySelector("svg");
      if (svgEl) {
        svgEl.removeAttribute("width");
        svgEl.removeAttribute("height");
        svgEl.style.width = "100%";
        svgEl.style.height = "100%";
        svgEl.style.objectFit = "contain";
      }
    }

    this._lastSVG = svgStr;
  };

  SVGOutputNode.prototype.getSVG = function () {
    return this._lastSVG || "";
  };

  LiteGraph.registerNodeType("svg/SVGOutput", SVGOutputNode);
}
