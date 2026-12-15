// SVG Output node — assembles SVG, renders to preview panel

function registerOutputNode() {
  var layout = layoutNodeWithBottomInputs(4, 1, 1);  // 4 widget inputs, 1 non-widget, 1 extra toggle row

  function SVGOutputNode() {
    addWidgetInputs(this, [
      { name: "file_name", type: 0, widgetType: "string", default: "output" },
      { name: "width",    type: 0, widgetType: "number", default: 300,       options: { min: 10, max: 4000, step: 10 } },
      { name: "height",   type: 0, widgetType: "number", default: 200,       options: { min: 10, max: 4000, step: 10 } },
      { name: "bg_color", type: 0, widgetType: "string", default: "#ffffff" },
    ]);
    this.addWidget("toggle", "background", true, function () {}, { on: "on", off: "off" });
    this.addInput("elements", 0);
    this.size = [210, layout.minHeight];
    this.title = "SVG Output";
  }

  SVGOutputNode.title = "SVG Output";
  SVGOutputNode.min_height = layout.minHeight;
  SVGOutputNode.prototype.getConnectionPos = layout.getConnectionPos;

  SVGOutputNode.prototype.onExecute = function () {
    // Slot 4 is the elements input — can be cell objects or SVG string
    var data = this.getInputData(4);
    var inner = "";

    if (data) {
      // If it's an array of cell objects, convert to SVG
      if (Array.isArray(data) && data.length > 0 && data[0].d) {
        inner = Voronoi.buildCellSvg(data);
      }
      // If it's a string (SVG), use it directly
      else if (typeof data === "string") {
        inner = data;
      }
    }

    var renderContext = window.__shadeRenderContext || null;
    var width   = (renderContext && renderContext.active && renderContext.outputWidth != null)
      ? renderContext.outputWidth
      : getWidgetInputValue(this, 1);
    var height  = (renderContext && renderContext.active && renderContext.outputHeight != null)
      ? renderContext.outputHeight
      : getWidgetInputValue(this, 2);
    var bgColor = getWidgetInputValue(this, 3);
    var showBg  = this.widgets[4].value;
    var svgStr = svgWrap(width, height, showBg ? bgColor : null, inner);

    // Update preview
    if (!window.__shadeSuppressPreviewUpdates) {
      if (typeof window.__shadeSetPreviewSVG === "function") {
        window.__shadeSetPreviewSVG(svgStr);
      } else {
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
      }
    }

    this._lastSVG = svgStr;
  };

  SVGOutputNode.prototype.getSVG = function () {
    return this._lastSVG || "";
  };

  SVGOutputNode.prototype.getExportFileName = function () {
    return this.widgets[0] ? this.widgets[0].value : "output";
  };

  LiteGraph.registerNodeType("svg/SVGOutput", SVGOutputNode);
}
