// Bootstrap: register nodes, create default graph, auto-run on changes

(function () {
  // Remove all built-in LiteGraph node types (basic/, math/, widget/, etc.)
  LiteGraph.clearRegisteredTypes();
  LiteGraph.registerNodeType("graph/subgraph", LiteGraph.Subgraph);
  LiteGraph.registerNodeType("graph/input", LiteGraph.GraphInput);
  LiteGraph.registerNodeType("graph/output", LiteGraph.GraphOutput);

  // Register node types
  registerLineNode();
  registerLinearGradientNode();
  registerRadialGradientNode();
  registerGammaNode();
  registerLogNode();
  registerInvertNode();
  registerSineNode();
  registerPerlinNoiseNode();
  registerGradientMathNode();
  registerGradientOffsetNode();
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
  registerAnimationTimeNode();
  registerSeedVariationNode();
  registerRerouteNode();
  registerSplitNode();
  registerCountNode();
  registerFilletCornersNode();
  registerInscribedSquareNode();
  registerExtrude3dNode();
  registerExtrude3dViewNode();
  registerPunchHolesNode();
  registerTranslate3dNode();
  registerCombine3dNode();
  registerViewer3dNode();
  registerNoise3dNode();
  registerScale3dNode();
  registerBoolean3dNode();
  registerCombineSVGsNode();
  registerFilterMergeSmallSegmentsNode();
  registerAreaAttributeNode();
  registerPerimeterAttributeNode();
  registerPointCountAttributeNode();
  registerHistogramNode();
  registerBucketColorsNode();
  registerBucketFilterNode();
  registerFillColorNode();
  registerOutputNode();

  // Create graph and canvas
  var graph = new LGraph();
  var canvasEl = document.getElementById("graph-canvas");
  var canvas = new LGraphCanvas(canvasEl, graph);
  var readyResolved = false;
  var readyResolve;
  window.__shadeReady = new Promise(function (resolve) {
    readyResolve = resolve;
  });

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
  var lastWidgetSignature = "";

  function getWidgetSignature() {
    var nodes = graph._nodes || [];
    var parts = [];

    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      if (!node.widgets || !node.widgets.length) continue;

      parts.push(String(node.id));
      for (var j = 0; j < node.widgets.length; j += 1) {
        var widget = node.widgets[j];
        var value = widget ? widget.value : "";
        if (typeof value === "function") value = "[function]";
        parts.push((widget ? widget.name : "widget") + "=" + String(value));
      }
    }

    return parts.join("|");
  }

  function runGraphPasses(passCount) {
    var passes = Math.max(1, passCount || 2);
    for (var i = 0; i < passes; i += 1) {
      graph.runStep();
    }
  }

  function syncGraphChangeState() {
    lastVersion = graph._version;
    lastWidgetSignature = getWidgetSignature();
  }

  function markReady() {
    if (!readyResolved && readyResolve) {
      readyResolved = true;
      readyResolve(true);
    }
  }

  function loadGraphData(data, resetView) {
    data = sanitizeGraphData(data);
    graph.configure(data);
    applyGraphConfig();
    if (resetView && canvas.ds && typeof canvas.ds.reset === "function") {
      canvas.ds.reset();
    }
    canvas.setDirty(true, true);
    runGraphPasses(2);
    syncGraphChangeState();
  }

  function createDefaultGraph() {
    graph.clear();

    fetch("default-flow.json?t=" + Date.now())
      .then(function (response) { return response.json(); })
      .then(function (data) {
        loadGraphData(data, false);
        markReady();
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
      var widgetSignature = getWidgetSignature();
      if (graph._version !== lastVersion || widgetSignature !== lastWidgetSignature) {
        runGraphPasses(2);
        lastVersion = graph._version;
        lastWidgetSignature = getWidgetSignature();
      }
    }
    requestAnimationFrame(checkForChanges);
  }

  createDefaultGraph();

  // Node search panel (replaces right-click "Add Node" menu on empty canvas)
  setupNodeSearch(canvas, graph);

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 0);
  }

  function slugifyFilePart(value, fallback) {
    var slug = String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return slug || fallback;
  }

  function padNumber(value, width) {
    var str = String(value);
    while (str.length < width) str = "0" + str;
    return str;
  }

  function getVariationNodes() {
    var nodes = graph._nodes || [];
    var variations = [];
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var hasLinkedOutput = false;
      if (node.outputs) {
        for (var j = 0; j < node.outputs.length; j += 1) {
          if (node.outputs[j] && node.outputs[j].links && node.outputs[j].links.length > 0) {
            hasLinkedOutput = true;
            break;
          }
        }
      }
      if (typeof node.getVariationCount === "function" && hasLinkedOutput) {
        variations.push(nodes[i]);
      }
    }
    return variations;
  }

  function getVariationExportCount() {
    var variationNodes = getVariationNodes();
    var count = 1;
    for (var i = 0; i < variationNodes.length; i += 1) {
      count = Math.max(count, variationNodes[i].getVariationCount());
    }
    return count;
  }

  function collectSVGExports(variationIndex, variationCount) {
    var nodes = graph.findNodesByType("svg/SVGOutput");
    var exports = [];
    var usedNames = {};
    var hasVariations = variationCount > 1;
    var suffixWidth = String(variationCount).length;
    var variationSuffix = hasVariations
      ? "-v" + padNumber((variationIndex || 0) + 1, suffixWidth)
      : "";

    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var svgStr = typeof node.getSVG === "function" ? node.getSVG() : "";
      if (!svgStr) continue;

      var requestedName = typeof node.getExportFileName === "function"
        ? node.getExportFileName()
        : node.title;
      var baseName = slugifyFilePart(requestedName, "output");
      var occurrence = (usedNames[baseName] || 0) + 1;
      usedNames[baseName] = occurrence;
      var dedupedBase = occurrence === 1
        ? baseName
        : baseName + "-" + occurrence;
      var fileName = dedupedBase + variationSuffix + ".svg";
      exports.push({
        name: fileName,
        svg: svgStr
      });
    }

    return exports;
  }

  function renderAllSVGExports(renderContext) {
    var variationCount = getVariationExportCount();
    var exports = [];
    var previousContext = window.__shadeExportContext || null;
    var previousRenderContext = window.__shadeRenderContext || null;

    try {
      window.__shadeRenderContext = renderContext || null;
      for (var i = 0; i < variationCount; i += 1) {
        window.__shadeExportContext = {
          active: variationCount > 1,
          variationIndex: i,
          variationCount: variationCount
        };
        runGraphPasses(2);
        var batch = collectSVGExports(i, variationCount);
        for (var j = 0; j < batch.length; j += 1) {
          exports.push(batch[j]);
        }
      }
    } finally {
      window.__shadeExportContext = previousContext;
      window.__shadeRenderContext = previousRenderContext;
      runGraphPasses(2);
    }

    return exports;
  }

  window.ShadeApp = {
    waitUntilReady: function () {
      return window.__shadeReady;
    },
    loadGraphData: function (data) {
      loadGraphData(data, true);
      return true;
    },
    renderSVGExports: function (renderContext) {
      return renderAllSVGExports(renderContext || null);
    },
    serializeGraph: function () {
      return graph.serialize();
    }
  };

  // --- Save SVG ---
  document.getElementById("save-svg-btn").addEventListener("click", function () {
    var svgExports = renderAllSVGExports();
    if (svgExports.length === 0) return;
    if (svgExports.length === 1) {
      downloadBlob(new Blob([svgExports[0].svg], { type: "image/svg+xml" }), svgExports[0].name);
      return;
    }
    var archive = buildZipArchive(svgExports.map(function (item) {
      return { name: item.name, data: item.svg };
    }));
    downloadBlob(archive, "svgs.zip");
  });

  // --- Save all SVGs as ZIP ---
  document.getElementById("save-svg-zip-btn").addEventListener("click", function () {
    var svgExports = renderAllSVGExports();
    if (svgExports.length === 0) return;
    var archive = buildZipArchive(svgExports.map(function (item) {
      return { name: item.name, data: item.svg };
    }));
    downloadBlob(archive, "svgs.zip");
  });

  // --- Save Flow (graph JSON) ---
  document.getElementById("save-flow-btn").addEventListener("click", function () {
    var data = JSON.stringify(graph.serialize(), null, 2);
    downloadBlob(new Blob([data], { type: "application/json" }), "flow.json");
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
        loadGraphData(data, true);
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
