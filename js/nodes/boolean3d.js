// Boolean 3D node — performs CSG boolean operations (union, subtract, intersect)
// on two mesh3d inputs. Uses THREE-CSGMesh (manthrax) via the global CSG object.

function registerBoolean3dNode() {
  var layout = layoutNodeWithBottomInputs(1, 2);  // 1 widget input (dummy for combo), 2 non-widget inputs

  function Boolean3dNode() {
    addWidgetInputs(this, [
      { name: "operation", type: 0, widgetType: "combo", default: "subtract", options: { values: ["union", "subtract", "intersect"] } },
    ]);
    this.addInput("mesh3d_A", 0);
    this.addInput("mesh3d_B", 0);
    this.addOutput("mesh3d", 0);
    this.size = [210, layout.minHeight];
  }
  Boolean3dNode.title = "Boolean 3D";
  Boolean3dNode.min_height = layout.minHeight;
  Boolean3dNode.prototype.getConnectionPos = layout.getConnectionPos;

  Boolean3dNode.prototype.onExecute = function () {
    var op = getWidgetInputValue(this, 0);
    var meshA = this.getInputData(1);
    var meshB = this.getInputData(2);

    if (!meshA || !meshA.length || !meshB || !meshB.length) {
      this.setOutputData(0, meshA || []);
      return;
    }

    // Compute centering bounds from both inputs (same as viewer)
    var bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity;
    var allItems = meshA.concat(meshB);
    for (var i = 0; i < allItems.length; i++) {
      var item = allItems[i];
      if (item.rawGeometry || !item.pts) continue;
      for (var j = 0; j < item.pts.length; j++) {
        if (item.pts[j][0] < bMinX) bMinX = item.pts[j][0];
        if (item.pts[j][1] < bMinY) bMinY = item.pts[j][1];
        if (item.pts[j][0] > bMaxX) bMaxX = item.pts[j][0];
        if (item.pts[j][1] > bMaxY) bMaxY = item.pts[j][1];
      }
    }
    var cx = (bMinX + bMaxX) / 2;
    var cy = (bMinY + bMaxY) / 2;
    if (!isFinite(cx)) cx = 0;
    if (!isFinite(cy)) cy = 0;

    // Build Three.js meshes and merge each set into one CSG
    var csgA = buildCSGFromMesh3d(meshA, cx, cy);
    var csgB = buildCSGFromMesh3d(meshB, cx, cy);

    if (!csgA || !csgB) {
      this.setOutputData(0, meshA);
      return;
    }

    // Perform boolean operation
    var result;
    if (op === "union") {
      result = csgA.union(csgB);
    } else if (op === "subtract") {
      result = csgA.subtract(csgB);
    } else {
      result = csgA.intersect(csgB);
    }

    // Convert result back to geometry
    var resultGeom = CSG.toGeometry(result);
    resultGeom.computeBoundingSphere();
    resultGeom.computeBoundingBox();

    // Output as raw geometry mesh3d item
    var stroke = meshA[0].stroke || "#000000";
    this.setOutputData(0, [{
      rawGeometry: resultGeom,
      stroke: stroke
    }]);
  };

  // Convert mesh3d array to a single CSG object
  function buildCSGFromMesh3d(items, cx, cy) {
    var combined = null;
    var material = new THREE.MeshPhongMaterial();

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var geom;

      if (item.rawGeometry) {
        geom = item.rawGeometry;
      } else if (item.pts && item.pts.length >= 3) {
        geom = Viewer3D.buildExtrudeGeometry(item.pts, item.height, item.holes, cx, cy);
      } else {
        continue;
      }

      var mesh = new THREE.Mesh(geom, material);
      var zOff = item.zOffset || 0;
      if (zOff !== 0) mesh.position.z = zOff;
      mesh.updateMatrix();

      var csg = CSG.fromMesh(mesh);
      if (!combined) {
        combined = csg;
      } else {
        combined = combined.union(csg);
      }
    }

    return combined;
  }

  LiteGraph.registerNodeType("3d/Boolean3D", Boolean3dNode);
}
