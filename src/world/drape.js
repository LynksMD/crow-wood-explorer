import * as THREE from 'three';

/**
 * Puts the world, built flat at y = 0, onto the real ground (terrain.js).
 *
 * Every builder still works on a flat map; this pass runs on each finished mesh before it's
 * shown (World.build), and moves it up or down to the ground:
 *  - Instanced meshes (props, cars, bins, lamps, trees, the Blender models) are lifted per
 *    instance, to the ground under the instance's origin: they stay upright and level.
 *  - Merged meshes in world space are draped vertex by vertex: roads, pavements, paths, fences,
 *    walls and hedges follow the ground. Triangles are split first where the ground under them
 *    bends away from a straight line (more than BURY up or FLOAT down), so a 40 m road quad
 *    bends over a bank instead of cutting through it, while on level or evenly sloping ground
 *    it stays one quad.
 *  - Rigid pieces inside a merged mesh (a house, a swing, the pavilion; marked by the builder with
 *    MeshBuilder.rigid, kept in geometry.userData.rigid) are lifted level, as one, to the height
 *    their builder chose. Their feet (vertices at y ≈ 0) reach down to the ground where it falls
 *    away, so a house on a slope shows a little more wall on the low side instead of floating.
 *    A range can instead give its own height per vertex (`at`): a bridge deck spans between
 *    its ends rather than dropping into the cutting under it, and the pavilion's terrace falls
 *    with the ground to the tarmac. A range inside another one keeps its own heights.
 *  - Objects with userData.onTerrain (grass blades, hideouts, the ground itself) already follow
 *    the ground and are left alone.
 */

export const DRAPE_LIFT = 0.03; // draped surfaces sit this much higher, so a chord over a crest stays above the ground
const BURY = 0.025; // m: split where the ground rises this far above a straight edge (it'd cover it, less the lift)
const FLOAT = 0.08; // m: or falls this far below one (it'd hang over a hollow)
const MIN_EDGE = 1.0; // m across the ground: shorter edges are never split
const SAMPLE = 1.0; // m between checks along an edge (the ground is a 2 m grid)
const FOOT = 0.05; // vertices of a rigid piece below this (local) height are its feet

/** Lifts or drapes one object (and its children). */
export function drapeObject(o, terrain) {
  if (!terrain?.grid || o.userData.onTerrain || o.userData.draped) return;
  o.updateMatrix();
  const m = o.matrix.elements;
  const placed = Math.abs(m[12]) + Math.abs(m[13]) + Math.abs(m[14]) > 1e-6;
  if (placed) {
    // built round its own origin (a gate leaf, a single prop): lift it as one, children and all
    o.position.y += terrain.ground(o.position.x, o.position.z);
    o.updateMatrix();
    o.userData.draped = true;
    return;
  }
  if (o.isInstancedMesh) return liftInstances(o, terrain);
  if ((o.isMesh || o.isLineSegments || o.isLine || o.isPoints) && o.geometry?.attributes?.position && !o.geometry.userData.draped) drapeGeometry(o, terrain);
  // a group at the origin: its children are in world space
  for (const c of o.children) drapeObject(c, terrain);
}

function liftInstances(o, terrain) {
  if (o.userData.draped) return;
  o.userData.draped = true;
  const a = o.instanceMatrix.array;
  for (let i = 0; i < o.count; i++) a[i * 16 + 13] += terrain.ground(a[i * 16 + 12], a[i * 16 + 14]);
  o.instanceMatrix.needsUpdate = true;
  o.boundingSphere = null; o.boundingBox = null;
  o.computeBoundingSphere?.();
}

/** Drapes a world-space mesh's geometry (replacing it if triangles had to be split). */
function drapeGeometry(o, terrain) {
  let g = o.geometry;
  if (o.isMesh) {
    const split = tessellate(g, g.userData.rigid || null, terrain);
    if (split !== g) { g.dispose(); g = o.geometry = split; }
  }
  const rigid = g.userData.rigid || null;
  const p = g.attributes.position, a = p.array, n = p.count;
  const onEdge = g.userData.groundAt || null; // heights tessellate() gave the points it added (NaN: the ground)
  delete g.userData.groundAt;
  // per vertex: which rigid range it's in (-1: drape). A piece marked inside a bigger one is
  // listed first (it was finished first) and keeps its vertices: the pavilion's terrace follows
  // the ground with its own heights while the building around it stays level.
  const of = new Int32Array(n).fill(-1);
  if (rigid) for (let r = 0; r < rigid.length; r++) for (let i = rigid[r].from, e = Math.min(n, rigid[r].to); i < e; i++) if (of[i] < 0) of[i] = r;
  for (const r of rigid || []) {
    if (typeof r.base === 'function') r.base = r.base(terrain);
    if (!r.at && r.base == null) r.base = terrain.ground(r.x, r.z);
  }
  for (let i = 0; i < n; i++) {
    const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
    const k = of[i];
    if (k < 0) { a[i * 3 + 1] = y + (onEdge && onEdge[i] === onEdge[i] ? onEdge[i] : terrain.ground(x, z)) + DRAPE_LIFT; continue; }
    const r = rigid[k];
    const base = r.at ? r.at(x, z, terrain) : r.base;
    a[i * 3 + 1] = r.feet && y < FOOT ? Math.min(y + base, terrain.ground(x, z) + y) : y + base;
  }
  p.needsUpdate = true;
  g.userData.draped = true;
  g.computeBoundingSphere();
  g.computeBoundingBox();
}

/** A growing typed array. */
class Grow {
  constructor(Arr, n) { this.Arr = Arr; this.a = new Arr(Math.max(64, n)); this.length = 0; }
  push(x) {
    if (this.length === this.a.length) { const b = new this.Arr(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.length++] = x;
  }
  array() { return this.a.slice(0, this.length); }
}

const off = (ground, x, z, lerp) => { const d = ground(x, z) - lerp; return d > BURY || -d > FLOAT; };

/**
 * True if the straight edge from (x0, z0) at height g0 to (x1, z1) at g1 leaves the ground (more
 * than BURY under it or FLOAT over it). The answer doesn't depend on which way round the edge is
 * given, so the two triangles either side of an edge always agree on it.
 */
function edgeBends(ground, x0, z0, g0, x1, z1, g1) {
  if (x1 < x0 || (x1 === x0 && z1 < z0)) return edgeBends(ground, x1, z1, g1, x0, z0, g0);
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len <= MIN_EDGE) return false;
  const n = Math.ceil(len / SAMPLE);
  for (let k = 1; k < n; k++) { const t = k / n; if (off(ground, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, g0 + (g1 - g0) * t)) return true; }
  return false;
}

/**
 * True if a flat triangle (A, B, C: x, z of each corner) draped by its corners (to heights ga, gb,
 * gc: the ground there unless given) would leave the ground: the ground along an edge or inside it
 * bends more than BURY above or FLOAT below the plane through the corners. Edges under MIN_EDGE
 * aren't checked.
 */
function bends(ground, ax, az, bx, bz, cx, cz, ga = ground(ax, az), gb = ground(bx, bz), gc = ground(cx, cz)) {
  const edge = (x0, z0, g0, x1, z1, g1) => edgeBends(ground, x0, z0, g0, x1, z1, g1);
  if (edge(ax, az, ga, bx, bz, gb) || edge(bx, bz, gb, cx, cz, gc) || edge(cx, cz, gc, ax, az, ga)) return true;
  // inside: the centre, and halfway from it to each corner
  const ox = (ax + bx + cx) / 3, oz = (az + bz + cz) / 3, og = (ga + gb + gc) / 3;
  if (Math.max(Math.hypot(bx - ax, bz - az), Math.hypot(cx - bx, cz - bz), Math.hypot(ax - cx, az - cz)) <= MIN_EDGE) return false;
  return off(ground, ox, oz, og) || off(ground, (ox + ax) / 2, (oz + az) / 2, (og + ga) / 2) || off(ground, (ox + bx) / 2, (oz + bz) / 2, (og + gb) / 2) || off(ground, (ox + cx) / 2, (oz + cz) / 2, (og + gc) / 2);
}

/**
 * Splits the triangles that will be draped (not rigid) where the ground bends under them (bends),
 * interpolating every attribute. Returns the geometry itself when nothing needs splitting. Rigid
 * ranges are renumbered to match (in the new geometry's userData.rigid).
 *
 * A point added halfway along an edge goes down onto the ground only where that edge itself bends
 * away from it; along an edge that doesn't, it stays on the edge's straight line. The triangle on
 * the other side of the edge may not be split at all, and its edge is that straight line: dropping
 * the point to the ground (up to FLOAT below it) opened a slot that showed the grass through the
 * tarmac. Where the edge does bend, the triangles on both sides split it. The heights chosen go to
 * drapeGeometry in userData.groundAt.
 */
function tessellate(g, rigid, terrain) {
  if (g.groups.length > 1) return g; // (no multi-material meshes in the merged world)
  const index = g.index;
  const p = g.attributes.position.array;
  const nv = g.attributes.position.count;
  const ntri = index ? index.count / 3 : nv / 3;
  const ix = index ? index.array : null;
  const isRigid = new Uint8Array(nv);
  for (const r of rigid || []) isRigid.fill(1, r.from, Math.min(nv, r.to));
  const ground = (x, z) => terrain.ground(x, z);
  const long = (a, b, c) => bends(ground, p[a * 3], p[a * 3 + 2], p[b * 3], p[b * 3 + 2], p[c * 3], p[c * 3 + 2]);
  // which triangles need splitting (checked once)
  const need = new Uint8Array(ntri);
  let any = false;
  for (let t = 0; t < ntri; t++) {
    const a = ix ? ix[t * 3] : t * 3, b = ix ? ix[t * 3 + 1] : t * 3 + 1, c = ix ? ix[t * 3 + 2] : t * 3 + 2;
    if (isRigid[a] || isRigid[b] || isRigid[c]) continue;
    if (long(a, b, c)) { need[t] = 1; any = true; }
  }
  if (!any) return g;

  // rebuild as a non-indexed list: rigid and short triangles copied, long ones split recursively
  const names = Object.keys(g.attributes);
  const src = names.map((k) => g.attributes[k].array);
  const sizes = names.map((k) => g.attributes[k].itemSize);
  const outs = names.map((k, i) => new Grow(src[i].constructor, ntri * 3 * sizes[i] * 1.5));
  const W = sizes.reduce((s, w) => s + w, 0);
  const posOff = sizes.slice(0, names.indexOf('position')).reduce((s, w) => s + w, 0);
  const remap = rigid ? rigid.map(() => ({ from: Infinity, to: -Infinity })) : null;
  let count = 0;
  const copy = (v) => {
    for (let k = 0; k < names.length; k++) { const w = sizes[k], s = src[k], o = outs[k]; for (let c = 0; c < w; c++) o.push(s[v * w + c]); }
  };
  const X = posOff, Z = posOff + 2, G = W; // G: the height the vertex is draped to
  const heights = new Grow(Float64Array, ntri * 3 * 1.5); // per output vertex: G, or NaN (the ground)
  // a vertex as one flat Float64Array of all its attributes and G (only for triangles being split)
  const vert = (v) => {
    const out = new Float64Array(W + 1);
    let o = 0;
    for (let k = 0; k < names.length; k++) { const w = sizes[k], s = src[k]; for (let c = 0; c < w; c++) out[o++] = s[v * w + c]; }
    out[G] = ground(out[X], out[Z]);
    return out;
  };
  const put = (V) => {
    let o = 0;
    for (let k = 0; k < names.length; k++) { const w = sizes[k], out = outs[k]; for (let c = 0; c < w; c++) out.push(V[o++]); }
    heights.push(V[G]);
  };
  const d2 = (U, V) => (U[posOff] - V[posOff]) ** 2 + (U[posOff + 2] - V[posOff + 2]) ** 2;
  const mid = (U, V) => {
    const m = new Float64Array(W + 1);
    for (let i = 0; i < W; i++) m[i] = (U[i] + V[i]) / 2;
    m[G] = edgeBends(ground, U[X], U[Z], U[G], V[X], V[Z], V[G]) ? ground(m[X], m[Z]) : (U[G] + V[G]) / 2;
    return m;
  };
  const split = (A, B, C, depth) => {
    const ab = d2(A, B), bc = d2(B, C), ca = d2(C, A);
    const m = Math.max(ab, bc, ca);
    if (depth > 16 || m <= MIN_EDGE * MIN_EDGE || (depth > 0 && !bends(ground, A[X], A[Z], B[X], B[Z], C[X], C[Z], A[G], B[G], C[G]))) { put(A); put(B); put(C); count += 3; return; }
    // halve the longest edge (keeps the winding)
    if (m === ab) { const D = mid(A, B); split(A, D, C, depth + 1); split(D, B, C, depth + 1); }
    else if (m === bc) { const D = mid(B, C); split(A, B, D, depth + 1); split(A, D, C, depth + 1); }
    else { const D = mid(C, A); split(A, B, D, depth + 1); split(D, B, C, depth + 1); }
  };
  for (let t = 0; t < ntri; t++) {
    const a = ix ? ix[t * 3] : t * 3, b = ix ? ix[t * 3 + 1] : t * 3 + 1, c = ix ? ix[t * 3 + 2] : t * 3 + 2;
    if (isRigid[a] || isRigid[b] || isRigid[c]) {
      for (let r = 0; r < rigid.length; r++) {
        if (a >= rigid[r].from && a < rigid[r].to) { remap[r].from = Math.min(remap[r].from, count); remap[r].to = Math.max(remap[r].to, count + 3); break; }
      }
      copy(a); copy(b); copy(c); count += 3;
      heights.push(NaN); heights.push(NaN); heights.push(NaN);
    } else if (need[t]) split(vert(a), vert(b), vert(c), 0);
    else { copy(a); copy(b); copy(c); count += 3; heights.push(NaN); heights.push(NaN); heights.push(NaN); }
  }
  const out = new THREE.BufferGeometry();
  names.forEach((k, i) => out.setAttribute(k, new THREE.BufferAttribute(outs[i].array(), sizes[i], g.attributes[k].normalized)));
  out.userData = { ...g.userData, groundAt: heights.array() };
  if (rigid) {
    // rigid triangles were copied in order, so each range stays contiguous
    out.userData.rigid = rigid.map((r, i) => ({ ...r, from: remap[i].from === Infinity ? 0 : remap[i].from, to: remap[i].to === -Infinity ? 0 : remap[i].to }));
  }
  return out;
}
