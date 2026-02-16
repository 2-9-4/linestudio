// SVG Output node — assembles SVG, renders to preview panel

function registerOutputNode() {
  function SVGOutputNode() {
    this.addInput("elements", 0);
    this.addWidget("number", "width", 300, function () {}, { min: 10, max: 4000, step: 10 });
    this.addWidget("number", "height", 200, function () {}, { min: 10, max: 4000, step: 10 });
    this.addWidget("string", "bg_color", "#ffffff");
    this.size = [210, 150];
    this.title = "SVG Output";
  }

  SVGOutputNode.title = "SVG Output";

  SVGOutputNode.prototype.onExecute = function () {
    var elements = [];

    // LiteGraph 0.7: inputs have .link (single ID) by default
    // Collect from all inputs (user can add more input slots later)
    for (var i = 0; i < this.inputs.length; i++) {
      var data = this.getInputData(i);
      if (data) elements.push(data);
    }

    var width = this.widgets[0].value;
    var height = this.widgets[1].value;
    var bgColor = this.widgets[2].value;
    var inner = elements.join("\n  ");
    var svgStr = svgWrap(width, height, bgColor, inner);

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
