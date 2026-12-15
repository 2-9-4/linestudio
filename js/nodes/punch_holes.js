// Punch Holes node — combines shell cells with hole cells.
// For each shell polygon, finds which holes fall inside it and attaches them
// as a `holes` array on the cell object. Downstream nodes (Extrude 3D View,
// SVG Output) use this to cut real holes.

function registerPunchHolesNode() {
  var layout = layoutNodeWithBottomInputs(0, 2);  // 0 widget inputs, 2 non-widget inputs

  function PunchHolesNode() {
    this.addInput("shells", 0);
    this.addInput("holes", 0);
    this.addOutput("svg_element", 0);
    this.size = [210, layout.minHeight];
  }
  PunchHolesNode.title = "Punch Holes";
  PunchHolesNode.min_height = layout.minHeight;
  PunchHolesNode.prototype.getConnectionPos = layout.getConnectionPos;

  PunchHolesNode.prototype.onExecute = function () {
    var shells = this.getInputData(0);
    var holes  = this.getInputData(1);

    if (!shells || !shells.length) {
      this.setOutputData(0, []);
      return;
    }

    if (!holes || !holes.length) {
      // No holes — pass shells through unchanged
      this.setOutputData(0, shells);
      return;
    }

    // Parse hole polygons and compute centroids for containment testing
    var holeParsed = [];
    for (var i = 0; i < holes.length; i++) {
      var pts = Voronoi.parsePathPoints(holes[i].d);
      if (!pts || pts.length < 3) continue;
      var cx = 0, cy = 0;
      for (var j = 0; j < pts.length; j++) { cx += pts[j][0]; cy += pts[j][1]; }
      cx /= pts.length;
      cy /= pts.length;
      holeParsed.push({ d: holes[i].d, pts: pts, cx: cx, cy: cy, used: false });
    }

    // Parse shell polygons
    var shellParsed = [];
    for (var i = 0; i < shells.length; i++) {
      var pts = Voronoi.parsePathPoints(shells[i].d);
      if (!pts || pts.length < 3) {
        shellParsed.push(null);
        continue;
      }
      shellParsed.push(pts);
    }

    // For each shell, find holes whose centroid falls inside it
    var result = [];
    for (var i = 0; i < shells.length; i++) {
      var cell = {
        d: shells[i].d,
        stroke: shells[i].stroke,
        strokeWidth: shells[i].strokeWidth
      };
      if (shells[i].fill != null) cell.fill = shells[i].fill;
      if (shells[i].fillOpacity != null) cell.fillOpacity = shells[i].fillOpacity;

      var shellPts = shellParsed[i];
      if (!shellPts) {
        result.push(cell);
        continue;
      }

      var cellHoles = [];
      for (var h = 0; h < holeParsed.length; h++) {
        if (holeParsed[h].used) continue;
        if (ptInPoly(holeParsed[h].cx, holeParsed[h].cy, shellPts)) {
          cellHoles.push(holeParsed[h].d);
          holeParsed[h].used = true;
        }
      }

      if (cellHoles.length > 0) {
        cell.holes = cellHoles;
      }

      result.push(cell);
    }

    this.setOutputData(0, result);
  };

  // Ray-casting point-in-polygon
  function ptInPoly(x, y, poly) {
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

  LiteGraph.registerNodeType("util/PunchHoles", PunchHolesNode);
}
