// Bootstrap: register nodes, create default graph, auto-run on changes

(function () {
  // Remove all built-in LiteGraph node types (basic/, math/, widget/, etc.)
  LiteGraph.clearRegisteredTypes();

  // Register node types
  registerLineNode();
  registerLinearGradientNode();
  registerRadialGradientNode();
  registerGammaNode();
  registerInvertNode();
  registerSineNode();
  registerGradientPreviewNode();
  registerVoronoiFractureNode();
  registerVoronoiCrackleNode();
  registerCellColorsNode();
  registerSquareGridNode();
  registerHexGridNode();
  registerClipBoundaryNode();
  registerSmoothNode();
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

  // Create default graph
  function createDefaultGraph() {
    graph.clear();

    // Radial Gradient → Gamma → Fracture → Crackle → SVG Output
    //                        └→ Crackle (gradient)
    var gradientNode = LiteGraph.createNode("gradient/Radial");
    gradientNode.pos = [50, 100];
    graph.add(gradientNode);

    var gammaNode = LiteGraph.createNode("gradient/Gamma");
    gammaNode.pos = [300, 140];
    graph.add(gammaNode);

    var fractureNode = LiteGraph.createNode("voronoi/Fracture");
    fractureNode.pos = [540, 50];
    graph.add(fractureNode);

    var crackleNode = LiteGraph.createNode("voronoi/Crackle");
    crackleNode.pos = [790, 50];
    graph.add(crackleNode);

    var outputNode = LiteGraph.createNode("svg/SVGOutput");
    outputNode.pos = [1040, 100];
    outputNode.widgets[0].value = 900;  // width
    outputNode.widgets[1].value = 700;  // height
    graph.add(outputNode);

    // gradient → gamma (slot 1)
    gradientNode.connect(0, gammaNode, 1);
    // gamma → fracture gradient input (slot 9)
    gammaNode.connect(0, fractureNode, 9);
    // gamma → crackle gradient input (slot 6)
    gammaNode.connect(0, crackleNode, 6);
    // fracture svg → crackle cells input (slot 5)
    fractureNode.connect(0, crackleNode, 5);
    // crackle svg → output elements (slot 3)
    crackleNode.connect(0, outputNode, 3);
  }

  createDefaultGraph();
  applyGraphConfig();
  graph.runStep();
  canvas.setDirty(true, true);

  // Run graph only when something changes (not every frame).
  // LiteGraph increments graph._version on connection changes,
  // and widget_drag.js does the same on widget edits.
  var lastVersion = graph._version;
  function checkForChanges() {
    requestAnimationFrame(checkForChanges);
    if (graph._version !== lastVersion) {
      lastVersion = graph._version;
      graph.runStep();
    }
  }
  requestAnimationFrame(checkForChanges);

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
