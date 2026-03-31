// Extrude 3D node — takes 2D cells and renders them as oblique-projected extruded
// prisms. Extrusion height per cell is driven by a gradient sampled at the centroid.

function registerExtrude3dNode() {
  var layout = layoutNodeWithBottomInputs(5, 2);  // 5 widget inputs, 2 non-widget inputs

  function Extrude3dNode() {
    addWidgetInputs(this, [
      { name: "max_height",   type: 0, widgetType: "number", default: 60,       options: { min: 1, max: 500, step: 1 } },
      { name: "angle",        type: 0, widgetType: "number", default: 135,      options: { min: 0, max: 360, step: 1 } },
      { name: "foreshorten",  type: 0, widgetType: "number", default: 0.5,      options: { min: 0.1, max: 1, step: 0.05 } },
      { name: "stroke",       type: 0, widgetType: "string", default: "#000000" },
      { name: "stroke_width", type: 0, widgetType: "number", default: 0.5,      options: { min: 0.1, max: 10, step: 0.1 } },
    ]);
    this.addInput("cells", 0);
    this.addInput("gradient", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }
  Extrude3dNode.title = "Oblique Extrude";
  Extrude3dNode.min_height = layout.minHeight;
  Extrude3dNode.prototype.getConnectionPos = layout.getConnectionPos;

  Extrude3dNode.prototype.onExecute = function () {
    var maxHeight    = getWidgetInputValue(this, 0);
    var angleDeg     = getWidgetInputValue(this, 1);
    var foreshorten  = getWidgetInputValue(this, 2);
    var stroke       = getWidgetInputValue(this, 3);
    var strokeWidth  = getWidgetInputValue(this, 4);
    var cells        = this.getInputData(5);
    var gradient     = this.getInputData(6);

    if (!cells || !cells.length) {
      this.setOutputData(0, []);
      return;
    }

    if (!gradient) {
      gradient = { tone: function () { return 0.5; } };
    }

    var angleRad = angleDeg * Math.PI / 180;
    // Extrusion offset direction (foreshortened oblique projection)
    var exDirX = Math.cos(angleRad) * foreshorten;
    var exDirY = -Math.sin(angleRad) * foreshorten;  // Negative because SVG y is down

    var sw = String(strokeWidth);

    // Build per-cell data: parse polygon, compute centroid, height, sort key
    var cellData = [];
    for (var i = 0; i < cells.length; i++) {
      var pts = Voronoi.parsePathPoints(cells[i].d);
      if (!pts || pts.length < 3) continue;

      // Centroid
      var cx = 0, cy = 0;
      for (var j = 0; j < pts.length; j++) { cx += pts[j][0]; cy += pts[j][1]; }
      cx /= pts.length;
      cy /= pts.length;

      var tone = Voronoi.clamp(gradient.tone(cx, cy), 0, 1);
      var h = tone * maxHeight;

      // Offset for this cell's extrusion
      var dx = exDirX * h;
      var dy = exDirY * h;

      // Sort key: project centroid onto extrusion direction.
      // Cells "behind" (farther in extrusion direction) should be drawn first.
      var sortKey = cx * exDirX + cy * exDirY;

      cellData.push({
        pts: pts,
        cx: cx, cy: cy,
        h: h, dx: dx, dy: dy,
        stroke: stroke,
        sortKey: sortKey
      });
    }

    // Sort back-to-front: smallest sortKey drawn first (farthest from viewer)
    cellData.sort(function (a, b) { return a.sortKey - b.sortKey; });

    // Build output cells: for each extruded cell, emit side faces then top face
    var result = [];
    for (var i = 0; i < cellData.length; i++) {
      var cd = cellData[i];
      var pts = cd.pts;
      var dx = cd.dx;
      var dy = cd.dy;
      var n = pts.length;

      if (cd.h < 0.5) {
        // Negligible height — just draw the base polygon
        result.push({ d: Voronoi.polygonPath(pts), stroke: stroke, strokeWidth: sw });
        continue;
      }

      // Compute signed area to determine winding
      var signedArea = 0;
      for (var j = 0; j < n; j++) {
        var k = (j + 1) % n;
        signedArea += pts[j][0] * pts[k][1] - pts[k][0] * pts[j][1];
      }
      // signedArea > 0 means CCW in math coords, but SVG y is flipped so it's CW visually

      // Draw visible side faces
      for (var j = 0; j < n; j++) {
        var k = (j + 1) % n;
        var edgeDx = pts[k][0] - pts[j][0];
        var edgeDy = pts[k][1] - pts[j][1];

        // Outward normal depends on winding:
        // For signedArea > 0 (CCW math): outward normal is (edgeDy, -edgeDx)
        // For signedArea < 0 (CW math):  outward normal is (-edgeDy, edgeDx)
        var nx, ny;
        if (signedArea >= 0) {
          nx = edgeDy;
          ny = -edgeDx;
        } else {
          nx = -edgeDy;
          ny = edgeDx;
        }

        // Side is visible if its outward normal points away from the extrusion
        // direction (i.e., toward the viewer who is opposite the extrusion)
        var dot = nx * dx + ny * dy;
        if (dot >= 0) continue;  // Backface — hidden by the top

        // Quad: bottom-j, bottom-k, top-k, top-j
        var quad = [
          pts[j],
          pts[k],
          [pts[k][0] + dx, pts[k][1] + dy],
          [pts[j][0] + dx, pts[j][1] + dy]
        ];
        result.push({ d: Voronoi.polygonPath(quad), stroke: stroke, strokeWidth: sw });
      }

      // Top face (shifted polygon)
      var topPts = [];
      for (var j = 0; j < n; j++) {
        topPts.push([pts[j][0] + dx, pts[j][1] + dy]);
      }
      result.push({ d: Voronoi.polygonPath(topPts), stroke: stroke, strokeWidth: sw });
    }

    this.setOutputData(0, result);
  };

  LiteGraph.registerNodeType("deform/Extrude3D", Extrude3dNode);
}
