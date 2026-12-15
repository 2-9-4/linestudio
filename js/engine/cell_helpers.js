// Cell object helpers — work with {d, stroke, strokeWidth} cell arrays
// Separate from Voronoi (which handles noise, clipping, geometry algorithms)

var CellHelpers = (function () {
  "use strict";

  // Convert coordinate array to SVG path data: "M x y L x y ... Z"
  function polygonPath(poly) {
    if (poly.length < 2) return "";
    var d = "M " + poly[0][0].toFixed(2) + " " + poly[0][1].toFixed(2);
    for (var i = 1; i < poly.length; i++) {
      d += " L " + poly[i][0].toFixed(2) + " " + poly[i][1].toFixed(2);
    }
    return d + " Z";
  }

  // Extract coordinate pairs from SVG path data: "M x y L x y ... Z" → [[x,y], [x,y], ...]
  function parsePathPoints(d) {
    var nums = d.match(/[-+]?\d*\.?\d+/g);
    if (!nums) return [];
    var pts = [];
    for (var i = 0; i + 1 < nums.length; i += 2) {
      pts.push([parseFloat(nums[i]), parseFloat(nums[i + 1])]);
    }
    return pts;
  }

  // Format cell object array to SVG <g><path.../></g> string
  // Cells may have optional `fill` property (defaults to "none")
  // Cells may have optional `fillOpacity` property (defaults to 1)
  // Cells may have optional `holes` array of path-data strings (rendered as subpaths)
  function buildCellSvg(cells, defaultStroke, defaultStrokeWidth) {
    var svg = '<g stroke-linejoin="round">';
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i];
      var s = c.stroke || defaultStroke || "#000";
      var sw = c.strokeWidth || defaultStrokeWidth || "0.5";
      var f = c.fill != null ? c.fill : "none";
      var fo = c.fillOpacity != null ? c.fillOpacity : 1;
      var d = c.d;
      var fillRule = "";
      if (c.holes && c.holes.length > 0) {
        for (var h = 0; h < c.holes.length; h++) {
          d += " " + c.holes[h];
        }
        fillRule = ' fill-rule="evenodd"';
      }
      svg += '<path d="' + d + '" fill="' + f + '" fill-opacity="' + fo + '" stroke="' + s + '" stroke-width="' + sw + '"' + fillRule + '/>';
    }
    svg += '</g>';
    return svg;
  }

  return {
    polygonPath: polygonPath,
    parsePathPoints: parsePathPoints,
    buildCellSvg: buildCellSvg
  };
})();
