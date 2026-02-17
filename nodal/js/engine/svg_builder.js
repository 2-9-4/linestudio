// SVG string helpers

function svgLine(x1, y1, x2, y2, stroke, strokeWidth) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"/>`;
}

function svgWrap(width, height, bgColor, innerElements) {
  var bg = bgColor ? `\n  <rect width="${width}" height="${height}" fill="${bgColor}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bg}
  ${innerElements}
</svg>`;
}
