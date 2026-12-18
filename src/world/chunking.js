import * as THREE from 'three';

/**
 * Most of the world is built as a handful of very large meshes (every house wall in one
 * mesh, every wheelie bin in one InstancedMesh, …). That keeps draw calls low, but three.js
 * culls whole meshes only, so each of those spans the entire map and is drawn in full every
 * frame, both into the shadow map and on screen, even when 95% of it is behind the camera
 * or far outside the shadow area.
 *
 * `chunkWorld` splits those meshes into map tiles (sharing the original vertex buffers, so
 * no extra memory), which lets the camera and the sun's shadow camera skip whole tiles.
 * Small repeated props (bins, bollards, cars, …) also get a draw distance based on their
 * size, so they disappear only when they'd be a few pixels tall.
 */

const MIN_TRIS = 1500; // smaller merged meshes aren't worth splitting
const SCREEN_FACTOR = 500; // draw distance = object radius × this: a wheelie bin goes at ~330 m, when it's ~4 px tall
// Instanced parts that are fine detail on a bigger object (wheels, mirrors, window trim): their
// draw distance comes from the whole object's size but they vanish much sooner (~2 px).
const DETAIL_PART = /(-trim|-wheels)$/;
const DETAIL_FACTOR = 130;
// Merged meshes made only of small parts. Each tile goes when the parts in it would be a pixel
// or two wide; walls, roofs, hedges and roads stay to the horizon.
export const MERGED_DRAW_DISTANCE = { 'fence-posts': 220, 'barrier-trim': 220, 'building-trims': 320, 'play-equipment': 380 };

// Tile size per mesh. Each tile is a draw call, and on ANGLE/Metal the per-draw cost, not the
// triangles, set the frame's floor: at 128 m the seven road layers alone made ~285 of ~650 draws
// at the park. Roads are flat and cheap to over-draw, so they get big tiles.
const CELL_BY_NAME = [[/^(road-|garden-paths$)/, 384]];
const cellFor = (name, cell) => CELL_BY_NAME.find(([re]) => re.test(name))?.[1] ?? cell;

// Not split: the ground (already tiled, with its own levels of detail: ground.js), the skirt round the
// map, and the rail and driveways, which draping on the real ground took over MIN_TRIS but are still
// cheaper drawn whole (~60k and ~25k triangles) than as a dozen tiles each.
const NO_SPLIT = ['grass', 'ground', 'surround', 'road-rail', 'driveways'];
export function chunkWorld(group, { cell = 96, skip = new Set(NO_SPLIT) } = {}) {
  group.updateMatrixWorld(true);
  const chunks = [];
  for (const m of [...group.children]) {
    if (!m.isMesh || skip.has(m.name) || m.frustumCulled === false || Array.isArray(m.material) || m.geometry.groups.length > 1) continue;
    const c = cellFor(m.name, cell);
    const parts = m.isInstancedMesh ? splitInstanced(m, c) : splitMerged(m, c);
    if (!parts) continue;
    if (!m.isInstancedMesh && MERGED_DRAW_DISTANCE[m.name]) for (const p of parts) p.userData.drawDistance = MERGED_DRAW_DISTANCE[m.name];
    const at = group.children.indexOf(m);
    group.remove(m);
    for (const p of parts) {
      copyProps(m, p);
      group.children.splice(at, 0, p);
      p.parent = group;
      chunks.push(p);
    }
  }
  return chunks;
}

function copyProps(src, dst) {
  dst.name = src.name;
  dst.castShadow = src.castShadow;
  dst.receiveShadow = src.receiveShadow;
  dst.renderOrder = src.renderOrder;
  dst.customDepthMaterial = src.customDepthMaterial;
  dst.customDistanceMaterial = src.customDistanceMaterial;
  // keep what the split set on the tile (drawDistance, sharedGeometry): copying over it
  // used to wipe drawDistance, so the DistanceCuller never hid any prop tile
  dst.userData = { ...src.userData, ...dst.userData };
  dst.matrix.copy(src.matrix);
  dst.matrix.decompose(dst.position, dst.quaternion, dst.scale);
  dst.matrixAutoUpdate = false;
  dst.updateMatrixWorld(true);
}

/** Splits a merged mesh by triangle centroid; each tile reuses the original attributes. */
function splitMerged(mesh, cell) {
  const g = mesh.geometry;
  const pos = g.attributes.position;
  const index = g.index;
  const triCount = (index ? index.count : pos.count) / 3;
  if (triCount < MIN_TRIS) return null;
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (g.boundingSphere.radius < cell * 0.8) return null;
  const e = mesh.matrixWorld.elements;
  // Read the plain position array directly where possible (this runs over ~1M triangles at load;
  // the attribute getters were most of its time). Interleaved/normalized buffers use the getters.
  const P = !pos.isInterleavedBufferAttribute && !pos.normalized && pos.itemSize === 3 ? pos.array : null;
  const X = P ? (i) => P[i * 3] : (i) => pos.getX(i);
  const Y = P ? (i) => P[i * 3 + 1] : (i) => pos.getY(i);
  const Z = P ? (i) => P[i * 3 + 2] : (i) => pos.getZ(i);
  const vx = (i) => e[0] * X(i) + e[4] * Y(i) + e[8] * Z(i) + e[12];
  const vz = (i) => e[2] * X(i) + e[6] * Y(i) + e[10] * Z(i) + e[14];
  const I = index && !index.isInterleavedBufferAttribute ? index.array : null;
  const vi = !index ? (k) => k : I ? (k) => I[k] : (k) => index.getX(k);
  const cells = new Map(); // tile → vertex indices; key = tile x * 65536 + tile z (tiles are well within ±32768)
  for (let t = 0; t < triCount; t++) {
    const a = vi(t * 3), b = vi(t * 3 + 1), c = vi(t * 3 + 2);
    const cx = (vx(a) + vx(b) + vx(c)) / 3, cz = (vz(a) + vz(b) + vz(c)) / 3;
    const key = Math.floor(cx / cell) * 65536 + Math.floor(cz / cell);
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(a, b, c);
  }
  if (cells.size < 2) return null;
  const out = [];
  const box = new THREE.Box3();
  for (const list of cells.values()) {
    const sub = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) sub.setAttribute(name, attr);
    const Arr = pos.count > 65535 ? Uint32Array : Uint16Array;
    sub.setIndex(new THREE.BufferAttribute(new Arr(list), 1));
    // bounds of just this tile's vertices (computeBoundingSphere would use the whole buffer)
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const i of list) {
      const x = X(i), y = Y(i), z = Z(i);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    box.min.set(x0, y0, z0);
    box.max.set(x1, y1, z1);
    sub.boundingBox = box.clone();
    sub.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const p = new THREE.Mesh(sub, mesh.material);
    p.userData.sharedGeometry = true;
    out.push(p);
  }
  return out;
}

/** Splits an InstancedMesh by instance position. */
function splitInstanced(mesh, cell) {
  const n = mesh.count;
  if (n < 24) return null;
  const g = mesh.geometry;
  if (!g.boundingSphere) g.computeBoundingSphere();
  const arr = mesh.instanceMatrix.array;
  const cells = new Map();
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = arr[i * 16 + 12], z = arr[i * 16 + 14];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(i);
  }
  if (cells.size < 2 || Math.max(maxX - minX, maxZ - minZ) < cell) return null;
  const instAttrs = Object.entries(g.attributes).filter(([, a]) => a.isInstancedBufferAttribute);
  // draw distance from the size of one instance (largest scale in the set)
  let maxScale = 1;
  const sc = new THREE.Vector3(), m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 64))) {
    m4.fromArray(arr, i * 16);
    sc.setFromMatrixScale(m4);
    maxScale = Math.max(maxScale, sc.x, sc.y, sc.z);
  }
  const drawDistance = Math.max(90, g.boundingSphere.radius * maxScale * (DETAIL_PART.test(mesh.name) ? DETAIL_FACTOR : SCREEN_FACTOR));
  const out = [];
  for (const list of cells.values()) {
    let geo = g;
    if (instAttrs.length) {
      geo = new THREE.BufferGeometry();
      geo.setIndex(g.index);
      for (const [name, a] of Object.entries(g.attributes)) {
        if (!a.isInstancedBufferAttribute) { geo.setAttribute(name, a); continue; }
        const data = new a.array.constructor(list.length * a.itemSize);
        list.forEach((i, k) => { for (let c = 0; c < a.itemSize; c++) data[k * a.itemSize + c] = a.array[i * a.itemSize + c]; });
        geo.setAttribute(name, new THREE.InstancedBufferAttribute(data, a.itemSize, a.normalized, a.meshPerAttribute));
      }
      geo.boundingSphere = g.boundingSphere;
      geo.boundingBox = g.boundingBox;
    }
    const p = new THREE.InstancedMesh(geo, mesh.material, list.length);
    list.forEach((i, k) => {
      for (let c = 0; c < 16; c++) p.instanceMatrix.array[k * 16 + c] = arr[i * 16 + c];
    });
    if (mesh.instanceColor) {
      p.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3);
      list.forEach((i, k) => { for (let c = 0; c < 3; c++) p.instanceColor.array[k * 3 + c] = mesh.instanceColor.array[i * 3 + c]; });
    }
    p.computeBoundingSphere();
    p.userData.drawDistance = drawDistance;
    out.push(p);
  }
  return out;
}

/**
 * Hides prop tiles beyond their draw distance. Cheap: runs only after the viewer has moved
 * a few metres, over a few hundred tiles at most.
 */
export class DistanceCuller {
  constructor(chunks, { scale = 1 } = {}) {
    // instanced tiles carry their own bounding sphere; merged tiles have it on the geometry
    const sphereOf = (c) => c.boundingSphere || c.geometry.boundingSphere || (c.geometry.computeBoundingSphere(), c.geometry.boundingSphere);
    this.items = chunks.filter((c) => c.userData.drawDistance).map((c) => ({ mesh: c, sphere: sphereOf(c).clone().applyMatrix4(c.matrixWorld), d: c.userData.drawDistance }));
    this.scale = scale;
    this.last = null;
  }

  setScale(s) {
    this.scale = s;
    this.last = null;
  }

  update(focus) {
    if (this.last && Math.hypot(this.last.x - focus.x, this.last.z - focus.z) < 4) return;
    this.last = { x: focus.x, z: focus.z };
    for (const it of this.items) {
      const c = it.sphere.center;
      const dist = Math.hypot(c.x - focus.x, c.z - focus.z) - it.sphere.radius;
      it.mesh.visible = dist < it.d * this.scale;
    }
  }
}
