// Gradient PNG Output node — renders gradient to PNG, includes in ZIP output

function registerGradientPngOutputNode() {
  var layout = layoutNodeWithBottomInputs(4, 1);

  function GradientPngOutputNode() {
    addWidgetInputs(this, [
      { name: "file_name", type: 0, widgetType: "string", default: "gradient" },
      { name: "width",     type: 0, widgetType: "number", default: 900,  options: { min: 10, max: 4000, step: 10 } },
      { name: "height",    type: 0, widgetType: "number", default: 700,  options: { min: 10, max: 4000, step: 10 } },
      { name: "scale",     type: 0, widgetType: "number", default: 1,    options: { min: 0.1, max: 4, step: 0.1 } },
    ]);
    this.addInput("gradient", 0);
    this.size = [210, layout.minHeight];
    this.title = "Gradient PNG Output";
    this._lastPngBlob = null;
    this._lastPngDataUrl = null;
  }

  GradientPngOutputNode.title = "Gradient PNG Output";
  GradientPngOutputNode.min_height = layout.minHeight;
  GradientPngOutputNode.prototype.getConnectionPos = layout.getConnectionPos;

  GradientPngOutputNode.prototype.onExecute = function () {
    var fileName = getWidgetInputValue(this, 0);
    var width = getWidgetInputValue(this, 1);
    var height = getWidgetInputValue(this, 2);
    var scale = getWidgetInputValue(this, 3);
    var gradient = this.getInputData(4);

    if (!gradient || !gradient.tone) {
      gradient = { tone: function () { return 0.5; } };
    }

    var renderW = Math.round(width * scale);
    var renderH = Math.round(height * scale);

    // Render gradient to canvas
    var canvas = document.createElement("canvas");
    canvas.width = renderW;
    canvas.height = renderH;
    var ctx = canvas.getContext("2d");
    var imgData = ctx.createImageData(renderW, renderH);
    var data = imgData.data;

    for (var row = 0; row < renderH; row++) {
      var sy = (row / renderH) * height;
      for (var col = 0; col < renderW; col++) {
        var sx = (col / renderW) * width;
        var t = Voronoi.clamp(gradient.tone(sx, sy), 0, 1);
        var v = (t * 255) | 0;
        var idx = (row * renderW + col) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);

    // Store data URL for ZIP export
    this._lastPngDataUrl = canvas.toDataURL("image/png");
    this._lastPngBlob = null;
    this._fileName = fileName;

    // Convert to blob for preview
    canvas.toBlob(function (blob) {
      this._lastPngBlob = blob;
      this.setDirtyCanvas(true);
    }.bind(this), "image/png");

    // Update preview
    if (!window.__shadeSuppressPreviewUpdates) {
      if (typeof window.__shadeSetPreviewPng === "function") {
        window.__shadeSetPreviewPng(this._lastPngDataUrl);
      }
    }
  };

  GradientPngOutputNode.prototype.getPngDataUrl = function () {
    return this._lastPngDataUrl || "";
  };

  GradientPngOutputNode.prototype.getPngBlob = function () {
    return this._lastPngBlob;
  };

  GradientPngOutputNode.prototype.getExportFileName = function () {
    return this._fileName || "gradient";
  };

  GradientPngOutputNode.prototype.onDrawForeground = function (ctx) {
    if (this.flags.collapsed) return;
    if (!this._lastPngBlob) return;

    var py = layout.minHeight + 4;
    var pw = this.size[0] - 8;
    var ph = this.size[1] - py - 4;
    if (pw < 4 || ph < 4) return;

    var url = URL.createObjectURL(this._lastPngBlob);
    var img = new Image();
    img.onload = function () {
      ctx.drawImage(img, 4, py, pw, ph);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  LiteGraph.registerNodeType("output/GradientPNG", GradientPngOutputNode);
}
