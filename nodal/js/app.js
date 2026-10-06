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
  registerFlameNoiseNode();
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
  registerLineGridNode();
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
  registerTopoRoundNode();
  registerSpiralNode();
  registerCirclePackingNode();
  registerHalftoneDitherNode();
  registerFloatNode();
  registerFloatMathNode();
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
  registerGradientPngOutputNode();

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
  var previewEl = document.getElementById("preview");
  var previewStatusEl = document.getElementById("preview-status");
  var previewOutputSelect = document.getElementById("preview-output-select");
  var previewVideoBtn = document.getElementById("preview-video-btn");
  var previewDurationInput = document.getElementById("preview-video-duration");
  var previewSkipInput = document.getElementById("preview-video-skip");
  var previewResetBtn = document.getElementById("preview-reset-btn");
  var livePreviewExports = [];
  var selectedPreviewOutputId = "";
  var videoPreviewState = {
    active: false,
    rendering: false,
    frames: [],
    rafId: 0,
    token: 0,
    startedAt: 0,
    frameDurationMs: 0
  };

  // SVG preview pan/zoom state
  var previewPanZoom = {
    scale: 1,
    panX: 0,
    panY: 0,
    isPanning: false,
    startPanX: 0,
    startPanY: 0
  };

  function applyPreviewTransform() {
    if (!previewEl) return;
    var svgEl = previewEl.querySelector("svg");
    if (svgEl) {
      svgEl.style.transform = "translate(" + previewPanZoom.panX + "px, " + previewPanZoom.panY + "px) scale(" + previewPanZoom.scale + ")";
    }
    // Show/hide reset button based on transform
    if (previewResetBtn) {
      var needsReset = previewPanZoom.scale !== 1 || previewPanZoom.panX !== 0 || previewPanZoom.panY !== 0;
      previewResetBtn.style.display = needsReset ? "block" : "none";
    }
  }

  function resetPreviewView() {
    previewPanZoom.scale = 1;
    previewPanZoom.panX = 0;
    previewPanZoom.panY = 0;
    applyPreviewTransform();
  }

  function setupPreviewPanZoom() {
    if (!previewEl) return;

    // Mouse wheel zoom
    previewEl.addEventListener("wheel", function(e) {
      e.preventDefault();
      var rect = previewEl.getBoundingClientRect();
      var mouseX = e.clientX - rect.left;
      var mouseY = e.clientY - rect.top;

      var zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
      var newScale = Math.max(0.1, Math.min(50, previewPanZoom.scale * zoomFactor));

      // Adjust pan to zoom towards cursor
      var scaleRatio = newScale / previewPanZoom.scale;
      previewPanZoom.panX = mouseX - scaleRatio * (mouseX - previewPanZoom.panX);
      previewPanZoom.panY = mouseY - scaleRatio * (mouseY - previewPanZoom.panY);
      previewPanZoom.scale = newScale;

      applyPreviewTransform();
    }, { passive: false });

    // Mouse drag pan
    previewEl.addEventListener("mousedown", function(e) {
      // Ignore if clicking on the reset button
      if (e.target === previewResetBtn) return;
      if (e.button !== 0) return; // Only left mouse button

      previewPanZoom.isPanning = true;
      previewPanZoom.startPanX = e.clientX - previewPanZoom.panX;
      previewPanZoom.startPanY = e.clientY - previewPanZoom.panY;
      previewEl.classList.add("preview-panning");
      e.preventDefault();
    });

    window.addEventListener("mousemove", function(e) {
      if (!previewPanZoom.isPanning) return;

      previewPanZoom.panX = e.clientX - previewPanZoom.startPanX;
      previewPanZoom.panY = e.clientY - previewPanZoom.startPanY;
      applyPreviewTransform();
    });

    window.addEventListener("mouseup", function(e) {
      if (previewPanZoom.isPanning) {
        previewPanZoom.isPanning = false;
        previewEl.classList.remove("preview-panning");
      }
    });

    // Double-click to reset
    previewEl.addEventListener("dblclick", function(e) {
      if (e.target === previewResetBtn) return;
      resetPreviewView();
    });

    // Reset button click
    if (previewResetBtn) {
      previewResetBtn.addEventListener("click", function(e) {
        e.stopPropagation();
        resetPreviewView();
      });
    }
  }

  window.__shadeSuppressPreviewUpdates = false;

  function setPreviewSVG(svgStr) {
    if (!previewEl) return;
    previewEl.innerHTML = svgStr || "";
    var svgEl = previewEl.querySelector("svg");
    if (svgEl) {
      svgEl.removeAttribute("width");
      svgEl.removeAttribute("height");
      svgEl.style.width = "100%";
      svgEl.style.height = "100%";
      svgEl.style.objectFit = "contain";
    }
    // Re-append reset button if it was removed
    if (previewResetBtn && !previewEl.contains(previewResetBtn)) {
      previewEl.appendChild(previewResetBtn);
    }
    // Reset view when new SVG is loaded
    resetPreviewView();
  }

  function setPreviewStatus(text) {
    if (previewStatusEl) previewStatusEl.textContent = text;
  }

  function updateVideoPreviewButton() {
    if (!previewVideoBtn) return;
    if (videoPreviewState.rendering) {
      previewVideoBtn.textContent = "Cancel Video";
    } else if (videoPreviewState.active) {
      previewVideoBtn.textContent = "Stop Video";
    } else {
      previewVideoBtn.textContent = "Preview Video";
    }
  }

  function stopVideoPreviewLoop() {
    if (videoPreviewState.rafId) {
      cancelAnimationFrame(videoPreviewState.rafId);
      videoPreviewState.rafId = 0;
    }
  }

  function stopVideoPreview(options) {
    options = options || {};
    videoPreviewState.token += 1;
    videoPreviewState.rendering = false;
    videoPreviewState.active = false;
    videoPreviewState.frames = [];
    videoPreviewState.startedAt = 0;
    videoPreviewState.frameDurationMs = 0;
    window.__shadeSuppressPreviewUpdates = false;
    stopVideoPreviewLoop();
    updateVideoPreviewButton();
    setPreviewStatus(options.status || "Live preview");
    if (options.restoreLive !== false) runLiveGraphPasses(1);
  }

  function getVideoPreviewConfig() {
    var fps = 30;
    var duration = 1;
    var timeNodes = graph.findNodesByType("util/Time");

    if (timeNodes.length > 0) {
      fps = Math.max(1, Number(getWidgetInputValue(timeNodes[0], 0)) || fps);
      duration = Math.max(0.01, Number(getWidgetInputValue(timeNodes[0], 1)) || duration);
    }

    var previewDuration = Math.max(0.5, Math.min(Number(previewDurationInput.value) || 3, duration));
    var skip = Math.max(1, Math.round(Number(previewSkipInput.value) || 1));

    var totalFrames = Math.max(1, Math.round(duration * fps));
    var previewFrames = Math.max(1, Math.round(previewDuration * fps));
    var sampleCount = Math.max(1, Math.ceil(previewFrames / skip));

    return {
      fps: fps,
      duration: duration,
      totalFrames: totalFrames,
      sampleCount: sampleCount,
      skip: skip,
      playbackFps: Math.max(1, fps / skip)
    };
  }

  updateVideoPreviewButton();
  setPreviewStatus("Live preview");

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

  function getSelectedPreviewExport(exports) {
    var list = exports || livePreviewExports;
    if (!list.length) return null;

    for (var i = 0; i < list.length; i += 1) {
      if (String(list[i].nodeId) === String(selectedPreviewOutputId)) {
        return list[i];
      }
    }

    return list[0];
  }

  function syncPreviewOutputOptions(exports) {
    livePreviewExports = exports.slice();

    if (!previewOutputSelect) return;

    var nextSelectedId = selectedPreviewOutputId;
    var hasSelected = false;

    previewOutputSelect.innerHTML = "";

    if (!exports.length) {
      var emptyOption = document.createElement("option");
      emptyOption.value = "";
      emptyOption.textContent = "No SVG outputs";
      previewOutputSelect.appendChild(emptyOption);
      previewOutputSelect.disabled = true;
      selectedPreviewOutputId = "";
      return;
    }

    for (var i = 0; i < exports.length; i += 1) {
      var item = exports[i];
      var option = document.createElement("option");
      option.value = String(item.nodeId);
      option.textContent = item.name;
      previewOutputSelect.appendChild(option);
      if (String(item.nodeId) === String(nextSelectedId)) {
        hasSelected = true;
      }
    }

    if (!hasSelected) {
      nextSelectedId = String(exports[0].nodeId);
    }

    selectedPreviewOutputId = nextSelectedId;
    previewOutputSelect.value = nextSelectedId;
    previewOutputSelect.disabled = exports.length <= 1;
  }

  function refreshLivePreviewFromOutputs() {
    if (window.__shadeSuppressPreviewUpdates) return;

    var exports = collectSVGExports(0, 1);
    syncPreviewOutputOptions(exports);

    var selected = getSelectedPreviewExport(exports);
    setPreviewSVG(selected ? selected.svg : "");
  }

  function runLiveGraphPasses(passCount) {
    runGraphPasses(passCount);
    refreshLivePreviewFromOutputs();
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
    if (videoPreviewState.active || videoPreviewState.rendering) {
      stopVideoPreview({ restoreLive: false, status: "Live preview" });
    }
    data = sanitizeGraphData(data);
    graph.configure(data);
    applyGraphConfig();
    if (resetView && canvas.ds && typeof canvas.ds.reset === "function") {
      canvas.ds.reset();
    }
    canvas.setDirty(true, true);
    runLiveGraphPasses(1);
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
        if (videoPreviewState.active || videoPreviewState.rendering) {
          stopVideoPreview({ restoreLive: false, status: "Live preview" });
        }
        runLiveGraphPasses(1);
        lastVersion = graph._version;
        lastWidgetSignature = getWidgetSignature();
      }
    }
    requestAnimationFrame(checkForChanges);
  }

  // Initialize pan/zoom for preview
  setupPreviewPanZoom();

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
        nodeId: node.id,
        name: fileName,
        svg: svgStr
      });
    }

    return exports;
  }

  function collectPngExports(variationIndex, variationCount) {
    var nodes = graph.findNodesByType("output/GradientPNG");
    var exports = [];
    var usedNames = {};
    var hasVariations = variationCount > 1;
    var suffixWidth = String(variationCount).length;
    var variationSuffix = hasVariations
      ? "-v" + padNumber((variationIndex || 0) + 1, suffixWidth)
      : "";

    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var dataUrl = typeof node.getPngDataUrl === "function" ? node.getPngDataUrl() : "";
      if (!dataUrl) continue;

      var requestedName = typeof node.getExportFileName === "function"
        ? node.getExportFileName()
        : node.title;
      var baseName = slugifyFilePart(requestedName, "gradient");
      var occurrence = (usedNames[baseName] || 0) + 1;
      usedNames[baseName] = occurrence;
      var dedupedBase = occurrence === 1
        ? baseName
        : baseName + "-" + occurrence;
      var fileName = dedupedBase + variationSuffix + ".png";

      // Extract base64 data from data URL
      var commaIdx = dataUrl.indexOf(",");
      var base64Data = dataUrl.substring(commaIdx + 1);

      exports.push({
        nodeId: node.id,
        name: fileName,
        data: base64Data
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
        runGraphPasses(1);
        var batch = collectSVGExports(i, variationCount);
        for (var j = 0; j < batch.length; j += 1) {
          exports.push(batch[j]);
        }
      }
    } finally {
      window.__shadeExportContext = previousContext;
      window.__shadeRenderContext = previousRenderContext;
      runLiveGraphPasses(1);
    }

    return exports;
  }

  function startVideoPreviewLoop(frames, config, outputCount, token) {
    if (token !== videoPreviewState.token) return;

    videoPreviewState.rendering = false;
    videoPreviewState.active = true;
    videoPreviewState.frames = frames.slice();
    videoPreviewState.startedAt = performance.now();
    videoPreviewState.frameDurationMs = 1000 / config.playbackFps;
    updateVideoPreviewButton();
    setPreviewStatus(
      "Looping " + frames.length + " frames" + (outputCount > 1 ? " (selected SVG output)" : "")
    );

    var lastIndex = -1;

    function tick(now) {
      if (!videoPreviewState.active || token !== videoPreviewState.token) return;

      var elapsed = now - videoPreviewState.startedAt;
      var index = frames.length <= 1
        ? 0
        : Math.floor(elapsed / videoPreviewState.frameDurationMs) % frames.length;

      if (index !== lastIndex) {
        setPreviewSVG(frames[index]);
        lastIndex = index;
      }

      videoPreviewState.rafId = requestAnimationFrame(tick);
    }

    setPreviewSVG(frames[0]);
    videoPreviewState.rafId = requestAnimationFrame(tick);
  }

  function beginVideoPreviewRender() {
    var config = getVideoPreviewConfig();
    var token = videoPreviewState.token + 1;
    var frames = [];
    var frameIndex = 0;
    var outputCount = 0;

    stopVideoPreviewLoop();
    videoPreviewState.token = token;
    videoPreviewState.rendering = true;
    videoPreviewState.active = false;
    videoPreviewState.frames = [];
    window.__shadeSuppressPreviewUpdates = true;
    updateVideoPreviewButton();
    setPreviewStatus("Rendering video preview 0/" + config.sampleCount);

    function fail(err) {
      console.error("Video preview failed:", err);
      window.__shadeSuppressPreviewUpdates = false;
      videoPreviewState.rendering = false;
      updateVideoPreviewButton();
      setPreviewStatus("Video preview failed");
      runLiveGraphPasses(1);
    }

    var previousRenderContext = window.__shadeRenderContext || null;
    var previousExportContext = window.__shadeExportContext || null;
    var variationCount = getVariationExportCount();

    function finish() {
      window.__shadeRenderContext = previousRenderContext;
      window.__shadeExportContext = previousExportContext;
      runGraphPasses(1);
    }

    function renderNextFrame() {
      if (token !== videoPreviewState.token) {
        finish();
        return;
      }

      if (frameIndex >= config.sampleCount) {
        finish();
        window.__shadeSuppressPreviewUpdates = false;
        startVideoPreviewLoop(frames, config, outputCount, token);
        return;
      }

      setPreviewStatus("Rendering video preview " + (frameIndex + 1) + "/" + config.sampleCount);

      var actualFrame = Math.min(frameIndex * config.skip, config.totalFrames - 1);
      var progress = config.totalFrames > 1 ? actualFrame / (config.totalFrames - 1) : 0;

      window.__shadeRenderContext = {
        active: true,
        fps: config.fps,
        durationSeconds: config.duration,
        frameCount: config.totalFrames,
        frame: actualFrame,
        timeSeconds: progress * config.duration,
        progress: progress
      };

      try {
        var exports = [];
        for (var i = 0; i < variationCount; i += 1) {
          window.__shadeExportContext = {
            active: variationCount > 1,
            variationIndex: i,
            variationCount: variationCount
          };
          runGraphPasses(1);
          var batch = collectSVGExports(i, variationCount);
          for (var j = 0; j < batch.length; j += 1) {
            exports.push(batch[j]);
          }
        }
        if (!exports.length) throw new Error("No SVG output nodes produced preview frames");
        outputCount = exports.length;
        var selected = getSelectedPreviewExport(exports);
        frames.push((selected || exports[0]).svg);
      } catch (err) {
        finish();
        fail(err);
        return;
      }

      frameIndex += 1;
      requestAnimationFrame(renderNextFrame);
    }

    requestAnimationFrame(renderNextFrame);
  }

  window.__shadeSetPreviewSVG = setPreviewSVG;

  if (previewOutputSelect) {
    previewOutputSelect.addEventListener("change", function () {
      selectedPreviewOutputId = previewOutputSelect.value || "";

      if (videoPreviewState.active || videoPreviewState.rendering) {
        beginVideoPreviewRender();
        return;
      }

      var selected = getSelectedPreviewExport();
      setPreviewSVG(selected ? selected.svg : "");
    });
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
    var pngExports = collectPngExports();
    if (svgExports.length === 0 && pngExports.length === 0) return;

    var files = svgExports.map(function (item) {
      return { name: item.name, data: item.svg };
    });

    pngExports.forEach(function (item) {
      files.push({ name: item.name, data: item.data, base64: true });
    });

    var archive = buildZipArchive(files);
    downloadBlob(archive, "svgs.zip");
  });

  // --- Preview Video ---
  previewVideoBtn.addEventListener("click", function () {
    if (videoPreviewState.active || videoPreviewState.rendering) {
      stopVideoPreview({ restoreLive: true, status: "Live preview" });
      return;
    }
    beginVideoPreviewRender();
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
