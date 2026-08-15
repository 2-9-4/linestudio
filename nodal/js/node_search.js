// Node search panel — Shift+A to search & add nodes

function setupNodeSearch(canvas, graph) {
  var panel = document.createElement("div");
  panel.id = "node-search";
  panel.innerHTML =
    '<input type="text" id="node-search-input" placeholder="Search nodes...">' +
    '<div id="node-search-results"></div>';
  document.body.appendChild(panel);

  var input = document.getElementById("node-search-input");
  var results = document.getElementById("node-search-results");
  var spawnPos = [0, 0]; // graph-space position to create node at

  function getNodeTypes() {
    var types = [];
    for (var key in LiteGraph.registered_node_types) {
      var parts = key.split("/");
      var category = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
      var name = parts[parts.length - 1];
      types.push({ type: key, category: category, name: name });
    }
    types.sort(function (a, b) {
      if (a.category !== b.category) return a.category.localeCompare(b.category);
      return a.name.localeCompare(b.name);
    });
    return types;
  }

  function renderResults(filter) {
    var types = getNodeTypes();
    var html = "";
    var currentCat = null;

    for (var i = 0; i < types.length; i++) {
      var t = types[i];
      if (filter && t.name.toLowerCase().indexOf(filter) === -1 &&
          t.category.toLowerCase().indexOf(filter) === -1 &&
          t.type.toLowerCase().indexOf(filter) === -1) {
        continue;
      }
      if (t.category !== currentCat) {
        currentCat = t.category;
        if (currentCat) {
          html += '<div class="ns-category">' + currentCat + '</div>';
        }
      }
      html += '<div class="ns-item" data-type="' + t.type + '">' +
        t.name +
        (filter && t.category ? '<span class="ns-cat-label">' + t.category + '</span>' : '') +
        '</div>';
    }
    if (!html) {
      html = '<div class="ns-empty">No matches</div>';
    }
    results.innerHTML = html;

    // Select first item
    var first = results.querySelector(".ns-item");
    if (first) first.classList.add("ns-selected");
  }

  function show(screenX, screenY, graphX, graphY) {
    spawnPos = [graphX, graphY];

    // Position panel near click, clamped to viewport
    var pw = 240, ph = 320;
    var x = Math.min(screenX, window.innerWidth - pw - 8);
    var y = Math.min(screenY, window.innerHeight - ph - 8);
    panel.style.left = x + "px";
    panel.style.top = y + "px";
    panel.style.display = "flex";

    input.value = "";
    renderResults("");
    // Defer focus so it doesn't conflict with the contextmenu event
    requestAnimationFrame(function () { input.focus(); });
  }

  function hide() {
    panel.style.display = "none";
  }

  function addNode(type) {
    var node = LiteGraph.createNode(type);
    if (!node) return;
    node.pos = [spawnPos[0], spawnPos[1]];
    graph.add(node);
    canvas.setDirty(true, true);
    hide();
  }

  function getSelectedItem() {
    return results.querySelector(".ns-item.ns-selected");
  }

  function moveSelection(dir) {
    var items = results.querySelectorAll(".ns-item");
    if (!items.length) return;
    var sel = getSelectedItem();
    var idx = -1;
    for (var i = 0; i < items.length; i++) {
      if (items[i] === sel) { idx = i; break; }
    }
    if (sel) sel.classList.remove("ns-selected");
    idx += dir;
    if (idx < 0) idx = items.length - 1;
    if (idx >= items.length) idx = 0;
    items[idx].classList.add("ns-selected");
    items[idx].scrollIntoView({ block: "nearest" });
  }

  // --- Events ---

  input.addEventListener("input", function () {
    renderResults(input.value.toLowerCase());
  });

  input.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); moveSelection(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveSelection(-1); }
    else if (e.key === "Enter") {
      e.preventDefault();
      var sel = getSelectedItem();
      if (sel) addNode(sel.dataset.type);
    }
    else if (e.key === "Escape") { hide(); }
  });

  results.addEventListener("click", function (e) {
    var item = e.target.closest(".ns-item");
    if (item) addNode(item.dataset.type);
  });

  // Close on click outside
  document.addEventListener("mousedown", function (e) {
    if (panel.style.display !== "none" && !panel.contains(e.target)) {
      hide();
    }
  });

  // --- Track mouse position for Shift+A ---

  var mouseX = 0, mouseY = 0;
  document.addEventListener("mousemove", function (e) {
    mouseX = e.clientX;
    mouseY = e.clientY;
  });

  // --- Shift+A to open search panel, Escape to close ---

  document.addEventListener("keydown", function (e) {
    if (e.key === "A" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Don't trigger if typing in an input
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      e.preventDefault();

      var rect = canvas.canvas.getBoundingClientRect();
      var canvasX = mouseX - rect.left;
      var canvasY = mouseY - rect.top;
      var graphPos = canvas.ds.convertCanvasToOffset([canvasX, canvasY]);
      show(mouseX, mouseY, graphPos[0], graphPos[1]);
    }
    if (e.key === "Escape" && panel.style.display !== "none") {
      hide();
    }
  });

  return { show: show, hide: hide };
}
