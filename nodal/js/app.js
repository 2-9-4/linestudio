// Bootstrap: register nodes, create default graph, auto-run on changes

(function () {
  // Remove all built-in LiteGraph node types (basic/, math/, widget/, etc.)
  LiteGraph.clearRegisteredTypes();

  // Register node types
  registerLineNode();
  registerLinearGradientNode();
  registerRadialGradientNode();
  registerGammaNode();
  registerLogNode();
  registerInvertNode();
  registerSineNode();
  registerPerlinNoiseNode();
  registerGradientPreviewNode();
  registerRemapNode();
  registerGradientQuantizeNode();
  registerVoronoiFractureNode();
  registerVoronoiSubdivideNode();
  registerLineCrackleNode();
  registerCellColorsNode();
  registerSquareGridNode();
  registerHexGridNode();
  registerTriSubdivNode();
  registerMeanderingFillNode();
  registerClipBoundaryNode();
  registerSmoothNode();
  registerFisheyeNode();
  registerRotateNode();
  registerColorAssignNode();
  registerHatchFillNode();
  registerOffsetNode();
  registerSpiralNode();
  registerCirclePackingNode();
  registerHalftoneDitherNode();
  registerFloatNode();
  registerMinAreaFitnessNode();
  registerMinAspectFitnessNode();
  registerFitsSquareFitnessNode();
  registerAllFitnessNode();
  registerSwitchNode();
  registerCountNode();
  registerFilletCornersNode();
  registerCombineSVGsNode();
  registerFilterMergeSmallSegmentsNode();
  registerAreaAttributeNode();
  registerPerimeterAttributeNode();
  registerPointCountAttributeNode();
  registerHistogramNode();
  registerBucketColorsNode();
  registerBucketFilterNode();
  registerOutputNode();

  // Create graph and canvas
  var graph = new LGraph();
  var canvasEl = document.getElementById("graph-canvas");
  var canvas = new LGraphCanvas(canvasEl, graph);

  // Expose for console debugging
  window._graph = graph;
  window._canvas = canvas;

  // Ensure links render on front canvas (survives graph.clear / graph.configure)
  function applyGraphConfig() {
    graph.config = graph.config || {};
    graph.config.links_ontop = false;

    // Draw connections behind nodes: onRender fires after bgcanvas
    // compositing but before node drawing in drawFrontCanvas.
    canvas.onRender = function (canvasEl, ctx) {
      if (!canvas.graph) return;
      ctx.save();
      canvas.ds.toCanvasContext(ctx);
      canvas.drawConnections(ctx);
      ctx.restore();
    };
  }
  applyGraphConfig();

  // Resize both canvases to fill container
  function resizeCanvas() {
    var container = canvasEl.parentElement;
    var w = container.clientWidth;
    var h = container.clientHeight;
    canvasEl.width = w;
    canvasEl.height = h;
    if (canvas.bgcanvas) {
      canvas.bgcanvas.width = w;
      canvas.bgcanvas.height = h;
    }
    canvas.setDirty(true, true);
  }
  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  // Create default graph from default-flow.json
  var lastVersion = 0;
  function createDefaultGraph() {
    graph.clear();

    fetch("default-flow.json?t=" + Date.now())
      .then(function (response) { return response.json(); })
      .then(function (data) {
        data = sanitizeGraphData(data);
        graph.configure(data);
        applyGraphConfig();
        canvas.setDirty(true, true);
        graph.runStep();
        lastVersion = graph._version;
        // Start change-watching loop
        startChangeWatch();
      })
      .catch(function (err) {
        console.error("Failed to load default flow:", err);
      });
  }

  // Run graph only when something changes (not every frame).
  // LiteGraph increments graph._version on connection changes,
  // and widget_drag.js does the same on widget edits.
  function startChangeWatch() {
    function checkForChanges() {
      requestAnimationFrame(checkForChanges);
      if (graph._version !== lastVersion) {
        lastVersion = graph._version;
        graph.runStep();
      }
    }
    requestAnimationFrame(checkForChanges);
  }

  createDefaultGraph();

  // Node search panel (replaces right-click "Add Node" menu on empty canvas)
  setupNodeSearch(canvas, graph);

  // --- Save SVG ---
  document.getElementById("save-svg-btn").addEventListener("click", function () {
    var nodes = graph.findNodesByType("svg/SVGOutput");
    if (nodes.length === 0) return;
    var svgStr = nodes[0].getSVG();
    if (!svgStr) return;
    var blob = new Blob([svgStr], { type: "image/svg+xml" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "output.svg";
    a.click();
    URL.revokeObjectURL(url);
  });

  // --- Save Flow (graph JSON) ---
  document.getElementById("save-flow-btn").addEventListener("click", function () {
    var data = JSON.stringify(graph.serialize(), null, 2);
    var blob = new Blob([data], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "flow.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  // --- Load Flow (graph JSON) ---
  var fileInput = document.getElementById("load-flow-input");
  document.getElementById("load-flow-btn").addEventListener("click", function () {
    fileInput.click();
  });
  fileInput.addEventListener("change", function (e) {
    var file = e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (ev) {
      try {
        var data = JSON.parse(ev.target.result);
        data = sanitizeGraphData(data);
        graph.configure(data);
        applyGraphConfig();
        // Reset canvas view to fit graph
        canvas.ds.reset();
        canvas.setDirty(true, true);
        graph.runStep();
      } catch (err) {
        console.error("Failed to load flow:", err);
      }
    };
    reader.readAsText(file);
    fileInput.value = "";
  });

  // --- Resizable preview panel (persisted to localStorage) ---
  var resizer = document.getElementById("panel-resizer");
  var previewPanel = document.getElementById("preview-panel");
  var mainEl = document.getElementById("main");
  var dragging = false;
  var PREVIEW_WIDTH_KEY = "shade-preview-width";

  var saved = localStorage.getItem(PREVIEW_WIDTH_KEY);
  if (saved) {
    previewPanel.style.width = saved + "px";
    resizeCanvas();
  }

  resizer.addEventListener("mousedown", function (e) {
    dragging = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    e.preventDefault();
  });

  window.addEventListener("mousemove", function (e) {
    if (!dragging) return;
    var mainRect = mainEl.getBoundingClientRect();
    var newWidth = mainRect.right - e.clientX - resizer.offsetWidth;
    newWidth = Math.max(200, Math.min(newWidth, mainRect.width - 300));
    previewPanel.style.width = newWidth + "px";
    resizeCanvas();
  });

  window.addEventListener("mouseup", function () {
    if (dragging) {
      dragging = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      localStorage.setItem(PREVIEW_WIDTH_KEY, parseInt(previewPanel.style.width));
    }
  });
})();
