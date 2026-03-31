// Combined CSG library for browser script-tag usage.
// Based on THREE-CSGMesh by manthrax (MIT license, original by Evan Wallace).
// Provides global `CSG` with .fromMesh(), .toMesh(), .union(), .subtract(), .intersect().
// Requires THREE to be loaded first.

(function () {
  "use strict";

  // ---- csg-lib.js (core BSP math, no THREE dependency) ----

  var CSG = function () { this.polygons = []; };

  CSG.prototype.clone = function () {
    var csg = new CSG();
    csg.polygons = this.polygons.map(function (p) { return p.clone(); });
    return csg;
  };
  CSG.prototype.toPolygons = function () { return this.polygons; };

  CSG.prototype.union = function (csg) {
    var a = new Node(this.clone().polygons);
    var b = new Node(csg.clone().polygons);
    a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert();
    a.build(b.allPolygons());
    return CSG.fromPolygons(a.allPolygons());
  };
  CSG.prototype.subtract = function (csg) {
    var a = new Node(this.clone().polygons);
    var b = new Node(csg.clone().polygons);
    a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert();
    a.build(b.allPolygons()); a.invert();
    return CSG.fromPolygons(a.allPolygons());
  };
  CSG.prototype.intersect = function (csg) {
    var a = new Node(this.clone().polygons);
    var b = new Node(csg.clone().polygons);
    a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a);
    a.build(b.allPolygons()); a.invert();
    return CSG.fromPolygons(a.allPolygons());
  };
  CSG.prototype.inverse = function () {
    var csg = this.clone();
    csg.polygons.forEach(function (p) { p.flip(); });
    return csg;
  };
  CSG.fromPolygons = function (polygons) {
    var csg = new CSG();
    csg.polygons = polygons;
    return csg;
  };

  // ---- Vector ----
  function Vector(x, y, z) {
    this.x = x || 0; this.y = y || 0; this.z = z || 0;
  }
  Vector.prototype.copy = function (v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; };
  Vector.prototype.clone = function () { return new Vector(this.x, this.y, this.z); };
  Vector.prototype.negate = function () { this.x *= -1; this.y *= -1; this.z *= -1; return this; };
  Vector.prototype.add = function (a) { this.x += a.x; this.y += a.y; this.z += a.z; return this; };
  Vector.prototype.sub = function (a) { this.x -= a.x; this.y -= a.y; this.z -= a.z; return this; };
  Vector.prototype.times = function (a) { this.x *= a; this.y *= a; this.z *= a; return this; };
  Vector.prototype.dividedBy = function (a) { this.x /= a; this.y /= a; this.z /= a; return this; };
  Vector.prototype.lerp = function (a, t) { return this.add(tv0.copy(a).sub(this).times(t)); };
  Vector.prototype.length = function () { return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z); };
  Vector.prototype.unit = function () { return this.dividedBy(this.length()); };
  Vector.prototype.normalize = function () { return this.unit(); };
  Vector.prototype.cross = function (b) {
    var ax = this.x, ay = this.y, az = this.z;
    this.x = ay * b.z - az * b.y;
    this.y = az * b.x - ax * b.z;
    this.z = ax * b.y - ay * b.x;
    return this;
  };
  Vector.prototype.dot = function (b) { return this.x * b.x + this.y * b.y + this.z * b.z; };

  var tv0 = new Vector();
  var tv1 = new Vector();

  // ---- Vertex ----
  function Vertex(pos, normal, uv, color) {
    this.pos = new Vector().copy(pos);
    this.normal = new Vector().copy(normal);
    if (uv) { this.uv = new Vector().copy(uv); this.uv.z = 0; }
    if (color) { this.color = new Vector().copy(color); }
  }
  Vertex.prototype.clone = function () { return new Vertex(this.pos, this.normal, this.uv, this.color); };
  Vertex.prototype.flip = function () { this.normal.negate(); };
  Vertex.prototype.interpolate = function (other, t) {
    return new Vertex(
      this.pos.clone().lerp(other.pos, t),
      this.normal.clone().lerp(other.normal, t),
      this.uv && other.uv && this.uv.clone().lerp(other.uv, t),
      this.color && other.color && this.color.clone().lerp(other.color, t)
    );
  };

  // ---- Plane ----
  var PLANE_EPSILON = 1e-5;
  function Plane(normal, w) { this.normal = normal; this.w = w; }
  Plane.prototype.clone = function () { return new Plane(this.normal.clone(), this.w); };
  Plane.prototype.flip = function () { this.normal.negate(); this.w = -this.w; };
  Plane.prototype.splitPolygon = function (polygon, coplanarFront, coplanarBack, front, back) {
    var COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;
    var polygonType = 0, types = [];
    for (var i = 0; i < polygon.vertices.length; i++) {
      var t = this.normal.dot(polygon.vertices[i].pos) - this.w;
      var type = (t < -PLANE_EPSILON) ? BACK : (t > PLANE_EPSILON) ? FRONT : COPLANAR;
      polygonType |= type;
      types.push(type);
    }
    switch (polygonType) {
      case COPLANAR:
        (this.normal.dot(polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
        break;
      case FRONT: front.push(polygon); break;
      case BACK: back.push(polygon); break;
      case SPANNING:
        var f = [], b = [];
        for (var i = 0; i < polygon.vertices.length; i++) {
          var j = (i + 1) % polygon.vertices.length;
          var ti = types[i], tj = types[j];
          var vi = polygon.vertices[i], vj = polygon.vertices[j];
          if (ti !== BACK) f.push(vi);
          if (ti !== FRONT) b.push(ti !== BACK ? vi.clone() : vi);
          if ((ti | tj) === SPANNING) {
            var t = (this.w - this.normal.dot(vi.pos)) / this.normal.dot(tv0.copy(vj.pos).sub(vi.pos));
            var v = vi.interpolate(vj, t);
            f.push(v);
            b.push(v.clone());
          }
        }
        if (f.length >= 3) front.push(new Polygon(f, polygon.shared));
        if (b.length >= 3) back.push(new Polygon(b, polygon.shared));
        break;
    }
  };
  Plane.fromPoints = function (a, b, c) {
    var n = tv0.copy(b).sub(a).cross(tv1.copy(c).sub(a)).normalize();
    return new Plane(n.clone(), n.dot(a));
  };

  // ---- Polygon ----
  function Polygon(vertices, shared) {
    this.vertices = vertices;
    this.shared = shared;
    this.plane = Plane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos);
  }
  Polygon.prototype.clone = function () {
    return new Polygon(this.vertices.map(function (v) { return v.clone(); }), this.shared);
  };
  Polygon.prototype.flip = function () {
    this.vertices.reverse().forEach(function (v) { v.flip(); });
    this.plane.flip();
  };

  // ---- Node (BSP tree) ----
  function Node(polygons) {
    this.plane = null; this.front = null; this.back = null; this.polygons = [];
    if (polygons) this.build(polygons);
  }
  Node.prototype.clone = function () {
    var node = new Node();
    node.plane = this.plane && this.plane.clone();
    node.front = this.front && this.front.clone();
    node.back = this.back && this.back.clone();
    node.polygons = this.polygons.map(function (p) { return p.clone(); });
    return node;
  };
  Node.prototype.invert = function () {
    for (var i = 0; i < this.polygons.length; i++) this.polygons[i].flip();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    var temp = this.front; this.front = this.back; this.back = temp;
  };
  Node.prototype.clipPolygons = function (polygons) {
    if (!this.plane) return polygons.slice();
    var front = [], back = [];
    for (var i = 0; i < polygons.length; i++)
      this.plane.splitPolygon(polygons[i], front, back, front, back);
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  };
  Node.prototype.clipTo = function (bsp) {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  };
  Node.prototype.allPolygons = function () {
    var polygons = this.polygons.slice();
    if (this.front) polygons = polygons.concat(this.front.allPolygons());
    if (this.back) polygons = polygons.concat(this.back.allPolygons());
    return polygons;
  };
  Node.prototype.build = function (polygons) {
    if (!polygons.length) return;
    if (!this.plane) this.plane = polygons[0].plane.clone();
    var front = [], back = [];
    for (var i = 0; i < polygons.length; i++)
      this.plane.splitPolygon(polygons[i], this.polygons, this.polygons, front, back);
    if (front.length) { if (!this.front) this.front = new Node(); this.front.build(front); }
    if (back.length) { if (!this.back) this.back = new Node(); this.back.build(back); }
  };

  // ---- Three.js bridge (BufferGeometry) ----

  var ttvv0 = new THREE.Vector3();
  var tmpm3 = new THREE.Matrix3();

  CSG.fromGeometry = function (geom, objectIndex) {
    var polys = [];
    if (geom.isBufferGeometry) {
      var posattr = geom.attributes.position;
      var normalattr = geom.attributes.normal;
      var uvattr = geom.attributes.uv;
      var colorattr = geom.attributes.color;
      var index;
      if (geom.index) {
        index = geom.index.array;
      } else {
        index = new Array((posattr.array.length / posattr.itemSize) | 0);
        for (var i = 0; i < index.length; i++) index[i] = i;
      }
      var triCount = (index.length / 3) | 0;
      polys = new Array(triCount);
      for (var i = 0, pli = 0; i < index.length; i += 3, pli++) {
        var vertices = new Array(3);
        for (var j = 0; j < 3; j++) {
          var vi = index[i + j];
          var vp = vi * 3;
          var vt = vi * 2;
          vertices[j] = new Vertex(
            { x: posattr.array[vp], y: posattr.array[vp + 1], z: posattr.array[vp + 2] },
            { x: normalattr.array[vp], y: normalattr.array[vp + 1], z: normalattr.array[vp + 2] },
            uvattr && { x: uvattr.array[vt], y: uvattr.array[vt + 1], z: 0 },
            colorattr && { x: colorattr.array[vt], y: colorattr.array[vt + 1], z: colorattr.array[vt + 2] }
          );
        }
        polys[pli] = new Polygon(vertices, objectIndex);
      }
    } else {
      console.error("CSG: unsupported geometry type");
    }
    return CSG.fromPolygons(polys);
  };

  CSG.fromMesh = function (mesh, objectIndex) {
    var csg = CSG.fromGeometry(mesh.geometry, objectIndex);
    tmpm3.getNormalMatrix(mesh.matrix);
    for (var i = 0; i < csg.polygons.length; i++) {
      var p = csg.polygons[i];
      for (var j = 0; j < p.vertices.length; j++) {
        var v = p.vertices[j];
        v.pos.copy(ttvv0.copy(v.pos).applyMatrix4(mesh.matrix));
        v.normal.copy(ttvv0.copy(v.normal).applyMatrix3(tmpm3));
      }
    }
    return csg;
  };

  var nbuf3 = function (ct) {
    return { top: 0, array: new Float32Array(ct), write: function (v) { this.array[this.top++] = v.x; this.array[this.top++] = v.y; this.array[this.top++] = v.z; } };
  };
  var nbuf2 = function (ct) {
    return { top: 0, array: new Float32Array(ct), write: function (v) { this.array[this.top++] = v.x; this.array[this.top++] = v.y; } };
  };

  CSG.toGeometry = function (csg) {
    var ps = csg.polygons;
    var triCount = 0;
    ps.forEach(function (p) { triCount += (p.vertices.length - 2); });
    var geom = new THREE.BufferGeometry();
    var vertices = nbuf3(triCount * 3 * 3);
    var normals = nbuf3(triCount * 3 * 3);
    var uvs;
    var colors;
    var grps = [];
    ps.forEach(function (p) {
      var pvs = p.vertices;
      var pvlen = pvs.length;
      if (p.shared !== undefined) {
        if (!grps[p.shared]) grps[p.shared] = [];
      }
      if (pvlen) {
        if (pvs[0].color !== undefined) { if (!colors) colors = nbuf3(triCount * 3 * 3); }
        if (pvs[0].uv !== undefined) { if (!uvs) uvs = nbuf2(triCount * 2 * 3); }
      }
      for (var j = 3; j <= pvlen; j++) {
        if (p.shared !== undefined) grps[p.shared].push(vertices.top / 3, (vertices.top / 3) + 1, (vertices.top / 3) + 2);
        vertices.write(pvs[0].pos);
        vertices.write(pvs[j - 2].pos);
        vertices.write(pvs[j - 1].pos);
        normals.write(pvs[0].normal);
        normals.write(pvs[j - 2].normal);
        normals.write(pvs[j - 1].normal);
        if (uvs && pvs[0].uv) { uvs.write(pvs[0].uv); uvs.write(pvs[j - 2].uv); uvs.write(pvs[j - 1].uv); }
        if (colors) { colors.write(pvs[0].color); colors.write(pvs[j - 2].color); colors.write(pvs[j - 1].color); }
      }
    });
    geom.setAttribute('position', new THREE.BufferAttribute(vertices.array, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals.array, 3));
    if (uvs) geom.setAttribute('uv', new THREE.BufferAttribute(uvs.array, 2));
    if (colors) geom.setAttribute('color', new THREE.BufferAttribute(colors.array, 3));
    if (grps.length) {
      var index = [], gbase = 0;
      for (var gi = 0; gi < grps.length; gi++) {
        geom.addGroup(gbase, grps[gi].length, gi);
        gbase += grps[gi].length;
        index = index.concat(grps[gi]);
      }
      geom.setIndex(index);
    }
    return geom;
  };

  CSG.toMesh = function (csg, toMatrix, toMaterial) {
    if (!toMatrix) toMatrix = new THREE.Matrix4();
    var geom = CSG.toGeometry(csg);
    var inv = new THREE.Matrix4().copy(toMatrix).invert();
    geom.applyMatrix4(inv);
    geom.computeBoundingSphere();
    geom.computeBoundingBox();
    var m = new THREE.Mesh(geom, toMaterial);
    m.matrix.copy(toMatrix);
    m.matrix.decompose(m.position, m.quaternion, m.scale);
    m.rotation.setFromQuaternion(m.quaternion);
    m.updateMatrixWorld();
    return m;
  };

  // Expose globally
  window.CSG = CSG;
})();
