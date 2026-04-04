// SVG string helpers

function svgWrap(width, height, bgColor, innerElements) {
  var bg = bgColor ? `\n  <rect width="${width}" height="${height}" fill="${bgColor}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">${bg}
  ${innerElements}
</svg>`;
}
