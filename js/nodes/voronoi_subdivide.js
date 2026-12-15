// Voronoi Subdivide — fractures each input cell into sub-voronoi cells
// density = sites per 1000 area units; larger cells get proportionally more sites
// fitness input: optional { test(polygon) → bool } from fitness/* nodes

function registerVoronoiSubdivideNode() {
  var layout = layoutNodeWithBottomInputs(4, 3);

  function VoronoiSubdivideNode() {
    addWidgetInputs(this, [
      { name: "density",      type: 0, widgetType: "number", default: 2,   options: { min: 0.1, max: 200, step: 0.1 } },
      { name: "seed",         type: 0, widgetType: "number", default: 42,  options: { min: 0,   max: 99999, step: 1   } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5, options: { min: 0.1, max: 10,   step: 0.1 } },
    ]);
    this.addInput("cells", 0);
    this.addInput("gradient", 0);
    this.addInput("fitness", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }

  VoronoiSubdivideNode.title = "Voronoi Subdivide";
  VoronoiSubdivideNode.min_height = layout.minHeight;
  VoronoiSubdivideNode.prototype.getConnectionPos = layout.getConnectionPos;

  VoronoiSubdivideNode.prototype.onExecute = function () {
    var density  = getWidgetInputValue(this, 0);
    var seed     = getWidgetInputValue(this, 1);
    var stroke   = getWidgetInputValue(this, 2);
    var sw       = getWidgetInputValue(this, 3);
    var cells    = this.getInputData(4);
    var gradient = this.getInputData(5);
    var fitness  = this.getInputData(6);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    if (!gradient) {
      gradient = { tone: function () { return 1.0; } };
    }

    var result = [];

    for (var ci = 0; ci < cells.length; ci++) {
      var cell = cells[ci];
      var poly = Voronoi.parsePathPoints(cell.d);
      if (poly.length < 3) continue;

      // Compute centroid for gradient sampling
      var cx = 0, cy = 0;
      for (var pi = 0; pi < poly.length; pi++) {
        cx += poly[pi][0];
        cy += poly[pi][1];
      }
      cx /= poly.length;
      cy /= poly.length;

      // density = sites per 1000 area units; gradient tone scales it (1.0 = full density).
      // Cap at 500 — computeCells is O(n³) so beyond that it gets very slow.
      var area = Math.abs(Voronoi.polygonArea(poly));
      var tone = Voronoi.clamp(gradient.tone(cx, cy), 0, 1);
      var localCount = Voronoi.clamp(Math.round(tone * density * area / 1000), 2, 500);

      var cellSeed = (seed + ci * 1013) | 0;
      var sites = sampleSitesInPolygon(poly, localCount, cellSeed);

      if (sites.length < 2) {
        result.push({ d: cell.d, stroke: stroke, strokeWidth: String(sw) });
        continue;
      }

      var subCells = filterAndComputeCells(sites, poly, fitness);
      for (var sci = 0; sci < subCells.length; sci++) {
        var d = Voronoi.polygonPath(subCells[sci].polygon);
        if (d) result.push({ d: d, stroke: stroke, strokeWidth: String(sw) });
      }
    }

    this.setOutputData(0, result);
  };

  // Iteratively remove sites whose cells fail the fitness test.
  // Per pass: build a greedy independent set of failing cells — no two adjacent
  // cells are removed at once, since removing a neighbor might fix a cell.
  function filterAndComputeCells(sites, poly, fitness) {
    if (!fitness) return Voronoi.computeCells(sites, poly);

    var maxIters = sites.length;
    for (var iter = 0; iter < maxIters; iter++) {
      var computed = Voronoi.computeCells(sites, poly);

      // Find failing cell indices
      var failing = [];
      for (var ci = 0; ci < computed.length; ci++) {
        if (!fitness.test(computed[ci].polygon)) {
          failing.push(ci);
        }
      }
      if (failing.length === 0) return computed;

      // Greedy independent set: skip a failing cell if an already-selected
      // neighbor is also being deleted this pass
      var toDelete = [];
      for (var fi = 0; fi < failing.length; fi++) {
        var ci = failing[fi];
        var blocked = false;
        for (var di = 0; di < toDelete.length; di++) {
          if (areCellsAdjacent(computed[ci].polygon, computed[toDelete[di]].polygon)) {
            blocked = true;
            break;
          }
        }
        if (!blocked) toDelete.push(ci);
      }

      // Remove the selected sites (match by object reference)
      var deleteSet = [];
      for (var di = 0; di < toDelete.length; di++) {
        deleteSet.push(computed[toDelete[di]].site);
      }
      var newSites = [];
      for (var si = 0; si < sites.length; si++) {
        var keep = true;
        for (var di = 0; di < deleteSet.length; di++) {
          if (sites[si] === deleteSet[di]) { keep = false; break; }
        }
        if (keep) newSites.push(sites[si]);
      }
      // If deletion would empty the site list entirely, give up and keep current cells
      if (newSites.length === 0) return computed;

      sites = newSites;
      if (sites.length < 2) return Voronoi.computeCells(sites, poly);
    }

    return Voronoi.computeCells(sites, poly);
  }

  // Two cells are adjacent if they share a directed edge (pair of consecutive
  // vertices that are nearly equal in both polygons, either direction).
  function areCellsAdjacent(polyA, polyB) {
    var TOL = 0.1;
    for (var i = 0; i < polyA.length; i++) {
      var a1 = polyA[i], a2 = polyA[(i + 1) % polyA.length];
      for (var j = 0; j < polyB.length; j++) {
        var b1 = polyB[j], b2 = polyB[(j + 1) % polyB.length];
        if (Math.abs(a1[0] - b1[0]) < TOL && Math.abs(a1[1] - b1[1]) < TOL &&
            Math.abs(a2[0] - b2[0]) < TOL && Math.abs(a2[1] - b2[1]) < TOL) return true;
        if (Math.abs(a1[0] - b2[0]) < TOL && Math.abs(a1[1] - b2[1]) < TOL &&
            Math.abs(a2[0] - b1[0]) < TOL && Math.abs(a2[1] - b1[1]) < TOL) return true;
      }
    }
    return false;
  }

  // Ray-casting point-in-polygon test
  function pointInPolygon(x, y, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1];
      var xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  // Rejection-sample random sites inside an arbitrary polygon.
  // maxAttempts scales with the bbox/polygon area ratio so elongated or
  // oddly-shaped cells don't silently under-fill.
  function sampleSitesInPolygon(poly, count, seed) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < poly.length; i++) {
      if (poly[i][0] < minX) minX = poly[i][0];
      if (poly[i][1] < minY) minY = poly[i][1];
      if (poly[i][0] > maxX) maxX = poly[i][0];
      if (poly[i][1] > maxY) maxY = poly[i][1];
    }

    var bboxArea = (maxX - minX) * (maxY - minY);
    var polyArea = Math.abs(Voronoi.polygonArea(poly));
    // fillRatio: fraction of bbox actually inside the polygon.
    // At minimum 0.01 to avoid division issues; cap attempts at count*2000.
    var fillRatio = bboxArea > 0 ? Math.max(polyArea / bboxArea, 0.01) : 1;
    var maxAttempts = Math.min(Math.ceil(count / fillRatio) * 4, count * 2000);

    var rng = Voronoi.mulberry32(seed);
    var sites = [];

    for (var attempt = 0; attempt < maxAttempts && sites.length < count; attempt++) {
      var x = minX + rng() * (maxX - minX);
      var y = minY + rng() * (maxY - minY);
      if (pointInPolygon(x, y, poly)) {
        sites.push({ x: x, y: y, minDist: 0 });
      }
    }
    return sites;
  }

  LiteGraph.registerNodeType("deform/VoronoiSubdivide", VoronoiSubdivideNode);
}
