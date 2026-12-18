import * as THREE from 'three';

/**
 * A growing list of floats in a Float32Array (doubling as it fills). The world's merged meshes
 * run to millions of vertices: writing straight into typed arrays is about twice as fast as
 * pushing onto plain arrays and converting them at the end, and makes far less garbage.
 */
export class FloatList {
  constructor(capacity = 3072) {
    this.a = new Float32Array(capacity);
    this.length = 0;
  }

  grow(need) {
    let n = Math.max(64, this.a.length * 2);
    while (n < need) n *= 2;
    const b = new Float32Array(n);
    b.set(this.a.subarray(0, this.length));
    this.a = b;
  }

  push2(x, y) {
    const i = this.length;
    if (i + 2 > this.a.length) this.grow(i + 2);
    const a = this.a;
    a[i] = x; a[i + 1] = y;
    this.length = i + 2;
  }

  push3(x, y, z) {
    const i = this.length;
    if (i + 3 > this.a.length) this.grow(i + 3);
    const a = this.a;
    a[i] = x; a[i + 1] = y; a[i + 2] = z;
    this.length = i + 3;
  }

  /** The filled part, as a view: reading or writing it changes the list (no copy). */
  view() {
    return this.a.subarray(0, this.length);
  }

  /** An exact-size copy, for a BufferAttribute. */
  array() {
    return this.a.slice(0, this.length);
  }
}

/**
 * Accumulates triangles into flat arrays, then emits one BufferGeometry (fast merging).
 * pos / nor / uv / col are views of what's been added so far (index and change them in place).
 */
export class MeshBuilder {
  constructor() {
    this.P = new FloatList();
    this.N = new FloatList();
    this.T = new FloatList(2048);
    this.C = new FloatList(0);
  }

  get pos() { return this.P.view(); }
  get nor() { return this.N.view(); }
  get uv() { return this.T.view(); }
  get col() { return this.C.view(); }

  vertex(x, y, z, nx, ny, nz, u = 0, v = 0, color = null) {
    this.P.push3(x, y, z);
    this.N.push3(nx, ny, nz);
    this.T.push2(u, v);
    if (color) this.C.push3(color.r, color.g, color.b);
  }

  /** Triangle with automatic flat normal. Vertices are [x,y,z,u,v]. */
  tri(a, b, c, color = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; // (Math.hypot is several times slower)
    nx /= l; ny /= l; nz /= l;
    // (hot path while building the world: no per-triangle array)
    this.vertex(a[0], a[1], a[2], nx, ny, nz, a[3] || 0, a[4] || 0, color);
    this.vertex(b[0], b[1], b[2], nx, ny, nz, b[3] || 0, b[4] || 0, color);
    this.vertex(c[0], c[1], c[2], nx, ny, nz, c[3] || 0, c[4] || 0, color);
  }

  quad(a, b, c, d, color = null) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  /** Like tri(), but flips winding so the face points towards `hint` ([x,y,z]). */
  triToward(hint, a, b, c, color = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) this.tri(a, c, b, color);
    else this.tri(a, b, c, color);
  }

  quadToward(hint, a, b, c, d, color = null) {
    this.triToward(hint, a, b, c, color);
    this.triToward(hint, a, c, d, color);
  }

  get empty() {
    return this.P.length === 0;
  }

  /** The vertex count so far: pass it to rigid() once the piece is built. */
  mark() {
    return this.P.length / 3;
  }

  /**
   * Marks the vertices added since `from` (a mark()) as one rigid piece standing at (x, z): when the
   * world is put on the terrain (drape.js) it's lifted level to the ground there, its feet reaching
   * down where the ground falls away, instead of being draped vertex by vertex. `base` overrides
   * the height it's lifted by (e.g. a house's chosen floor level); `at(x, z)` gives one per vertex
   * (a bridge deck); feet: false leaves its lowest vertices with the rest (the default with `at`).
   * A piece marked inside a bigger one (built, so marked, before it) keeps its own heights.
   */
  rigid(from, x, z, { base, at, feet = !at } = {}) {
    const to = this.mark();
    if (to > from) (this.rigids ||= []).push({ from, to, x, z, base, at, feet });
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.P.array(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.N.array(), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.T.array(), 2));
    if (this.C.length) g.setAttribute('color', new THREE.BufferAttribute(this.C.array(), 3));
    if (this.rigids) g.userData.rigid = this.rigids;
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/**
 * Adds a flat ribbon (road/path) following a polyline, plus round end caps so
 * joins between separate ways look continuous. Ribbons are flat at height y.
 */
export function addRibbon(mb, points, width, y, uvScale = 0.25, caps = true) {
  const hw = width / 2;
  const n = points.length;
  if (n < 2) return;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const [x, z] = points[i];
    let dx1 = 0, dz1 = 0, dx2 = 0, dz2 = 0;
    if (i > 0) { dx1 = x - points[i - 1][0]; dz1 = z - points[i - 1][1]; const l = Math.hypot(dx1, dz1) || 1; dx1 /= l; dz1 /= l; }
    if (i < n - 1) { dx2 = points[i + 1][0] - x; dz2 = points[i + 1][1] - z; const l = Math.hypot(dx2, dz2) || 1; dx2 /= l; dz2 /= l; }
    if (i === 0) { dx1 = dx2; dz1 = dz2; }
    if (i === n - 1) { dx2 = dx1; dz2 = dz1; }
    let tx = dx1 + dx2, tz = dz1 + dz2;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    // normal (perpendicular, pointing left when looking along the line)
    const nx = tz, nz = -tx;
    // miter: scale the offset so the ribbon keeps its width around bends
    const cos = nx * dz2 - nz * dx2;
    const m = hw / Math.max(0.5, cos);
    left.push([x + nx * m, z + nz * m]);
    right.push([x - nx * m, z - nz * m]);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = left[i], b = right[i], c = right[i + 1], d = left[i + 1];
    mb.quad(
      [a[0], y, a[1], a[0] * uvScale, a[1] * uvScale],
      [b[0], y, b[1], b[0] * uvScale, b[1] * uvScale],
      [c[0], y, c[1], c[0] * uvScale, c[1] * uvScale],
      [d[0], y, d[1], d[0] * uvScale, d[1] * uvScale],
    );
  }
  if (caps) {
    addDisc(mb, points[0][0], points[0][1], hw, y, uvScale);
    addDisc(mb, points[n - 1][0], points[n - 1][1], hw, y, uvScale);
  }
}

export function addDisc(mb, x, z, r, y, uvScale = 0.25, seg = 10) {
  for (let i = 0; i < seg; i++) {
    const a1 = (i / seg) * Math.PI * 2, a2 = ((i + 1) / seg) * Math.PI * 2;
    const p1 = [x + Math.cos(a1) * r, z + Math.sin(a1) * r];
    const p2 = [x + Math.cos(a2) * r, z + Math.sin(a2) * r];
    mb.tri(
      [x, y, z, x * uvScale, z * uvScale],
      [p2[0], y, p2[1], p2[0] * uvScale, p2[1] * uvScale],
      [p1[0], y, p1[1], p1[0] * uvScale, p1[1] * uvScale],
    );
  }
}

/** Adds an axis-aligned-in-local-space box, rotated by `rot` around Y and placed at (x, y, z). */
export function addBox(mb, x, y, z, w, h, d, rot = 0, color = null) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const P = (lx, ly, lz) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
  const hw = w / 2, hd = d / 2;
  const p = [
    P(-hw, 0, -hd), P(hw, 0, -hd), P(hw, 0, hd), P(-hw, 0, hd),
    P(-hw, h, -hd), P(hw, h, -hd), P(hw, h, hd), P(-hw, h, hd),
  ];
  mb.quad(p[4], p[7], p[6], p[5], color); // top
  mb.quad(p[3], p[2], p[6], p[7], color); // +z
  mb.quad(p[1], p[0], p[4], p[5], color); // -z
  mb.quad(p[2], p[1], p[5], p[6], color); // +x
  mb.quad(p[0], p[3], p[7], p[4], color); // -x
}

/** Small deterministic PRNG so the world looks the same on every load. */
export function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Canvas texture helper. */
export function canvasTexture(size, draw, { repeat = true, srgb = true } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(canvas);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
