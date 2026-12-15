// viewer3d.js — WebGL 3D viewer for extruded cell geometry (Three.js)
// Provides Viewer3D global with init, update, show, hide, exportSTL.

var Viewer3D = (function () {
  var scene, camera, renderer, controls;
  var container, panel;
  var meshGroup = null;
  var animId = null;
  var initialized = false;

  // ---- Public API ----

  function init() {
    if (initialized) return;
    initialized = true;

    panel = document.getElementById("viewer3d-panel");
    container = document.getElementById("viewer3d-canvas");
    if (!panel || !container) return;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a2e);

    camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 1, 50000);
    camera.position.set(400, -600, 500);
    camera.up.set(0, 0, 1);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.target.set(0, 0, 0);
    controls.update();

    // Lights
    var ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambient);
    var dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(300, -400, 600);
    scene.add(dirLight);
    var dirLight2 = new THREE.DirectionalLight(0xffffff, 0.3);
    dirLight2.position.set(-200, 300, 200);
    scene.add(dirLight2);

    meshGroup = new THREE.Group();
    scene.add(meshGroup);

    // Buttons
    var closeBtn = document.getElementById("viewer3d-close");
    if (closeBtn) closeBtn.addEventListener("click", hide);
    var stlBtn = document.getElementById("viewer3d-export-stl");
    if (stlBtn) stlBtn.addEventListener("click", exportSTL);

    // Handle resize
    window.addEventListener("resize", onResize);
    new ResizeObserver(onResize).observe(container);

    animate();
  }

  function show() {
    init();
    if (panel) panel.style.display = "flex";
    onResize();
  }

  function hide() {
    if (panel) panel.style.display = "none";
  }

  function isVisible() {
    return panel && panel.style.display !== "none";
  }

  // cellsWithHeights: [{ pts: [[x,y],...], height: number, stroke: "#hex" }, ...]
  function update(cellsWithHeights) {
    init();
    show();

    // Clear previous
    while (meshGroup.children.length > 0) {
      var child = meshGroup.children[0];
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach(function (m) { m.dispose(); });
        } else {
          child.material.dispose();
        }
      }
      meshGroup.remove(child);
    }

    if (!cellsWithHeights || cellsWithHeights.length === 0) return;

    // Compute bounds for centering
    var bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
    var maxH = 0;
    for (var i = 0; i < cellsWithHeights.length; i++) {
      var cell = cellsWithHeights[i];
      if (cell.rawGeometry) {
        // Raw geometry — get bounds from its bounding box
        cell.rawGeometry.computeBoundingBox();
        var bb = cell.rawGeometry.boundingBox;
        // Raw geometry is already centered, so estimate span from it
        if (bb.max.x - bb.min.x > maxH) maxH = bb.max.x - bb.min.x;
        continue;
      }
      var pts = cell.pts;
      var h = cell.height;
      if (h > maxH) maxH = h;
      if (!pts) continue;
      for (var j = 0; j < pts.length; j++) {
        if (pts[j][0] < bMinX) bMinX = pts[j][0];
        if (pts[j][1] < bMinY) bMinY = pts[j][1];
        if (pts[j][0] > bMaxX) bMaxX = pts[j][0];
        if (pts[j][1] > bMaxY) bMaxY = pts[j][1];
      }
    }
    var cx = (bMinX + bMaxX) / 2;
    var cy = (bMinY + bMaxY) / 2;
    var span = Math.max(bMaxX - bMinX, bMaxY - bMinY, maxH);

    // Build meshes
    for (var i = 0; i < cellsWithHeights.length; i++) {
      var cell = cellsWithHeights[i];
      var geom;

      if (cell.rawGeometry) {
        // Pre-built geometry from CSG operations
        geom = cell.rawGeometry;
      } else {
        // Extruded polygon
        var pts = cell.pts;
        var h = cell.height;
        if (!pts || pts.length < 3 || h < 0.01) continue;
        geom = buildExtrudeGeometry(pts, h, cell.holes, cx, cy);
      }

      var faceMat = new THREE.MeshPhongMaterial({
        color: 0xcccccc,
        side: THREE.DoubleSide
      });
      var mesh = new THREE.Mesh(geom, faceMat);
      var zOff = cell.zOffset || 0;
      if (zOff !== 0) mesh.position.z = zOff;
      meshGroup.add(mesh);

      var edgeGeom = new THREE.EdgesGeometry(geom, 15);
      var edgeMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(cell.stroke || "#000000")
      });
      var edges = new THREE.LineSegments(edgeGeom, edgeMat);
      if (zOff !== 0) edges.position.z = zOff;
      meshGroup.add(edges);
    }

    // Fit camera
    controls.target.set(0, 0, maxH / 2);
    camera.position.set(span * 0.8, -span * 1.0, span * 0.7);
    camera.lookAt(controls.target);
    controls.update();
  }

  function exportSTL() {
    if (!meshGroup || meshGroup.children.length === 0) return;

    // Collect all triangles from mesh children
    var triangles = [];
    meshGroup.traverse(function (child) {
      if (!(child instanceof THREE.Mesh)) return;
      var geom = child.geometry;
      var pos = geom.getAttribute("position");
      var idx = geom.getIndex();

      if (idx) {
        for (var i = 0; i < idx.count; i += 3) {
          var a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
          triangles.push([
            [pos.getX(a), pos.getY(a), pos.getZ(a)],
            [pos.getX(b), pos.getY(b), pos.getZ(b)],
            [pos.getX(c), pos.getY(c), pos.getZ(c)]
          ]);
        }
      } else {
        for (var i = 0; i < pos.count; i += 3) {
          triangles.push([
            [pos.getX(i), pos.getY(i), pos.getZ(i)],
            [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)],
            [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)]
          ]);
        }
      }
    });

    if (triangles.length === 0) return;

    // Binary STL: 80-byte header + 4-byte count + 50 bytes per triangle
    var bufLen = 80 + 4 + triangles.length * 50;
    var buf = new ArrayBuffer(bufLen);
    var view = new DataView(buf);

    // Header (80 bytes, zeroed)
    var headerStr = "Shade/Nodal STL Export";
    for (var i = 0; i < headerStr.length && i < 80; i++) {
      view.setUint8(i, headerStr.charCodeAt(i));
    }

    // Triangle count
    view.setUint32(80, triangles.length, true);

    var offset = 84;
    for (var i = 0; i < triangles.length; i++) {
      var tri = triangles[i];
      // Compute face normal
      var ax = tri[1][0] - tri[0][0], ay = tri[1][1] - tri[0][1], az = tri[1][2] - tri[0][2];
      var bx = tri[2][0] - tri[0][0], by = tri[2][1] - tri[0][1], bz = tri[2][2] - tri[0][2];
      var nx = ay * bz - az * by;
      var ny = az * bx - ax * bz;
      var nz = ax * by - ay * bx;
      var len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len > 1e-10) { nx /= len; ny /= len; nz /= len; }

      view.setFloat32(offset, nx, true); offset += 4;
      view.setFloat32(offset, ny, true); offset += 4;
      view.setFloat32(offset, nz, true); offset += 4;

      for (var v = 0; v < 3; v++) {
        view.setFloat32(offset, tri[v][0], true); offset += 4;
        view.setFloat32(offset, tri[v][1], true); offset += 4;
        view.setFloat32(offset, tri[v][2], true); offset += 4;
      }

      view.setUint16(offset, 0, true); offset += 2;  // attribute byte count
    }

    // Download
    var blob = new Blob([buf], { type: "application/octet-stream" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "shade-extrude.stl";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ---- Internal ----

  // Build a THREE.ExtrudeGeometry from polygon points, centered around (cx, cy).
  // Used by both the viewer and the Boolean node.
  function buildExtrudeGeometry(pts, h, holes, cx, cy) {
    var shapePts = [];
    for (var j = 0; j < pts.length; j++) {
      shapePts.push([pts[j][0] - cx, -(pts[j][1] - cy)]);
    }
    if (signedArea2D(shapePts) < 0) shapePts.reverse();

    var shape = new THREE.Shape();
    shape.moveTo(shapePts[0][0], shapePts[0][1]);
    for (var j = 1; j < shapePts.length; j++) {
      shape.lineTo(shapePts[j][0], shapePts[j][1]);
    }
    shape.closePath();

    if (holes && holes.length > 0) {
      for (var hi = 0; hi < holes.length; hi++) {
        var holePts = holes[hi];
        if (!holePts || holePts.length < 3) continue;
        var hPts = [];
        for (var hj = 0; hj < holePts.length; hj++) {
          hPts.push([holePts[hj][0] - cx, -(holePts[hj][1] - cy)]);
        }
        if (signedArea2D(hPts) > 0) hPts.reverse();
        var holePath = new THREE.Path();
        holePath.moveTo(hPts[0][0], hPts[0][1]);
        for (var hj = 1; hj < hPts.length; hj++) {
          holePath.lineTo(hPts[hj][0], hPts[hj][1]);
        }
        holePath.closePath();
        shape.holes.push(holePath);
      }
    }

    return new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  }

  // Signed area of 2D polygon (positive = CCW, negative = CW)
  function signedArea2D(pts) {
    var area = 0;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      area += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1]);
    }
    return area / 2;
  }

  function animate() {
    animId = requestAnimationFrame(animate);
    if (!isVisible()) return;
    controls.update();
    renderer.render(scene, camera);
  }

  function onResize() {
    if (!container || !isVisible()) return;
    var w = container.clientWidth;
    var h = container.clientHeight;
    if (w < 1 || h < 1) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  return {
    init: init,
    show: show,
    hide: hide,
    update: update,
    exportSTL: exportSTL,
    buildExtrudeGeometry: buildExtrudeGeometry
  };
})();
