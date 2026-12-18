import * as THREE from 'three';
import { MeshBuilder, addBox, mulberry32 } from './geometryUtils.js';
import { pointInPolygon, areaTest } from './osm.js';
import { findNeighbours, taken, meeting } from './gardens.js';
import { nearestOn } from './parkEdge.js';
import { PB, propMaterial, tube } from './props.js';
import { surfaceMaterial } from './surfaceMaterial.js';
import { sidewalks } from './roads.js';
import { canClimb } from './collision.js';

/**
 * The things that make a post-war British council estate look like one, modelled on
 * Street View of the roads around Crow Wood Park (Barnes Road, Bancroft Road, Bishops Way):
 *
 *  - front gardens bounded at the back of the pavement by dwarf brick walls with piers,
 *    walls topped with black railings, privet hedges, low timber fences or open drives
 *  - block-paved driveways with a car on most of them, slab paths to the front door
 *  - back gardens closed off with 1.8 m timber lap panels or grey concrete panel fencing
 *  - a white uPVC lean-to conservatory on the back of about one home in nine (EPC register)
 *    (the long runs of concrete fencing are what you see from the park)
 *  - cars and vans parked along the kerbs, wheelie bins by the front doors
 *  - wooden telegraph poles with wires fanning out to the houses
 *
 * Everything is deterministic (seeded by building id) so the street looks the same every load.
 */

const ROWS = 5; // fence atlas rows
const BACK_FENCES = new Set(['lap', 'concrete', 'mesh']);
const FENCE = {
  lap: { row: 0, h: 1.8, panel: 1.83, post: [0.1, '#8d8a84', 0.85, 0] }, // timber lap panel, concrete posts
  concrete: { row: 1, h: 1.8, panel: 1.83, post: [0.12, '#a19d96', 0.9, 0] }, // concrete panels, concrete posts
  picket: { row: 2, h: 0.95, panel: 1.83, post: [0.08, '#6e4e30', 0.85, 0] }, // low timber front fence
  railing: { row: 3, h: 1.0, panel: 2.0, post: [0.05, null, 0.45, 0.5] }, // steel bar railing (tinted)
  mesh: { row: 4, h: 1.8, panel: 2.5, post: [0.07, null, 0.5, 0.4] }, // weldmesh panels (tinted)
};

/** Grid that marks paved spots (drives, paths, courts) so grass blades don't poke through them. */
export class HardMask {
  constructor(minX, minZ, size, res = 0.5) {
    this.minX = minX; this.minZ = minZ; this.res = res;
    this.n = Math.ceil(size / res);
    this.data = new Uint8Array(this.n * this.n);
  }
  /** Oriented rectangle: centre, unit axis (ux, uz), half length along it, half width across. */
  rect(cx, cz, ux, uz, hl, hw) {
    const r = Math.hypot(hl, hw);
    const i0 = Math.max(0, Math.floor((cx - r - this.minX) / this.res)), i1 = Math.min(this.n - 1, Math.ceil((cx + r - this.minX) / this.res));
    const j0 = Math.max(0, Math.floor((cz - r - this.minZ) / this.res)), j1 = Math.min(this.n - 1, Math.ceil((cz + r - this.minZ) / this.res));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = this.minX + (i + 0.5) * this.res - cx, z = this.minZ + (j + 0.5) * this.res - cz;
        if (Math.abs(x * ux + z * uz) <= hl + 0.1 && Math.abs(-x * uz + z * ux) <= hw + 0.1) this.data[j * this.n + i] = 1;
      }
    }
  }
  /** Mark (value 1) or clear (value 0) every cell inside the ring. */
  polygon(ring, value = 1) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    for (let j = Math.max(0, Math.floor((minZ - this.minZ) / this.res)); j <= Math.min(this.n - 1, Math.ceil((maxZ - this.minZ) / this.res)); j++) {
      for (let i = Math.max(0, Math.floor((minX - this.minX) / this.res)); i <= Math.min(this.n - 1, Math.ceil((maxX - this.minX) / this.res)); i++) {
        if (pointInPolygon(this.minX + (i + 0.5) * this.res, this.minZ + (j + 0.5) * this.res, [ring])) this.data[j * this.n + i] = value;
      }
    }
  }
  test(x, z) {
    const i = Math.floor((x - this.minX) / this.res), j = Math.floor((z - this.minZ) / this.res);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return false;
    return this.data[j * this.n + i] === 1;
  }
}

/** Canvas atlas: lap panel, concrete panel, picket fence, bar railing, weldmesh (one row each). */
function fenceAtlas() {
  const W = 1024, RH = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = RH * ROWS;
  const g = c.getContext('2d');
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const noise = (y0, h, amt, step = 2) => {
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,255,255'},${amt * rnd()})`;
      g.fillRect(rnd() * W, y0 + rnd() * h, step + rnd() * 18, 1 + rnd() * step);
    }
  };
  // 0: overlapping horizontal timber boards, weathered orange-brown
  let y0 = 0;
  const boards = 12, bh = RH / boards;
  for (let i = 0; i < boards; i++) {
    const t = 0.9 + rnd() * 0.18;
    const grad = g.createLinearGradient(0, y0 + i * bh, 0, y0 + (i + 1) * bh);
    grad.addColorStop(0, `rgb(${168 * t},${108 * t},${62 * t})`);
    grad.addColorStop(0.85, `rgb(${140 * t},${88 * t},${50 * t})`);
    grad.addColorStop(1, `rgb(${70 * t},${44 * t},${26 * t})`);
    g.fillStyle = grad;
    g.fillRect(0, y0 + i * bh, W, bh);
  }
  noise(y0, RH, 0.12);
  g.fillStyle = 'rgba(60,38,20,0.9)'; // top capping rail
  g.fillRect(0, y0, W, 6);
  // 1: concrete panels (6 slabs) with pebbly texture and dark joints
  y0 = RH;
  g.fillStyle = '#a8a49c';
  g.fillRect(0, y0, W, RH);
  for (let i = 0; i < 6000; i++) {
    const v = 120 + rnd() * 70;
    g.fillStyle = `rgba(${v},${v - 3},${v - 8},0.5)`;
    g.fillRect(rnd() * W, y0 + rnd() * RH, 2 + rnd() * 3, 2 + rnd() * 3);
  }
  for (let i = 1; i < 6; i++) { g.fillStyle = 'rgba(40,40,38,0.55)'; g.fillRect(0, y0 + (i * RH) / 6 - 1, W, 3); }
  const lich = g.createLinearGradient(0, y0 + RH * 0.75, 0, y0 + RH);
  lich.addColorStop(0, 'rgba(70,80,40,0)'); lich.addColorStop(1, 'rgba(70,80,40,0.35)');
  g.fillStyle = lich; g.fillRect(0, y0, W, RH);
  // 2: picket / closeboard front fence with gaps (alpha)
  y0 = RH * 2;
  g.clearRect(0, y0, W, RH);
  const pale = W / 18;
  for (let i = 0; i < 18; i++) {
    const t = 0.88 + rnd() * 0.2;
    g.fillStyle = `rgb(${128 * t},${108 * t},${86 * t})`; // weathered, greying timber
    g.beginPath();
    const x = i * pale + 6, w = pale - 14;
    g.moveTo(x, y0 + RH); g.lineTo(x, y0 + 18); g.lineTo(x + w / 2, y0 + 4); g.lineTo(x + w, y0 + 18); g.lineTo(x + w, y0 + RH);
    g.fill();
  }
  g.fillStyle = 'rgb(96,80,64)';
  g.fillRect(0, y0 + 60, W, 14); g.fillRect(0, y0 + 200, W, 14);
  // 3: vertical bar railing (white, tinted per use) with top and bottom rails
  y0 = RH * 3;
  g.clearRect(0, y0, W, RH);
  g.fillStyle = '#ffffff';
  g.fillRect(0, y0 + 6, W, 12);
  g.fillRect(0, y0 + RH - 30, W, 10);
  for (let x = 10; x < W; x += 1024 / 17) g.fillRect(x, y0 + 6, 9, RH - 12);
  // 4: welded mesh panel: fine vertical wires, horizontal wires, double top wire
  y0 = RH * 4;
  g.clearRect(0, y0, W, RH);
  g.fillStyle = '#ffffff';
  for (let x = 2; x < W; x += 1024 / 50) g.fillRect(x, y0, 3, RH);
  for (let y = 2; y < RH; y += RH / 9) g.fillRect(0, y0 + y, W, 3);
  g.fillRect(0, y0, W, 6);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

let atlas = null; // (one texture, whoever's fencing)

/** Collects fences, walls and railings into a few merged meshes + collision segments. */
export class FenceKit {
  constructor({ roadIndex, collision, blocked = () => false }) {
    this.panels = new MeshBuilder();
    this.posts = new PB();
    this.brick = new MeshBuilder();
    this.hedges = [];
    this.roadIndex = roadIndex;
    this.collision = collision;
    this.blocked = blocked;
    this.seen = new Set();
  }

  key(ax, az, bx, bz) {
    const r = (v) => Math.round(v * 2.5);
    const a = `${r(ax)},${r(az)}`, b = `${r(bx)},${r(bz)}`;
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  /** Splits a straight run into pieces, dropping any that would cross a road, path or building. */
  pieces(ax, az, bx, bz, step, clearance, keep = null, min = 0.3) {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < min) return [];
    const n = Math.max(1, Math.ceil(len / step));
    const out = [];
    let cur = null;
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, tm = (t0 + t1) / 2;
      const mx = ax + (bx - ax) * tm, mz = az + (bz - az) * tm;
      const bad = this.roadIndex.isNear(mx, mz, clearance) || this.collision.insideBuilding(mx, mz) || this.blocked(mx, mz) || (keep && !keep(mx, mz));
      if (bad) { cur = null; continue; }
      if (cur) cur.t1 = t1;
      else { cur = { t0, t1 }; out.push(cur); }
    }
    // (no stubs left over where part of a run is left out)
    return out.filter(({ t0, t1 }) => !keep || t1 - t0 > 0.99 || (t1 - t0) * len > 0.9).map(({ t0, t1 }) => [ax + (bx - ax) * t0, az + (bz - az) * t0, ax + (bx - ax) * t1, az + (bz - az) * t1]);
  }

  /**
   * type: lap | concrete | picket | railing | mesh | wall | wallrail | hedge
   * draw: false adds only the collision (for runs drawn by a model instead, e.g. the cage railing).
   * keep(x, z): leave out the parts where it says false (to 0.3 m). short: a joining panel, however short (no posts of its own).
   * Returns the pieces actually fenced, [x0, z0, x1, z1] each.
   */
  run(ax, az, bx, bz, type, { tint = null, h = null, clearance = 0.35, dedupe = true, collide = true, draw = true, keep = null, short = false } = {}) {
    if (dedupe) {
      const k = this.key(ax, az, bx, bz);
      if (this.seen.has(k)) return [];
      this.seen.add(k);
    }
    // how tall the run is (the ball can sail over low ones) and whether you can climb over it
    const H = type === 'hedge' ? h || 1.1 : type === 'wall' ? h || 0.6 : type === 'wallrail' ? 1.0 : h || FENCE[type].h;
    const vault = canClimb(type, H);
    const pieces = this.pieces(ax, az, bx, bz, keep ? 0.3 : 1.2, clearance, keep, short ? 0.05 : 0.3);
    for (const [x0, z0, x1, z1] of pieces) {
      if (collide) this.collision.addSegment(x0, z0, x1, z1, { h: H, vault, kind: type });
      if (!draw) continue;
      if (type === 'hedge') this.hedges.push({ kind: 'hedge', points: [[x0, z0], [x1, z1]], h: h || 1.1, collided: collide });
      else if (type === 'wall') this.wall(x0, z0, x1, z1, h || 0.6, false, tint);
      else if (type === 'wallrail') this.wall(x0, z0, x1, z1, 0.45, true, tint);
      else this.fence(x0, z0, x1, z1, type, { tint, h, posts: !short || Math.hypot(x1 - x0, z1 - z0) > 1.5 });
    }
    return pieces;
  }

  fence(ax, az, bx, bz, type, { tint, h, y = 0, posts = true }) {
    const F = FENCE[type];
    const H = h || F.h;
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    const n = Math.max(1, Math.round(len / F.panel));
    const pw = len / n;
    const v0 = 1 - (F.row + 1) / ROWS + 0.002, v1 = 1 - F.row / ROWS - 0.002;
    const col = tint ? new THREE.Color(tint) : new THREE.Color(1, 1, 1);
    const rot = Math.atan2(-dz, dx);
    const [pr, pc, rough, metal] = F.post;
    const postCol = new THREE.Color(pc || tint || '#ffffff');
    this.posts.set(rough, metal);
    for (let i = 0; i < n; i++) {
      const x0 = ax + dx * pw * i, z0 = az + dz * pw * i, x1 = x0 + dx * pw, z1 = z0 + dz * pw;
      const uMax = Math.min(1, pw / F.panel);
      this.panels.quad([x0, y + 0.02, z0, 0, v0], [x1, y + 0.02, z1, uMax, v0], [x1, y + H, z1, uMax, v1], [x0, y + H, z0, 0, v1], col);
      if (posts) addBox(this.posts, x0, y, z0, pr, H + (type === 'lap' || type === 'concrete' ? 0.05 : 0.04), pr, rot, postCol);
    }
    if (!posts) return; // (a short panel between two fences that have their own)
    addBox(this.posts, bx, y, bz, pr, H + 0.04, pr, rot, postCol);
    if (type === 'lap' || type === 'concrete') {
      // gravel board along the bottom
      addBox(this.posts, (ax + bx) / 2, y, (az + bz) / 2, len, 0.15, 0.05, rot, new THREE.Color(type === 'lap' ? '#8f8b85' : '#9a968f'));
    }
  }

  wall(ax, az, bx, bz, H, railings, tint) {
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len, dz = (bz - az) / len, nx = dz, nz = -dx;
    const T = 0.23;
    const col = new THREE.Color(tint || '#d4a898');
    const rot = Math.atan2(-dz, dx);
    for (const s of [1, -1]) {
      const ox = (nx * T * s) / 2, oz = (nz * T * s) / 2;
      this.brick.quadToward([nx * s, 0, nz * s],
        [ax + ox, 0, az + oz, 0, 0], [bx + ox, 0, bz + oz, len / 1.25, 0], [bx + ox, H, bz + oz, len / 1.25, H / 1.25], [ax + ox, H, az + oz, 0, H / 1.25], col);
    }
    // ends
    for (const [px, pz, s] of [[ax, az, -1], [bx, bz, 1]]) {
      this.brick.quadToward([dx * s, 0, dz * s],
        [px + nx * T / 2, 0, pz + nz * T / 2, 0, 0], [px - nx * T / 2, 0, pz - nz * T / 2, T / 1.25, 0],
        [px - nx * T / 2, H, pz - nz * T / 2, T / 1.25, H / 1.25], [px + nx * T / 2, H, pz + nz * T / 2, 0, H / 1.25], col);
    }
    this.posts.set(0.85, 0);
    addBox(this.posts, (ax + bx) / 2, H, (az + bz) / 2, len + 0.04, 0.07, T + 0.06, rot, new THREE.Color('#9e9a92'));
    // brick piers at the ends
    for (const [px, pz] of [[ax, az], [bx, bz]]) this.pier(px, pz, H + (railings ? 0.55 : 0.25), rot, col);
    if (railings) this.fence(ax, az, bx, bz, 'railing', { tint: '#202224', h: 0.55, y: H + 0.07 });
  }

  pier(x, z, H, rot, col) {
    const w = 0.36;
    const c = Math.cos(rot), s = Math.sin(rot);
    const P = (lx, ly, lz) => [x + lx * c + lz * s, ly, z - lx * s + lz * c];
    const hw = w / 2;
    const faces = [[[-hw, -hw], [hw, -hw]], [[hw, -hw], [hw, hw]], [[hw, hw], [-hw, hw]], [[-hw, hw], [-hw, -hw]]];
    for (const [[x0, z0], [x1, z1]] of faces) {
      const a = P(x0, 0, z0), b = P(x1, 0, z1);
      const out = [(a[0] + b[0]) / 2 - x, 0, (a[2] + b[2]) / 2 - z];
      this.brick.quadToward(out, [a[0], 0, a[2], 0, 0], [b[0], 0, b[2], w / 1.25, 0], [b[0], H, b[2], w / 1.25, H / 1.25], [a[0], H, a[2], 0, H / 1.25], col);
    }
    addBox(this.posts, x, H, z, w + 0.08, 0.08, w + 0.08, rot, new THREE.Color('#9e9a92'));
  }

  meshes(textures) {
    const out = [];
    if (!this.panels.empty) {
      const mat = new THREE.MeshStandardMaterial({ map: (atlas ||= fenceAtlas()), vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85 });
      mat.userData.a2c = 'wire'; // fence panels and fine mesh (goal nets): see src/core/alphaCoverage.js
      const m = new THREE.Mesh(this.panels.build(), mat);
      m.name = 'fences';
      out.push(m);
    }
    if (!this.posts.empty) out.push(Object.assign(new THREE.Mesh(this.posts.build(), propMaterial({ uTime: { value: 0 } })), { name: 'fence-posts' }));
    if (!this.brick.empty) {
      const mat = new THREE.MeshStandardMaterial({ map: textures.get('brick'), normalMap: textures.get('brick', 'nor'), vertexColors: true, roughness: 0.92 });
      out.push(Object.assign(new THREE.Mesh(this.brick.build(), mat), { name: 'garden-walls' }));
    }
    for (const m of out) { m.castShadow = true; m.receiveShadow = true; m.matrixAutoUpdate = false; }
    return out;
  }
}

/* ---------------------------------------------------------------- cars */

const CAR_COLOURS = ['#c9ccce', '#8e9399', '#1c1d20', '#f1f1ee', '#2c3e5c', '#7d1d1f', '#3a5f8f', '#5b5f63', '#a9adb1', '#24262a', '#e6e5df', '#4b5a4a'];

/**
 * Low-poly hatchback (or van) facing -z. paint = body panels (tinted per car), trim = everything else.
 * wheels: false leaves the wheels out (drivable cars draw their own, so they can spin and steer);
 * `wheelPos` lists where they go either way.
 */
export function carModel(van, { wheels = true } = {}) {
  const paint = new PB(), trim = new PB();
  const W = van ? 1.98 : 1.76, L = van ? 5.2 : 4.1, hw = W / 2;
  const white = new THREE.Color(1, 1, 1);
  paint.set(0.32, 0.45);
  // lower body
  addBox(paint, 0, 0.3, 0, W, van ? 0.75 : 0.55, L, 0, white);
  if (van) {
    addBox(paint, 0, 1.05, 0.45, W - 0.02, 1.15, L - 0.95, 0, white); // load box
    trim.set(0.08, 0.3);
    // cab: glass block with a painted roof
    hexa(trim, [[-hw + 0.06, 1.05, -2.6], [hw - 0.06, 1.05, -2.6], [hw - 0.06, 1.05, -1.95], [-hw + 0.06, 1.05, -1.95]],
      [[-hw + 0.1, 1.95, -2.05], [hw - 0.1, 1.95, -2.05], [hw - 0.1, 1.95, -1.95], [-hw + 0.1, 1.95, -1.95]], new THREE.Color('#1b2228'));
    addBox(paint, 0, 1.95, -0.05, W - 0.04, 0.25, L - 0.4, 0, white);
  } else {
    // bonnet slope + cabin as glass, then painted roof and pillars on top
    trim.set(0.08, 0.3);
    hexa(trim, [[-hw + 0.05, 0.85, -1.05], [hw - 0.05, 0.85, -1.05], [hw - 0.05, 0.85, 1.85], [-hw + 0.05, 0.85, 1.85]],
      [[-hw + 0.17, 1.4, -0.25], [hw - 0.17, 1.4, -0.25], [hw - 0.17, 1.4, 1.55], [-hw + 0.17, 1.4, 1.55]], new THREE.Color('#1a2026'));
    paint.set(0.32, 0.45);
    addBox(paint, 0, 1.4, 0.65, W - 0.32, 0.06, 1.85, 0, white); // roof
    for (const s of [-1, 1]) {
      tube(paint, [s * (hw - 0.07), 0.86, -1.03], [s * (hw - 0.18), 1.41, -0.24], 0.04, white, 4); // A pillar
      tube(paint, [s * (hw - 0.07), 0.86, 0.55], [s * (hw - 0.17), 1.41, 0.55], 0.05, white, 4); // B pillar
      tube(paint, [s * (hw - 0.07), 0.86, 1.83], [s * (hw - 0.17), 1.41, 1.54], 0.08, white, 4); // C pillar
    }
  }
  // bumpers, plates, lights, mirrors
  trim.set(0.6, 0.1);
  addBox(trim, 0, 0.25, -L / 2 - 0.02, W + 0.02, 0.26, 0.12, 0, new THREE.Color('#2a2b2d'));
  addBox(trim, 0, 0.25, L / 2 + 0.02, W + 0.02, 0.26, 0.12, 0, new THREE.Color('#2a2b2d'));
  trim.set(0.4, 0);
  addBox(trim, 0, 0.3, -L / 2 - 0.09, 0.52, 0.11, 0.02, 0, new THREE.Color('#f4f4f0'));
  addBox(trim, 0, 0.6, L / 2 + 0.01, 0.52, 0.11, 0.02, 0, new THREE.Color('#f2c818'));
  for (const s of [-1, 1]) {
    trim.set(0.15, 0.2, 5);
    addBox(trim, s * (hw - 0.22), van ? 0.85 : 0.68, -L / 2 - 0.005, 0.34, 0.12, 0.04, 0, new THREE.Color('#e9eef0'));
    trim.set(0.25, 0);
    addBox(trim, s * (hw - 0.15), van ? 0.95 : 0.72, L / 2 + 0.005, 0.2, van ? 0.35 : 0.16, 0.04, 0, new THREE.Color('#8e1114'));
    trim.set(0.5, 0.2);
    addBox(trim, s * (hw + 0.08), van ? 1.35 : 0.95, van ? -1.95 : -0.95, 0.14, 0.12, 0.1, 0, new THREE.Color('#202124'));
  }
  // wheels
  trim.set(0.85, 0);
  const wheelPos = [];
  for (const z of [-L / 2 + (van ? 0.85 : 0.75), L / 2 - (van ? 0.95 : 0.7)]) {
    for (const s of [-1, 1]) {
      wheelPos.push([s * (hw - 0.1), 0.31, z]);
      if (wheels) wheel(trim, s * (hw - 0.1), 0.31, z, 0.31, 0.21);
    }
  }
  return { paint, trim, L, W, wheelPos };
}

/** One wheel at the origin (axle along x) with a spoked hub, so you can see it turn. */
export function wheelModel() {
  const mb = new PB().set(0.85, 0);
  wheel(mb, 0, 0, 0, 0.31, 0.21, true);
  return mb;
}

/** Eight-cornered solid between a bottom quad and a top quad (both listed in the same order). */
function hexa(mb, bot, top, color) {
  const c = [0, 0, 0];
  for (const p of [...bot, ...top]) { c[0] += p[0] / 8; c[1] += p[1] / 8; c[2] += p[2] / 8; }
  const face = (a, b, cc, d) => {
    const m = [(a[0] + b[0] + cc[0] + d[0]) / 4 - c[0], (a[1] + b[1] + cc[1] + d[1]) / 4 - c[1], (a[2] + b[2] + cc[2] + d[2]) / 4 - c[2]];
    mb.quadToward(m, a, b, cc, d, color);
  };
  face(top[0], top[1], top[2], top[3]);
  for (let i = 0; i < 4; i++) face(bot[i], bot[(i + 1) % 4], top[(i + 1) % 4], top[i]);
}

function wheel(mb, x, y, z, r, w, spokes = false) {
  const tyre = new THREE.Color('#151516'), hubLight = new THREE.Color('#9ea2a6'), hubDark = new THREE.Color('#4a4d50');
  const seg = 10;
  for (let k = 0; k < seg; k++) {
    const hub = spokes && k % 2 ? hubDark : hubLight;
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
    const p = (a, s, rr = r) => [x + (s * w) / 2, y + Math.cos(a) * rr, z + Math.sin(a) * rr];
    mb.quadToward([0, Math.cos((a0 + a1) / 2), Math.sin((a0 + a1) / 2)], p(a0, -1), p(a1, -1), p(a1, 1), p(a0, 1), tyre);
    for (const s of [-1, 1]) {
      mb.triToward([s, 0, 0], [x + (s * w) / 2, y, z], p(a0, s), p(a1, s), tyre);
      mb.triToward([s, 0, 0], [x + (s * w) / 2 + s * 0.005, y, z], p(a0, s, r * 0.6).map((v, i) => (i === 0 ? v + s * 0.005 : v)), p(a1, s, r * 0.6).map((v, i) => (i === 0 ? v + s * 0.005 : v)), hub);
    }
  }
}

/** Wheelie bin facing -z (handles at the back). */
export function binModel() {
  const b = new PB();
  const w = new THREE.Color(1, 1, 1);
  b.set(0.55, 0);
  addBox(b, 0, 0.05, 0, 0.58, 0.95, 0.72, 0, w);
  addBox(b, 0, 1.0, -0.02, 0.62, 0.06, 0.8, 0, w);
  const t = new PB();
  t.set(0.8, 0);
  for (const s of [-1, 1]) wheel(t, s * 0.27, 0.1, 0.3, 0.1, 0.06);
  addBox(t, 0, 0.92, 0.38, 0.5, 0.04, 0.04, 0, new THREE.Color('#202020'));
  return { paint: b, trim: t };
}

/** BT-style wooden telegraph pole with a distribution point near the top. */
function poleModel() {
  const b = new PB();
  b.set(0.9, 0);
  const wood = new THREE.Color('#5a4838');
  tube(b, [0, 0, 0], [0, 8.6, 0], 0.13, wood, 8);
  tube(b, [0, 8.6, 0], [0, 8.75, 0], 0.11, wood, 8);
  b.set(0.6, 0);
  addBox(b, 0, 7.7, -0.16, 0.22, 0.32, 0.1, 0, new THREE.Color('#1f2022'));
  for (let i = 0; i < 6; i++) addBox(b, 0, 2.6 + i * 0.45, 0.12 * (i % 2 ? 1 : -1), 0.03, 0.03, 0.3, Math.PI / 2, new THREE.Color('#6c6f72'));
  addBox(b, 0, 3.0, -0.14, 0.12, 0.18, 0.02, 0, new THREE.Color('#d8d2a0')); // number plate
  return b;
}

function instanced(mb, mat, items, name, { color = null, shadow = true } = {}) {
  const mesh = new THREE.InstancedMesh(mb.build(), mat, items.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  items.forEach((it, i) => {
    q.setFromAxisAngle(up, it.rot);
    mesh.setMatrixAt(i, m.compose(p.set(it.x, 0, it.z), q, one));
    if (color) mesh.setColorAt(i, c.set(it.color));
  });
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.name = name;
  mesh.computeBoundingSphere();
  return mesh;
}

/* ------------------------------------------------------------- conservatories */

export const CONSERVATORY_SHARE = 0.12;

/**
 * Is there room for a conservatory w wide and dep deep at distance a along a back wall? Clear of
 * buildings (an L-shaped house's wing), roads, hand-placed landmarks and every fence or wall.
 * P(t, v) maps (along the wall, out from it) to world x, z.
 */
export function conservatoryFits(collision, roadIndex, kept, P, g, a, w, dep) {
  const t0 = a - w / 2 - 0.15, t1 = a + w / 2 + 0.15, v0 = 0.1, v1 = dep + 0.25;
  if (t0 < 0.2 || t1 > g.l - 0.2) return false;
  for (let i = 0; i <= 3; i++) for (let j = 0; j <= 3; j++) {
    const [x, z] = P(t0 + ((t1 - t0) * i) / 3, v0 + ((v1 - v0) * j) / 3);
    if (collision.insideBuilding(x, z) || roadIndex.isNear(x, z, 0.4) || kept(x, z)) return false;
  }
  const [cx, cz] = P(a, dep / 2);
  let hit = false;
  collision.eachSegment(cx, cz, w / 2 + dep + 1, (s) => {
    if (hit) return;
    // the segment in the wall's frame, clipped against the footprint (Liang–Barsky)
    const L = (x, z) => [(x - g.px) * g.ux + (z - g.pz) * g.uz, (x - g.px) * g.ox + (z - g.pz) * g.oz];
    const [pa, pv] = L(s.ax, s.az), [qa, qv] = L(s.bx, s.bz);
    let lo = 0, hi = 1;
    for (const [p, q] of [[-(qa - pa), pa - t0], [qa - pa, t1 - pa], [-(qv - pv), pv - v0], [qv - pv, v1 - pv]]) {
      if (Math.abs(p) < 1e-9) { if (q < 0) { lo = 2; break; } continue; }
      const t = q / p;
      if (p < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t);
    }
    if (lo <= hi) hit = true;
  });
  return !hit;
}

const UPVC = new THREE.Color('#f1f1ec'), GLASS = new THREE.Color('#3b4950'), ROOF_SHEET = new THREE.Color('#d8dcd8'), ROOF_UNDER = new THREE.Color('#b9bdb9');
const _wall = new THREE.Color();

/**
 * A lean-to uPVC conservatory against a back wall: a dwarf wall in the house's brick (or render),
 * glazed sides and front between white frames, and a polycarbonate roof sloping down from the house.
 */
export function addConservatory(mb, P, g, a, w, dep, wallHex, r) {
  const rot = Math.atan2(-g.uz, g.ux); // addBox: local x along the wall, local z out from it
  const box = (t, y, v, bw, bh, bd, col) => { const [x, z] = P(t, v); addBox(mb, x, y, z, bw, bh, bd, rot, col); };
  const V = (t, y, v) => { const [x, z] = P(t, v); return [x, y, z]; };
  const out = [g.ox, 0, g.oz], hw = w / 2, DW = 0.6, EH = 2.2 + r() * 0.15, RH = EH + 0.35 + dep * 0.12;
  _wall.set(wallHex ?? '#a8847c');
  // dwarf wall and its white sill
  mb.set(0.9, 0);
  box(a, 0, dep - 0.1, w, DW, 0.2, _wall);
  for (const sgn of [-1, 1]) box(a + sgn * (hw - 0.1), 0, (dep - 0.2) / 2, 0.2, DW, dep - 0.2, _wall);
  mb.set(0.5, 0);
  box(a, DW, dep - 0.1, w + 0.04, 0.05, 0.26, UPVC);
  for (const sgn of [-1, 1]) box(a + sgn * (hw - 0.1), DW, (dep - 0.2) / 2, 0.26, 0.05, dep - 0.2, UPVC);
  // glass: front and sides up to the eaves, and the triangles under the sloping roof at the sides
  mb.set(0.1, 0.4);
  const gy = DW + 0.05;
  mb.quadToward(out, V(a - hw, gy, dep - 0.08), V(a + hw, gy, dep - 0.08), V(a + hw, EH, dep - 0.08), V(a - hw, EH, dep - 0.08), GLASS);
  for (const sgn of [-1, 1]) {
    const t = a + sgn * (hw - 0.08), n = [g.ux * sgn, 0, g.uz * sgn];
    mb.quadToward(n, V(t, gy, 0.02), V(t, gy, dep - 0.08), V(t, EH, dep - 0.08), V(t, EH, 0.02), GLASS);
    mb.triToward(n, V(t, EH, 0.02), V(t, EH, dep - 0.08), V(t, RH - 0.05, 0.02), GLASS);
  }
  // frames: corner posts and mullions about every 0.75 m, a head rail at the eaves
  mb.set(0.5, 0);
  const ph = EH - gy;
  // (flat strips just proud of the glass: the glass is opaque, so their other faces never show)
  const strip = (t, v, n, along) => {
    const q = (dt, y) => V(t + along[0] * dt + n[0] * 0.012, y, v + along[1] * dt + n[1] * 0.012);
    mb.quadToward([n[0] * g.ux + n[1] * g.ox, 0, n[0] * g.uz + n[1] * g.oz], q(-0.04, gy), q(0.04, gy), q(0.04, EH), q(-0.04, EH), UPVC);
  };
  const nf = Math.max(2, Math.round(w / 0.75));
  for (let i = 0; i <= nf; i++) strip(a - hw + 0.04 + ((w - 0.08) * i) / nf, dep - 0.08, [0, 1], [1, 0]);
  const ns = Math.max(2, Math.round(dep / 0.75));
  for (const sgn of [-1, 1]) for (let i = 0; i <= ns; i++) strip(a + sgn * (hw - 0.08), 0.06 + ((dep - 0.18) * i) / ns, [sgn, 0], [0, 1]);
  box(a, EH - 0.06, dep - 0.08, w + 0.06, 0.12, 0.1, UPVC);
  for (const sgn of [-1, 1]) box(a + sgn * (hw - 0.08), EH - 0.06, (dep - 0.08) / 2, 0.1, 0.12, dep - 0.08, UPVC);
  // roof: sheet on top, paler underside, glazing bars, a flashing against the house and a gutter
  mb.set(0.45, 0);
  const ov = 0.1, y0 = RH, y1 = EH + 0.04;
  const R = (t, v) => V(t, y0 + ((y1 - y0) * v) / (dep + ov), v);
  mb.quadToward([0, 1, 0], R(a - hw - 0.04, 0), R(a + hw + 0.04, 0), R(a + hw + 0.04, dep + ov), R(a - hw - 0.04, dep + ov), ROOF_SHEET);
  mb.quadToward([0, -1, 0], R(a - hw - 0.04, 0), R(a + hw + 0.04, 0), R(a + hw + 0.04, dep + ov), R(a - hw - 0.04, dep + ov), ROOF_UNDER);
  for (let i = 0; i <= nf; i++) {
    const t = a - hw + ((w) * i) / nf, lift = [0, 0.03, 0];
    const p = (tt, v) => { const q = R(tt, v); return [q[0], q[1] + lift[1], q[2]]; };
    mb.quadToward([0, 1, 0], p(t - 0.03, 0), p(t + 0.03, 0), p(t + 0.03, dep + ov), p(t - 0.03, dep + ov), UPVC);
  }
  box(a, RH - 0.02, 0.06, w + 0.12, 0.1, 0.12, UPVC);
  box(a, EH - 0.04, dep + ov, w + 0.12, 0.1, 0.12, UPVC);
}

/* ------------------------------------------------------------- the estate */

function strHash(id) {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 2147483000;
}

const HOUSE_KINDS = new Set(['house', 'semidetached_house', 'detached', 'terrace', 'residential', 'yes', 'bungalow']);
const OPEN_KINDS = new Set(['park', 'pitch', 'playground', 'grass', 'recreation_ground', 'wood', 'scrub', 'cemetery', 'school', 'allotments']);

/**
 * @param {object} f        parsed OSM features (buildings already carry .front/.ring/.style from buildBuildings)
 * @param {object} ctx      { roadIndex, collision, hardMask, textures, uniforms }
 * @returns {{ meshes: THREE.Object3D[], hedges: object[], colliders: {x,z,r}[] }}
 */
export function buildEstate(f, { roadIndex, collision, hardMask, textures, uniforms, bounds, keepOut = null, extraFences = [] }) {
  // keepOut: cells taken by hand-placed landmarks (gates, hedges, fences) – nothing generated there
  const kept = (x, z) => !!keepOut?.test(x, z);
  const kit = new FenceKit({ roadIndex, collision, blocked: kept });
  const drives = new MeshBuilder(), paths = new MeshBuilder();
  const cars = [], vans = [], bins = [], poles = [], colliders = [];
  const openAreas = f.areas.filter((a) => OPEN_KINDS.has(a.kind) && a.area > 150);
  const inOpen = areaTest(openAreas);
  const parkAreas = openAreas.filter((a) => a.kind !== 'grass');
  const inPark = areaTest(parkAreas);
  const inBounds = (x, z) => x > bounds.minX + 2 && x < bounds.maxX - 2 && z > bounds.minZ + 2 && z < bounds.maxZ - 2;
  const carriage = (r) => r.kind === 'minor' || r.kind === 'major' || r.kind === 'service';
  const houses = [], gardens = [];

  const ground = (mb, cx, cz, ux, uz, hl, hw, y = 0.03) => {
    // flat quad on the ground; uv = (metres along, 0..1 across) for the surface shader
    const vx = -uz, vz = ux;
    const P = (a, b) => [cx + ux * a + vx * b, y, cz + uz * a + vz * b];
    const p0 = P(-hl, -hw), p1 = P(hl, -hw), p2 = P(hl, hw), p3 = P(-hl, hw);
    mb.quadToward([0, 1, 0], [...p0, 0, 0], [...p1, hl * 2, 0], [...p2, hl * 2, 1], [...p3, 0, 1]);
    hardMask?.rect(cx, cz, ux, uz, hl, hw);
  };

  // Is the far side of a fence public (park, playing field, footpath)? Those get concrete panels.
  const publicSide = (x, z) => inOpen(x, z) || !!roadIndex.nearest(x, z, 3);
  const binColours = ['#2f5fa6', '#3b3e42', '#2e6b3c', '#6a4a2e'];

  for (const b of f.buildings) {
    if (b.style !== 'house' || !HOUSE_KINDS.has(b.kind) || !b.front || b.area < 30 || b.area > 700 || b.override?.flats) continue;
    const rnd = mulberry32(strHash(b.id) + 13);
    const { ax, az, bx, bz, len, nx, nz, bays, doorBay } = b.front;
    if (len < 3.5) continue;
    const homes = b.front.homes || 1;
    const doors = b.front.doors?.length === homes ? b.front.doors : [((doorBay + 0.5) / bays) * len];
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (!inBounds(mx, mz)) continue;

    // --- how deep is the front garden? walk out to the back of the pavement
    // (houses facing a green or footpath rather than a street still get a front garden)
    let depth = 0, hit = false;
    for (let d = 1; d <= 16 && !hit; d += 0.5) {
      const px = mx + nx * d, pz = mz + nz * d;
      const near = roadIndex.nearest(px, pz, 4);
      if (near) {
        const r = near.road;
        const edge = carriage(r) ? (() => { const sw = sidewalks(r); return (sw.left || sw.right ? Math.max(sw.left, sw.right) + (sw.verge || 0) : 0) + 0.15; })() : 0.4;
        if (near.distance <= edge) { depth = d; hit = true; break; }
      }
      if (collision.insideBuilding(px, pz)) { depth = d >= 6 ? d / 2 - 0.2 : 0; hit = true; break; }
      if (inPark(px, pz)) { depth = d - 0.3; hit = true; break; }
    }
    if (!hit) depth = 5.5;
    houses.push({ b, mx, mz, nx, nz, dx, dz, len, depth });
    const plotW = len / homes;

    if (depth >= 2.6) {
      const D = depth - 0.2;
      const fx = (t) => [ax + dx * t + nx * D, az + dz * t + nz * D];
      // one front garden per home: terraces get a row of plots, each with its own boundary, gate and bins
      for (let k = 0; k < homes; k++) {
        const T0 = k * plotW, T1 = T0 + plotW;
        const doorT = Math.min(Math.max(doors[k], T0 + 0.6), T1 - 0.6);
        const brickTint = ['#c49488', '#bf9288', '#cc998c', '#b6897e'][Math.floor(rnd() * 4)];
        // driveway at the end of the plot away from the door, if it is wide enough
        const hasDrive = plotW >= 5.2 && rnd() < (homes > 1 ? 0.55 : 0.7);
        const driveT = doorT < T0 + plotW / 2 ? T1 - 1.55 : T0 + 1.55;
        const gaps = [[doorT - 0.55, doorT + 0.55]];
        if (hasDrive) gaps.push([driveT - 1.45, driveT + 1.45]);
        const r = rnd();
        const type = r < 0.3 ? 'wall' : r < 0.48 ? 'wallrail' : r < 0.78 ? 'hedge' : r < 0.85 ? 'picket' : r < 0.91 ? 'railing' : 'open';
        if (type !== 'open') {
          // front boundary, with gaps for the gate and the drive
          let t = T0;
          const spans = [];
          for (const [g0, g1] of gaps.sort((p, q) => p[0] - q[0])) {
            if (g0 - t > 0.3) spans.push([t, g0]);
            t = Math.max(t, g1);
          }
          if (T1 - t > 0.3) spans.push([t, T1]);
          for (const [t0, t1] of spans) {
            const [x0, z0] = fx(t0), [x1, z1] = fx(t1);
            kit.run(x0, z0, x1, z1, type, { tint: type === 'railing' ? '#1e2022' : type.startsWith('wall') ? brickTint : null, h: type === 'hedge' ? 0.9 : null, dedupe: false });
          }
          // side boundaries between neighbouring front gardens (shared, so de-duplicated)
          const sideType = type === 'hedge' ? 'hedge' : type === 'railing' ? 'railing' : rnd() < 0.3 ? 'picket' : 'wall';
          for (const t0 of [T0, T1]) {
            const [x1, z1] = fx(t0);
            kit.run(ax + dx * t0 + nx * 0.2, az + dz * t0 + nz * 0.2, x1, z1, sideType, { tint: sideType === 'railing' ? '#1e2022' : sideType === 'wall' ? brickTint : null, h: sideType === 'hedge' ? 0.9 : null });
          }
        }
        // slab path from the gate to the door
        ground(paths, ax + dx * doorT + nx * (D / 2), az + dz * doorT + nz * (D / 2), nx, nz, D / 2, 0.5, 0.028);
        if (hasDrive || type === 'open') {
          const wide = type === 'open' && !hasDrive;
          const dw = wide ? plotW / 2 - 0.2 : 1.4;
          const dt = wide ? T0 + plotW / 2 : driveT;
          const cx = ax + dx * dt + nx * (D / 2), cz = az + dz * dt + nz * (D / 2);
          ground(drives, cx, cz, nx, nz, D / 2 + 0.1, dw, 0.03);
          if (D >= 4.6 && rnd() < 0.72) {
            const van = rnd() < 0.12;
            const along = Math.max(Math.min(D / 2, D - (van ? 2.7 : 2.15)), van ? 2.7 : 2.15);
            const facing = rnd() < 0.6 ? 1 : -1; // nose in or nose out
            const car = { x: ax + dx * dt + nx * along, z: az + dz * dt + nz * along, rot: Math.atan2(nx * facing, nz * facing), color: CAR_COLOURS[Math.floor(rnd() * CAR_COLOURS.length)] };
            if (!kept(car.x, car.z)) (van ? vans : cars).push(car);
          }
        }
        // wheelie bins against the house, beside the door
        const nb = 1 + Math.floor(rnd() * 3);
        const side = doorT < T0 + plotW / 2 ? 1 : -1;
        for (let j = 0; j < nb; j++) {
          const t0 = Math.min(T1 - 0.45, Math.max(T0 + 0.45, doorT + side * (1.1 + j * 0.7)));
          if (!kept(ax + dx * t0 + nx * 0.55, az + dz * t0 + nz * 0.55)) bins.push({ x: ax + dx * t0 + nx * 0.55, z: az + dz * t0 + nz * 0.55, rot: Math.atan2(nx, nz) + Math.PI + (rnd() - 0.5) * 0.3, color: binColours[Math.floor(rnd() * 4)] });
        }
      }
    }

    // --- back garden: fence it off up to ~11 m behind the house
    const ring = b.ring;
    let rear = null, worst = 0.3;
    for (let i = 0; i < ring.length; i++) {
      const [px, pz] = ring[i], [qx, qz] = ring[(i + 1) % ring.length];
      const l = Math.hypot(qx - px, qz - pz);
      if (l < 2.5) continue;
      const ox = -(qz - pz) / l, oz = (qx - px) / l;
      const s = -(ox * nx + oz * nz);
      if (s > worst) { worst = s; rear = { px, pz, qx, qz, l, ox, oz }; }
    }
    if (rear) {
      const rmx = (rear.px + rear.qx) / 2, rmz = (rear.pz + rear.qz) / 2;
      // Gardens backing onto the park run all the way to its edge (the mapped park boundary is
      // the line of rear-garden fences, up to ~30 m behind the terraces on the north side);
      // other gardens stop at ~11.5 m, halfway to a facing house, or at a road or path.
      let D = 11.5, toPark = false;
      for (let d = 1; d <= 34; d += 0.5) {
        const px = rmx + rear.ox * d, pz = rmz + rear.oz * d;
        if (d > 12 ? inPark(px, pz) : inOpen(px, pz)) { D = d - 0.3; toPark = true; break; }
        if (d > 12) {
          if (collision.insideBuilding(px, pz) || roadIndex.isNear(px, pz, 0.6)) break; // keep 11.5
          continue;
        }
        if (collision.insideBuilding(px, pz)) { D = Math.max(2.5, d / 2 - 0.1); break; } // back-to-back: meet halfway
        if (roadIndex.isNear(px, pz, 0.6)) { D = d - 0.8; break; }
      }
      if (D >= 2.5) {
        // rear plot divisions: project each front division onto the rear edge
        const ux = (rear.qx - rear.px) / rear.l, uz = (rear.qz - rear.pz) / rear.l;
        const ts = [0, rear.l];
        for (let k = 0; k <= homes; k++) {
          const s = (ax + dx * k * plotW - rear.px) * ux + (az + dz * k * plotW - rear.pz) * uz;
          ts.push(Math.min(rear.l, Math.max(0, s)));
        }
        const at = [...new Set(ts.map((t) => Math.round(t * 100) / 100))].sort((p, q) => p - q).filter((t, k, a) => !k || t - a[k - 1] > 0.4);
        // each one ends at the park's edge, which needn't run square to the houses
        const deep = (t) => {
          for (let d = 1; toPark && d <= D + 8; d += 0.25) if (inOpen(rear.px + ux * t + rear.ox * d, rear.pz + uz * t + rear.oz * d)) return Math.max(2.5, D - 8, d - 0.3);
          return D;
        };
        gardens.push({ id: b.id, wall: b.wallHex, px: rear.px, pz: rear.pz, ux, uz, ox: rear.ox, oz: rear.oz, l: rear.l, at: at.map((t) => [t, deep(t)]), rnd });
      }
    }
  }

  // --- back garden fences, once every plot is known (gardens.js: overlapping ones share the ground)
  findNeighbours(gardens);
  // (one fence between neighbours whose plots don't quite line up, not two a hand's width apart)
  const alongside = (x, z, ux, uz) => {
    let hit = false;
    collision.eachSegment(x, z, 0.8, (s) => {
      if (hit || !BACK_FENCES.has(s.kind)) return;
      const ex = s.bx - s.ax, ez = s.bz - s.az, l = Math.hypot(ex, ez), t = ((x - s.ax) * ex + (z - s.az) * ez) / l;
      hit = t > 0 && t < l && Math.abs(ex * uz - ez * ux) / l < 0.2 && Math.abs((x - s.ax) * ez - (z - s.az) * ex) / l < 0.75;
    });
    return hit;
  };
  const ends = [];
  const back = (g, x0, z0, x1, z1, type, other = null) => {
    const l = Math.hypot(x1 - x0, z1 - z0) || 1, ux = (x1 - x0) / l, uz = (z1 - z0) / l;
    const keep = (x, z) => !taken(g, x, z, other) && !inPark(x, z) && !alongside(x, z, ux, uz);
    for (const [a, b, c, d] of kit.run(x0, z0, x1, z1, type, { keep })) ends.push([a, b, type], [c, d, type]);
  };
  for (const g of gardens) {
    const { rnd, ox, oz, ux, uz } = g;
    const P = (a, d) => [g.px + ux * a + ox * d, g.pz + uz * a + oz * d];
    // fences facing the park or a footpath are council concrete panels; between gardens, timber lap
    const typeFor = (x0, z0, x1, z1, nx, nz) => {
      const cx = (x0 + x1) / 2 + nx * 1.5, cz = (z0 + z1) / 2 + nz * 1.5;
      return publicSide(cx, cz) ? (rnd() < 0.85 ? 'concrete' : 'mesh') : rnd() < 0.85 ? 'lap' : 'concrete';
    };
    // the far end: one straight run, or stepping along the park's edge
    const line = g.at.every((q) => Math.abs(q[1] - g.at[0][1]) < 0.05) ? [g.at[0], g.at.at(-1)] : g.at;
    const [ea, ed] = line[0], [fa, fd] = line.at(-1), rearType = typeFor(...P(ea, ed), ...P(fa, fd), ox, oz);
    for (let k = 1; k < line.length; k++) back(g, ...P(...line[k - 1]), ...P(...line[k]), rearType);
    g.at.forEach(([a, d], k) => {
      // outer sides face away along the row; inner ones divide neighbours
      const outer = k === 0 ? -1 : k === g.at.length - 1 ? 1 : 0, p = P(a, 0.1), q = P(a, d);
      back(g, ...p, ...q, outer ? typeFor(...p, ...q, ux * outer, uz * outer) : rnd() < 0.85 ? 'lap' : 'concrete');
    });
  }
  for (const g of gardens) for (const o of g.near) {
    if (gardens.indexOf(o) < gardens.indexOf(g)) continue;
    const m = meeting(g, o);
    if (m) back(g, ...m, 'lap', o);
  }
  // an end that stops just short of the next fence or wall: a last short panel
  for (const [x, z, type] of ends) {
    let best = null, bd = 1.4;
    collision.eachSegment(x, z, bd, (s) => {
      if (s.h < 0.9 || s.y0 > 0) return;
      const own = Math.min(Math.hypot(s.ax - x, s.az - z), Math.hypot(s.bx - x, s.bz - z)) < 1e-6;
      if (own) return;
      const q = nearestOn(s, x, z), d = Math.hypot(q[0] - x, q[1] - z);
      if (d < bd) { bd = d; best = q; }
    });
    if (best && bd > 0.15) kit.run(x, z, ...best, type, { clearance: 0.1, short: true });
  }

  // --- conservatories on the back of about one home in eight (EPC register for the estate, 651
  // certificates, Dec 2026: 12% of homes have one). Placed after the fences, so they sit inside
  // their own plot, and added to the collision as small buildings so trees, dens and players keep out.
  const cons = new PB();
  let nCons = 0, nPlots = 0;
  for (const g of gardens) {
    nPlots += g.at.length - 1;
    for (let k = 0; k + 1 < g.at.length; k++) {
      const [a0, d0] = g.at[k], [a1, d1] = g.at[k + 1];
      const r = mulberry32((strHash(g.id) ^ 0xc0a5) + k * 7919); // own seed: no other choice shifts
      const pick = r(), dep = 2.4 + r() * 0.9, side = r() * 2 - 1;
      if (pick >= CONSERVATORY_SHARE) continue;
      const pw = a1 - a0, w = Math.min(3.9, pw - 1.3);
      if (w < 2.4 || Math.min(d0, d1) < dep + 3) continue;
      const a = (a0 + a1) / 2 + side * Math.max(0, (pw - w) / 2 - 0.65);
      const P = (t, v) => [g.px + g.ux * t + g.ox * v, g.pz + g.uz * t + g.oz * v];
      if (!conservatoryFits(collision, roadIndex, kept, P, g, a, w, dep)) continue;
      addConservatory(cons, P, g, a, w, dep, g.wall, r);
      collision.addPolygon([[P(a - w / 2, 0.02), P(a + w / 2, 0.02), P(a + w / 2, dep), P(a - w / 2, dep)]], 3.3);
      nCons++;
    }
  }

  const kerbCars = [];
  for (const road of f.roads) {
    if (road.kind !== 'minor' || road.highway === 'service') continue;
    const rnd = mulberry32(strHash(road.id) + 101);
    let acc = 0;
    for (let i = 0; i < road.points.length - 1; i++) {
      const [ax, az] = road.points[i], [bx, bz] = road.points[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let t = 5 - (acc % 6.5); t < len; t += 6.5) {
        if (rnd() > 0.2) continue;
        const s = rnd() < 0.5 ? 1 : -1;
        const off = road.width / 2 - 1.0;
        const x = ax + dx * t + dz * off * s, z = az + dz * t - dx * off * s;
        if (!inBounds(x, z)) continue;
        // keep clear of junctions and turning heads
        const other = roadIndex.nearest(x, z, 9, (r) => r !== road && r.kind !== 'path' && r.kind !== 'dirt');
        if (other) continue;
        if (kerbCars.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < 30)) continue;
        const van = rnd() < 0.14;
        const dir = s > 0 ? 1 : -1; // drive on the left: cars face the way traffic flows on their side
        const c = { x, z, rot: Math.atan2(-dx * dir, -dz * dir), color: van && rnd() < 0.7 ? '#f0f0ec' : CAR_COLOURS[Math.floor(rnd() * CAR_COLOURS.length)] };
        kerbCars.push(c);
        (van ? vans : cars).push(c);
      }
      acc += len;
    }
  }
  // every parked car and van can be taken and driven (src/game/Vehicles.js): keep its colliders
  const vehicles = [];
  for (const c of [...cars, ...vans]) {
    const van = vans.includes(c);
    const L = van ? 1.5 : 1.2;
    const fx = -Math.sin(c.rot), fz = -Math.cos(c.rot);
    const cols = [{ x: c.x + fx * L, z: c.z + fz * L, r: 0.95 }, { x: c.x - fx * L, z: c.z - fz * L, r: 0.95 }, { x: c.x, z: c.z, r: 0.95 }];
    colliders.push(...cols);
    vehicles.push({ x: c.x, z: c.z, rot: c.rot, color: c.color, van, colliders: cols });
  }
  for (const bn of bins) colliders.push(bn.collider = { x: bn.x, z: bn.z, r: 0.33 }); // (cars knock them over: Vehicles.js)

  // --- telegraph poles every ~38 m on one side of each residential street, wired to the houses
  const wires = [];
  for (const road of f.roads) {
    if (road.kind !== 'minor') continue;
    const sw = sidewalks(road);
    const side = sw.right ? -1 : 1;
    const off = road.width / 2 + 0.3 + (sw.verge || 0) + Math.max(sw.left, sw.right) - 0.35;
    let acc = 0, next = 14, prev = null;
    for (let i = 0; i < road.points.length - 1; i++) {
      const [ax, az] = road.points[i], [bx, bz] = road.points[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      while (next <= acc + len) {
        const t = next - acc;
        next += 38;
        const x = ax + dx * t + dz * off * side, z = az + dz * t - dx * off * side;
        if (!inBounds(x, z) || collision.insideBuilding(x, z) || poles.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 400)) { prev = null; continue; }
        // not out in a turning head (those are paved discs around the end of the road)
        if ((f.turningCircles || []).some((tc) => Math.hypot(tc.x - x, tc.z - z) < 11)) { prev = null; continue; }
        const other = roadIndex.nearest(x, z, 3, (r) => r !== road && r.kind !== 'path');
        if (other && other.distance < 1) { prev = null; continue; }
        const pole = { x, z, rot: Math.atan2(dz * side, -dx * side) };
        poles.push(pole);
        if (prev && Math.hypot(prev.x - x, prev.z - z) < 60) wires.push([prev.x, 8.4, prev.z, x, 8.4, z]);
        prev = pole;
      }
      acc += len;
    }
  }
  // drop wires: each house to its nearest pole (within reach), fixed under the eaves
  for (const h of houses) {
    let best = null, bd = 30 * 30;
    for (const p of poles) {
      const d = (p.x - h.mx) ** 2 + (p.z - h.mz) ** 2;
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) continue;
    const { ax, az } = h.b.front;
    const ex = ax + h.dx * 0.4 + h.nx * 0.05, ez = az + h.dz * 0.4 + h.nz * 0.05;
    wires.push([best.x, 7.9, best.z, ex, Math.max(3.5, (h.b.H || 5.6) - 0.35), ez]);
  }
  for (const p of poles) colliders.push({ x: p.x, z: p.z, r: 0.16 });

  // --- meshes
  // hand-placed runs (location.config.json "fences"): e.g. closing gaps between back gardens
  for (const { points, type = 'concrete', h = null } of extraFences) {
    for (let i = 0; i < points.length - 1; i++) kit.run(...points[i], ...points[i + 1], FENCE[type] ? type : 'concrete', { h, dedupe: false, clearance: 0 });
  }
  const meshes = kit.meshes(textures);
  const body = propMaterial(uniforms);
  const paintMat = propMaterial(uniforms);
  if (drives.pos.length) {
    // over the kerb (a dropped kerb at the crossing) and over the garden path that runs onto it; under
    // slabbed footways and the roads (src/world/roads.js orders)
    const m = new THREE.Mesh(drives.build(), surfaceMaterial({ textures, tex: 'pavement', color: '#c4b1a2', scale: 1.6, order: 2.5, edge: 'pavement' }));
    m.receiveShadow = true; m.name = 'driveways';
    meshes.push(m);
  }
  if (paths.pos.length) {
    // under the kerb and the drive it meets (orders 0.5 apart, or where they overlap they flicker)
    const m = new THREE.Mesh(paths.build(), surfaceMaterial({ textures, tex: 'slabs', color: '#d3cfc7', scale: 1.8, order: 1.5, edge: 'pavement' }));
    m.receiveShadow = true; m.name = 'garden-paths';
    meshes.push(m);
  }
  if (!cons.empty) {
    const m = new THREE.Mesh(cons.build(), body);
    m.castShadow = m.receiveShadow = true; m.name = 'conservatories';
    meshes.push(m);
  }
  for (const [list, van] of [[cars, false], [vans, true]]) {
    if (!list.length) continue;
    const model = carModel(van);
    meshes.push(instanced(model.paint, paintMat, list, van ? 'vans-body' : 'cars-body', { color: true }));
    meshes.push(instanced(model.trim, body, list, van ? 'vans-trim' : 'cars-trim'));
  }
  if (bins.length) {
    const bm = binModel();
    meshes.push(instanced(bm.paint, paintMat, bins, 'wheelie-bins', { color: true }));
    meshes.push(instanced(bm.trim, body, bins, 'wheelie-bin-wheels', { shadow: false }));
  }
  if (poles.length) meshes.push(instanced(poleModel(), body, poles, 'telegraph-poles'));
  if (wires.length) {
    const pts = [];
    for (const [x0, y0, z0, x1, y1, z1] of wires) {
      const n = 10, span = Math.hypot(x1 - x0, z1 - z0), sag = 0.015 * span + 0.1;
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        const P = (t) => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - sag * 4 * t * (1 - t), z0 + (z1 - z0) * t];
        pts.push(...P(t0), ...P(t1));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#16181a', transparent: true, opacity: 0.85 }));
    lines.name = 'overhead-wires';
    meshes.push(lines);
  }
  return { meshes, hedges: kit.hedges, colliders, vehicles, bins, stats: { houses: houses.length, cars: cars.length, vans: vans.length, bins: bins.length, poles: poles.length, conservatories: nCons, backGardens: nPlots } };
}
