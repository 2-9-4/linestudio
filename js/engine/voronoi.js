// Voronoi engine — Perlin noise, polygon ops, site sampling, edge jitter

var Voronoi = (function () {
  "use strict";

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }

  // --- Perlin 2D ---
  function Perlin2D(seed) {
    var rng = mulberry32(seed);
    var p = [];
    for (var i = 0; i < 256; i++) p[i] = i;
    for (var i = 255; i > 0; i--) {
      var j = (rng() * (i + 1)) | 0;
      var tmp = p[i]; p[i] = p[j]; p[j] = tmp;
    }
    this.perm = p.concat(p);
  }

  function mulberry32(seed) {
    var s = seed | 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  Perlin2D.prototype._grad = function (h, x, y) {
    h &= 7;
    var u = h < 4 ? x : y;
    var v = h < 4 ? y : x;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  };

  Perlin2D.prototype.noise = function (x, y) {
    var xi = Math.floor(x) & 255;
    var yi = Math.floor(y) & 255;
    var xf = x - Math.floor(x);
    var yf = y - Math.floor(y);
    var u = fade(xf);
    var v = fade(yf);
    var p = this.perm;
    var aa = p[p[xi] + yi];
    var ab = p[p[xi] + yi + 1];
    var ba = p[p[xi + 1] + yi];
    var bb = p[p[xi + 1] + yi + 1];
    var x1 = lerp(this._grad(aa, xf, yf), this._grad(ba, xf - 1, yf), u);
    var x2 = lerp(this._grad(ab, xf, yf - 1), this._grad(bb, xf - 1, yf - 1), u);
    return lerp(x1, x2, v);
  };

  // --- Perlin 3D ---
  function Perlin3D(seed) {
    var rng = mulberry32(seed);
    var p = [];
    for (var i = 0; i < 256; i++) p[i] = i;
    for (var i = 255; i > 0; i--) {
      var j = (rng() * (i + 1)) | 0;
      var tmp = p[i]; p[i] = p[j]; p[j] = tmp;
    }
    this.perm = p.concat(p);
  }

  Perlin3D.prototype._grad3 = function (h, x, y, z) {
    h &= 15;
    var u = h < 8 ? x : y;
    var v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  };

  Perlin3D.prototype.noise = function (x, y, z) {
    var xi = Math.floor(x) & 255;
    var yi = Math.floor(y) & 255;
    var zi = Math.floor(z) & 255;
    var xf = x - Math.floor(x);
    var yf = y - Math.floor(y);
    var zf = z - Math.floor(z);
    var u = fade(xf);
    var v = fade(yf);
    var w = fade(zf);
    var p = this.perm;
    var A  = p[xi] + yi,     AA = p[A] + zi,     AB = p[A + 1] + zi;
    var B  = p[xi + 1] + yi, BA = p[B] + zi,     BB = p[B + 1] + zi;
    return lerp(
      lerp(
        lerp(this._grad3(p[AA], xf, yf, zf),       this._grad3(p[BA], xf - 1, yf, zf), u),
        lerp(this._grad3(p[AB], xf, yf - 1, zf),   this._grad3(p[BB], xf - 1, yf - 1, zf), u),
        v),
      lerp(
        lerp(this._grad3(p[AA + 1], xf, yf, zf - 1),     this._grad3(p[BA + 1], xf - 1, yf, zf - 1), u),
        lerp(this._grad3(p[AB + 1], xf, yf - 1, zf - 1), this._grad3(p[BB + 1], xf - 1, yf - 1, zf - 1), u),
        v),
      w);
  };

  function fbmNoise3D(perlin3d, x, y, z, octaves, persistence, lacunarity) {
    var amp = 1, freq = 1, val = 0, ampSum = 0;
    octaves = Math.max(1, octaves);
    for (var i = 0; i < octaves; i++) {
      val += perlin3d.noise(x * freq, y * freq, z * freq) * amp;
      ampSum += amp;
      amp *= persistence;
      freq *= lacunarity;
    }
    return ampSum > 1e-6 ? val / ampSum : 0;
  }

  function fbmNoise(perlin, x, y, octaves, persistence, lacunarity) {
    var amp = 1, freq = 1, val = 0, ampSum = 0;
    octaves = Math.max(1, octaves);
    for (var i = 0; i < octaves; i++) {
      val += perlin.noise(x * freq, y * freq) * amp;
      ampSum += amp;
      amp *= persistence;
      freq *= lacunarity;
    }
    return ampSum > 1e-6 ? val / ampSum : 0;
  }

  // --- Spatial Hash ---
  function SpatialHash(cellSize) {
    this.cellSize = cellSize;
    this.cells = {};
  }

  SpatialHash.prototype._key = function (x, y) {
    return (Math.floor(x / this.cellSize)) + "," + (Math.floor(y / this.cellSize));
  };

  SpatialHash.prototype.insert = function (idx, x, y) {
    var k = this._key(x, y);
    if (!this.cells[k]) this.cells[k] = [];
    this.cells[k].push(idx);
  };

  SpatialHash.prototype.candidates = function (x, y, reach) {
    if (reach <= 0) return [];
    var r = Math.ceil(reach / this.cellSize);
    var cx = Math.floor(x / this.cellSize);
    var cy = Math.floor(y / this.cellSize);
    var result = [];
    for (var j = cy - r; j <= cy + r; j++) {
      for (var i = cx - r; i <= cx + r; i++) {
        var c = this.cells[i + "," + j];
        if (c) result.push.apply(result, c);
      }
    }
    return result;
  };

  // --- Polygon operations ---
  function clipPolygonHalfplane(poly, nx, ny, c) {
    if (!poly || poly.length === 0) return [];
    var out = [];
    var prev = poly[poly.length - 1];
    var prevVal = prev[0] * nx + prev[1] * ny - c;
    var prevInside = prevVal <= 1e-9;
    for (var i = 0; i < poly.length; i++) {
      var curr = poly[i];
      var currVal = curr[0] * nx + curr[1] * ny - c;
      var currInside = currVal <= 1e-9;
      if (currInside !== prevInside) {
        var dx = curr[0] - prev[0];
        var dy = curr[1] - prev[1];
        var denom = dx * nx + dy * ny;
        if (Math.abs(denom) > 1e-12) {
          var t = (c - (prev[0] * nx + prev[1] * ny)) / denom;
          out.push([prev[0] + dx * t, prev[1] + dy * t]);
        }
      }
      if (currInside) out.push(curr);
      prev = curr;
      prevInside = currInside;
    }
    return out;
  }

  function polygonArea(poly) {
    if (poly.length < 3) return 0;
    var a = 0;
    for (var i = 0; i < poly.length; i++) {
      var j = (i + 1) % poly.length;
      a += poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
    }
    return a * 0.5;
  }


  // --- Gradient tone helpers ---
  function spacingForTone(tone, minS, maxS, gamma, mode) {
    tone = clamp(tone, 0, 1);
    var w = mode === "dark" ? tone : (1 - tone);
    return minS + (maxS - minS) * Math.pow(w, gamma);
  }

  // --- Site sampling ---
  function sampleSites(boundary, gradient, minDist, maxDist, gamma, mode, target, tries, seed) {
    if (target <= 0 || tries <= 0) return [];
    minDist = Math.max(0.5, minDist);
    maxDist = Math.max(minDist, maxDist);
    var rng = mulberry32(seed);
    var spatial = new SpatialHash(minDist);
    var sites = [];

    for (var attempt = 0; attempt < tries && sites.length < target; attempt++) {
      var x, y;
      if (boundary.kind === "circle") {
        var r = Math.sqrt(rng()) * boundary.radius;
        var theta = rng() * Math.PI * 2;
        x = boundary.cx + Math.cos(theta) * r;
        y = boundary.cy + Math.sin(theta) * r;
      } else {
        x = boundary.left + rng() * (boundary.right - boundary.left);
        y = boundary.top + rng() * (boundary.bottom - boundary.top);
      }
      if (!boundaryContains(boundary, x, y)) continue;

      var tone = gradient.tone(x, y);
      var localMin = spacingForTone(tone, minDist, maxDist, gamma, mode);
      var ok = true;
      var cands = spatial.candidates(x, y, maxDist);
      for (var ci = 0; ci < cands.length; ci++) {
        var other = sites[cands[ci]];
        var req = 0.5 * (localMin + other.minDist);
        var ddx = x - other.x, ddy = y - other.y;
        if (ddx * ddx + ddy * ddy < req * req) { ok = false; break; }
      }
      if (!ok) continue;
      var site = { x: x, y: y, minDist: localMin };
      sites.push(site);
      spatial.insert(sites.length - 1, x, y);
    }
    return sites;
  }

  function boundaryContains(b, x, y) {
    if (b.kind === "circle") {
      return Math.hypot(x - b.cx, y - b.cy) <= b.radius;
    }
    return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
  }

  function makeBoundaryRect(width, height, margin) {
    return {
      kind: "rect",
      left: margin, right: width - margin,
      top: margin, bottom: height - margin,
      cx: width * 0.5, cy: height * 0.5,
      radius: null
    };
  }

  function boundaryPolygon(b, segments) {
    if (b.kind === "circle") {
      var pts = [];
      for (var i = 0; i < segments; i++) {
        var theta = (Math.PI * 2 * i) / segments;
        pts.push([b.cx + Math.cos(theta) * b.radius, b.cy + Math.sin(theta) * b.radius]);
      }
      return pts;
    }
    return [[b.left, b.top], [b.right, b.top], [b.right, b.bottom], [b.left, b.bottom]];
  }

  // --- Voronoi cell computation ---
  function computeCells(sites, basePoly) {
    var cells = [];
    for (var si = 0; si < sites.length; si++) {
      var site = sites[si];
      var cell = basePoly.slice();
      var valid = true;
      for (var oi = 0; oi < sites.length; oi++) {
        if (oi === si) continue;
        var other = sites[oi];
        var nx = other.x - site.x;
        var ny = other.y - site.y;
        var c = (site.x + other.x) * 0.5 * nx + (site.y + other.y) * 0.5 * ny;
        cell = clipPolygonHalfplane(cell, nx, ny, c);
        if (cell.length < 3) { valid = false; break; }
      }
      if (!valid || Math.abs(polygonArea(cell)) < 1e-3) continue;
      cells.push({ site: site, polygon: cell });
    }
    return cells;
  }

  // --- Edge jitter for crackle ---
  function jitterAmplitude(x, y, gradient, minAmp, maxAmp, gamma, mode) {
    var tone = gradient.tone(x, y);
    var w = mode === "dark" ? tone : (1 - tone);
    return minAmp + (maxAmp - minAmp) * Math.pow(w, gamma);
  }

  function jitterEdge(a, b, gradient, perlin, noiseScale, octaves, persistence, lacunarity,
                      minAmp, maxAmp, gamma, mode, segment) {
    var ax = a[0], ay = a[1], bx = b[0], by = b[1];
    var dx = bx - ax, dy = by - ay;
    var length = Math.hypot(dx, dy);
    if (length <= 1e-6) return [a];
    var ux = dx / length, uy = dy / length;
    var nx = -uy, ny = ux;
    var step = Math.max(1, segment);
    var steps = Math.max(2, Math.floor(length / step) + 1);
    var pts = [];
    for (var i = 0; i < steps; i++) {
      var t = i / (steps - 1);
      var px = ax + dx * t;
      var py = ay + dy * t;
      var amp = jitterAmplitude(px, py, gradient, minAmp, maxAmp, gamma, mode);
      var sc = Math.max(1e-6, noiseScale);
      var nval = fbmNoise(perlin, px / sc, py / sc, octaves, persistence, lacunarity);
      var offset = nval * amp;
      pts.push([px + nx * offset, py + ny * offset]);
    }
    return pts;
  }

  // --- Palette ---
  var BASE_PALETTE = [
    "#4e79a7","#f28e2b","#e15759","#76b7b2","#59a14f",
    "#edc948","#b07aa1","#ff9da7","#9c755f","#bab0ac",
    "#1f77b4","#2ca02c"
  ];

  function paletteColors(count) {
    if (count <= 1) return ["#000000"];
    if (count <= BASE_PALETTE.length) return BASE_PALETTE.slice(0, count);
    var colors = BASE_PALETTE.slice();
    for (var i = BASE_PALETTE.length; i < count; i++) {
      var hue = (i * 0.61803398875) % 1.0;
      colors.push(hsvToHex(hue, 0.7, 0.9));
    }
    return colors;
  }

  function hsvToHex(h, s, v) {
    h = (h % 1.0) * 6.0;
    var c = v * s;
    var x = c * (1.0 - Math.abs((h % 2.0) - 1.0));
    var r1, g1, b1;
    if (h < 1) { r1 = c; g1 = x; b1 = 0; }
    else if (h < 2) { r1 = x; g1 = c; b1 = 0; }
    else if (h < 3) { r1 = 0; g1 = c; b1 = x; }
    else if (h < 4) { r1 = 0; g1 = x; b1 = c; }
    else if (h < 5) { r1 = x; g1 = 0; b1 = c; }
    else { r1 = c; g1 = 0; b1 = x; }
    var m = v - c;
    var r = Math.round((r1 + m) * 255), g = Math.round((g1 + m) * 255), b = Math.round((b1 + m) * 255);
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }


  // --- Public API ---
  return {
    clamp: clamp,
    lerp: lerp,
    Perlin2D: Perlin2D,
    Perlin3D: Perlin3D,
    fbmNoise: fbmNoise,
    fbmNoise3D: fbmNoise3D,
    mulberry32: mulberry32,
    sampleSites: sampleSites,
    makeBoundaryRect: makeBoundaryRect,
    boundaryPolygon: boundaryPolygon,
    computeCells: computeCells,
    clipPolygonHalfplane: clipPolygonHalfplane,
    polygonArea: polygonArea,
    polygonPath: CellHelpers.polygonPath,
    spacingForTone: spacingForTone,
    jitterEdge: jitterEdge,
    jitterAmplitude: jitterAmplitude,
    boundaryContains: boundaryContains,
    paletteColors: paletteColors,
    parsePathPoints: CellHelpers.parsePathPoints,
    buildCellSvg: CellHelpers.buildCellSvg
  };
})();
