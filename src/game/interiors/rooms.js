import * as THREE from 'three';
import { PB, lathe } from '../../world/props.js';
import { addBox, mulberry32, canvasTexture } from '../../world/geometryUtils.js';
import { CollisionWorld } from '../../world/collision.js';

/**
 * The hand-built interiors (Phase 5a): a corner shop, a chippy, a pub bar, and the front room
 * of a house (Bobs House, a fictional character's, on Dykin Road). Every
 * enterable building of a kind shares its room (one each, built at start-up and hidden), so
 * nothing loads or compiles when you walk in. Reference photos of these interiors don't exist,
 * so they're generic and original: a typical north-west corner shop, chippy and estate pub.
 *
 * Each room sits outside the map (x ≈ 600, past the ±560 m edge, inside the lobby server's
 * ±640 m limit) with its floor at y = 0, built in local coordinates: x across, +z towards the
 * street door, -z the back wall. You arrive just inside the door facing in.
 *
 * Lighting: rooms use one material whose roughness, metalness and glow come per vertex (aRM,
 * like the street props), and the light from the ceiling lamps is baked into the vertex colours.
 * While you're inside, the street's sun is turned down and the sky fill turned warm and even
 * (Interiors.js), so no new lights (and no shader recompiles) are needed.
 */

export const ROOM_X = 600;
export const ROOM_Z = { shop: -40, takeaway: 0, pub: 40, house: 80 };

/** Collision for a room: its own walls and furniture; the camera also stays under the ceiling. */
class RoomCollision extends CollisionWorld {
  constructor(rect, ceiling) {
    super(8);
    this.rect = rect;
    this.ceiling = ceiling;
    this.bounds = rect;
  }

  blocksCamera(x, y, z, pad = 0.3, minR = 0) {
    const r = this.rect;
    if (x < r.minX + pad || x > r.maxX - pad || z < r.minZ + pad || z > r.maxZ - pad || y > this.ceiling - pad) return true;
    return super.blocksCamera(x, y, z, pad, minR);
  }
}

let material = null;
/** One shared material for every room: per-vertex roughness / metalness / glow (aRM.z). */
function roomMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRM; varying vec3 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRM;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vRM.z;');
  };
  material.customProgramCacheKey = () => 'interior-v1';
  return material;
}

const C = (hex) => new THREE.Color(hex);

/** Geometry + collision helpers for one room, in its local coordinates. */
class RoomKit {
  constructor(kind, W, D, H) {
    Object.assign(this, { kind, W, D, H });
    this.ox = ROOM_X;
    this.oz = ROOM_Z[kind];
    this.mb = new PB();
    this.lamps = []; // [x, y, z, strength, colour] baked into vertex colours
    this.collision = new RoomCollision({ minX: this.ox - W / 2, maxX: this.ox + W / 2, minZ: this.oz - D / 2, maxZ: this.oz + D / 2 }, H);
    const c = this.collision, x0 = this.ox - W / 2, x1 = this.ox + W / 2, z0 = this.oz - D / 2, z1 = this.oz + D / 2;
    for (const [ax, az, bx, bz] of [[x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0]]) c.addSegment(ax, az, bx, bz, { h: H + 1 });
    this.extras = []; // textured meshes (signs, menu boards, carpet)
  }

  set(rough, metal = 0, glow = 0) {
    this.mb.set(rough, metal, glow);
    return this;
  }

  /** Box with its base at y (no bottom face), optional rotation about y. */
  box(x, y, z, w, h, d, col, rot = 0) {
    addBox(this.mb, x, y, z, w, h, d, rot, typeof col === 'string' ? C(col) : col);
  }

  /** Something you can't walk through: an axis-aligned rectangle, h tall (the camera passes over lower ones). */
  solid(x, z, w, d, h) {
    const X = this.ox + x, Z = this.oz + z, hw = w / 2, hd = d / 2;
    this.collision.addPolygon([[[X - hw, Z - hd], [X + hw, Z - hd], [X + hw, Z + hd], [X - hw, Z + hd]]], h);
  }

  post(x, z, r, h = 1) {
    this.collision.addCircle(this.ox + x, this.oz + z, r, h);
  }

  /** A subdivided flat panel (so baked light can vary across it): corner p, edge vectors u, v; colour per cell. */
  panel(p, u, v, nu, nv, colFn, hint) {
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const P = (a, b) => [p[0] + u[0] * a + v[0] * b, p[1] + u[1] * a + v[1] * b, p[2] + u[2] * a + v[2] * b];
        const a0 = i / nu, a1 = (i + 1) / nu, b0 = j / nv, b1 = (j + 1) / nv;
        const col = colFn(i, j);
        this.mb.quadToward(hint, P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1), typeof col === 'string' ? C(col) : col);
      }
    }
  }

  /** Floor, walls and ceiling of the box room. wallCol(y, wall) picks the wall colour by height. */
  shell({ floor, wall, ceiling = '#ece8df', cell = 0.5, skirting = '#3a3632' }) {
    const { W, D, H } = this, hw = W / 2, hd = D / 2;
    this.set(0.75);
    const nu = Math.round(W / cell), nv = Math.round(D / cell);
    if (floor) this.panel([-hw, 0, -hd], [W, 0, 0], [0, 0, D], nu, nv, floor, [0, 1, 0]);
    this.set(0.9);
    this.panel([-hw, H, -hd], [W, 0, 0], [0, 0, D], Math.round(W / 1), Math.round(D / 1), () => ceiling, [0, -1, 0]);
    const rows = Math.round(H / 0.25);
    const walls = [
      { p: [-hw, 0, -hd], u: [W, 0, 0], n: [0, 0, 1], name: 'back' },
      { p: [hw, 0, hd], u: [-W, 0, 0], n: [0, 0, -1], name: 'front' },
      { p: [-hw, 0, hd], u: [0, 0, -D], n: [1, 0, 0], name: 'left' },
      { p: [hw, 0, -hd], u: [0, 0, D], n: [-1, 0, 0], name: 'right' },
    ];
    this.set(0.8);
    for (const w of walls) {
      const len = Math.hypot(w.u[0], w.u[2]);
      this.panel(w.p, w.u, [0, H, 0], Math.round(len / 0.6), rows, (i, j) => wall((j + 0.5) * (H / rows), w.name, i), w.n);
    }
    // skirting board
    this.set(0.5);
    for (const [x, z, ww, dd] of [[0, -hd + 0.01, W, 0.03], [0, hd - 0.01, W, 0.03], [-hw + 0.01, 0, 0.03, D], [hw - 0.01, 0, 0.03, D]]) this.box(x, 0, z, ww, 0.1, dd, skirting);
  }

  /** The street door, seen from inside: frame, a bright daylit pane and a mat. */
  door(x, { wood = null, glassH = 1.9 } = {}) {
    const z = this.D / 2 - 0.03;
    this.set(0.5, 0.2);
    this.box(x - 0.56, 0, z, 0.1, 2.25, 0.08, wood || '#2c2f33');
    this.box(x + 0.56, 0, z, 0.1, 2.25, 0.08, wood || '#2c2f33');
    this.box(x, 2.2, z, 1.22, 0.12, 0.08, wood || '#2c2f33');
    if (wood) {
      this.set(0.6);
      this.box(x, 0, z + 0.005, 1.02, 2.2, 0.03, wood);
      this.set(0.3, 0, 2.2);
      this.box(x, 1.25, z - 0.012, 0.6, 0.7, 0.01, '#f4e2bf'); // frosted glass panel, daylight behind
    } else {
      this.set(0.2, 0, 2.6);
      this.box(x, 0.12, z, 0.94, glassH, 0.02, '#e9f0f4'); // glazed door: daylight
      this.set(0.3, 0.8);
      this.box(x, 1.0, z - 0.04, 0.7, 0.04, 0.04, '#b8bec2');
    }
    this.set(0.95);
    this.box(x, 0, z - 0.75, 1.3, 0.015, 0.9, '#3a3d3f'); // door mat
    this.exit = { x, z: this.D / 2 - 0.8 };
    this.spawn = { x, z: this.D / 2 - 1.1, facing: 0 };
  }

  /** Daylight through a front window (emissive pane) with a sill. */
  window(x0, x1, y0, y1, { mullion = 1.2, frame = '#2c2f33', tint = '#e6eef2' } = {}) {
    const z = this.D / 2 - 0.02, w = x1 - x0, m = (x0 + x1) / 2;
    this.set(0.2, 0, 2.3);
    this.box(m, y0, z, w, y1 - y0, 0.02, tint);
    this.set(0.5, 0.2);
    const n = Math.max(1, Math.round(w / mullion));
    for (let k = 0; k <= n; k++) this.box(x0 + (w * k) / n, y0, z - 0.03, 0.07, y1 - y0, 0.05, frame);
    this.box(m, y0 - 0.06, z - 0.05, w + 0.1, 0.06, 0.16, frame);
    this.box(m, y1, z - 0.03, w + 0.1, 0.07, 0.05, frame);
  }

  /** Flat ceiling light panel (glows) + a lamp for baking. */
  lamp(x, z, w = 1.2, d = 0.6, strength = 1, col = '#fff6e6') {
    this.set(0.4, 0, 3.2);
    this.box(x, this.H - 0.04, z, w, 0.035, d, col);
    this.lamps.push([x, this.H - 0.3, z, strength, C(col)]);
  }

  /** Rows of small packets on a shelf from x0 to x1 (along x) or z0 to z1 (along z). */
  goods(rnd, { x, z, along, len, y, depth, h = 0.24, palette }) {
    let t = -len / 2 + 0.03;
    while (t < len / 2 - 0.08) {
      const w = 0.06 + rnd() * 0.12, hh = h * (0.55 + rnd() * 0.45);
      const col = palette[Math.floor(rnd() * palette.length)];
      this.set(0.55 + rnd() * 0.3);
      if (along === 'x') this.box(x + t + w / 2, y, z, w * 0.92, hh, depth * (0.7 + rnd() * 0.25), col);
      else this.box(x, y, z + t + w / 2, depth * (0.7 + rnd() * 0.25), hh, w * 0.92, col);
      t += w;
    }
  }

  /** A canvas-textured flat sign (lit a little so it reads in the room). */
  sign(px, draw, { x, y, z, w, h, face = 'back' }) {
    const canvas = document.createElement('canvas');
    canvas.width = px;
    canvas.height = Math.max(64, Math.round((px * h) / w));
    const ctx = canvas.getContext('2d');
    draw(ctx, canvas.width, canvas.height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.35 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    if (face === 'front') mesh.rotation.y = Math.PI;
    else if (face === 'left') mesh.rotation.y = Math.PI / 2;
    else if (face === 'right') mesh.rotation.y = -Math.PI / 2;
    this.extras.push(mesh);
    return { mesh, tex, redraw: (fn) => { fn(ctx, canvas.width, canvas.height); tex.needsUpdate = true; } };
  }

  /** Bakes the room's lamps into the vertex colours (diffuse falloff + a little contact darkening near the floor). */
  bake(ambient = 0.42) {
    const { pos, nor, col, rm } = this.mb;
    const L = this.lamps;
    for (let i = 0, v = 0; i < pos.length; i += 3, v++) {
      if (rm[v * 3 + 2] > 0.01) continue; // glowing parts stay as they are
      const x = pos[i], y = pos[i + 1], z = pos[i + 2], nx = nor[i], ny = nor[i + 1], nz = nor[i + 2];
      let r = ambient, g = ambient, b = ambient;
      for (const [lx, ly, lz, s, c] of L) {
        let dx = lx - x, dy = ly - y, dz = lz - z;
        const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2) || 1;
        dx /= d; dy /= d; dz /= d;
        const lam = Math.max(0, nx * dx + ny * dy + nz * dz) * 0.75 + 0.25; // soft wrap: rooms bounce a lot
        const k = (s * lam * 2.2) / (1 + d2 * 0.16);
        r += c.r * k; g += c.g * k; b += c.b * k;
      }
      const contact = ny < 0.5 ? 0.72 + 0.28 * Math.min(1, y / 0.35) : 1; // walls darken towards the floor
      const top = ny < -0.5 ? 0.85 : 1; // undersides a touch darker
      const f = contact * top;
      col[i] *= Math.min(1.35, r * f) * 0.85;
      col[i + 1] *= Math.min(1.35, g * f) * 0.85;
      col[i + 2] *= Math.min(1.35, b * f) * 0.85;
    }
  }

  finish(extra) {
    this.bake();
    const group = new THREE.Group();
    group.name = `interior:${this.kind}`;
    group.position.set(this.ox, 0, this.oz);
    const mesh = new THREE.Mesh(this.mb.build(), roomMaterial());
    mesh.name = `interior-${this.kind}`;
    mesh.castShadow = false; // lit by its own baked lamps; the street sun is turned down inside
    mesh.receiveShadow = true;
    group.add(mesh, ...this.extras);
    group.visible = false;
    group.updateMatrixWorld(true);
    const L = (p) => ({ ...p, x: this.ox + p.x, z: this.oz + p.z });
    return {
      kind: this.kind, group, W: this.W, D: this.D, H: this.H,
      collision: this.collision,
      heightAt: () => 0,
      spawn: L(this.spawn), exit: L(this.exit),
      ...extra,
      staff: extra.staff ? L(extra.staff) : null,
      counter: extra.counter ? L(extra.counter) : null,
      shelves: (extra.shelves || []).map((s) => ({ ...s, ax: this.ox + s.ax, az: this.oz + s.az, bx: this.ox + s.bx, bz: this.oz + s.bz })),
    };
  }
}

/* ===================================================================== rooms */

const PACKS = ['#d8332f', '#f2c230', '#2f6fd1', '#1f9a52', '#f07f1d', '#7b3fb0', '#e9e4da', '#c2185b', '#1a1a1a', '#00a0b0'];

/** A corner shop / off-licence: aisles, chillers along the back, the counter with the gantry behind it. */
export function buildShop() {
  const k = new RoomKit('shop', 8, 10, 2.9);
  const rnd = mulberry32(11);
  k.shell({
    floor: (i, j) => ((i + j) % 2 ? '#cfd3d2' : '#bfc4c4'),
    wall: (y) => (y < 1.1 ? '#e9ebe8' : '#f1ecdf'),
  });
  for (const [x, z] of [[-2.1, -2.6], [0.6, -2.6], [-2.1, 1.0], [0.6, 1.0], [2.9, 2.0]]) k.lamp(x, z, 1.2, 0.6, 1.05, '#f6f8ff');
  k.door(-2.2);
  k.window(-1.45, 3.85, 0.65, 2.45);
  k.window(-3.85, -2.9, 0.65, 2.45);
  // window display: a low ledge with stacked boxes of pop
  k.set(0.6);
  k.box(1.2, 0, 4.7, 5.0, 0.6, 0.5, '#d9d5cc');
  k.goods(rnd, { x: 1.2, z: 4.7, along: 'x', len: 4.6, y: 0.6, depth: 0.4, h: 0.32, palette: ['#d8332f', '#2f6fd1', '#f2c230', '#1f9a52'] });
  k.solid(1.2, 4.7, 5.0, 0.5, 0.6);

  // counter (L-shaped) along the right, the till and a sweets rack on it
  const wood = '#b88b5c', counterFront = '#3c5a7a';
  k.set(0.55);
  k.box(2.25, 0, 2.0, 0.7, 0.96, 3.2, counterFront);
  k.box(3.1, 0, 0.62, 1.8, 0.96, 0.6, counterFront);
  k.set(0.35);
  k.box(2.25, 0.96, 2.0, 0.78, 0.04, 3.28, wood);
  k.box(3.1, 0.96, 0.62, 1.88, 0.04, 0.68, wood);
  k.solid(2.25, 2.0, 0.7, 3.2, 1.0);
  k.solid(3.1, 0.62, 1.8, 0.6, 1.0);
  k.set(0.4, 0.3);
  k.box(2.25, 1.0, 2.9, 0.4, 0.12, 0.35, '#2b2b2e'); // till
  k.box(2.3, 1.12, 2.9, 0.06, 0.28, 0.3, '#1b1c1f');
  k.set(0.2, 0, 1.4);
  k.box(2.27, 1.18, 2.9, 0.01, 0.18, 0.24, '#7fc3ff'); // till screen
  k.set(0.6);
  k.box(2.0, 1.0, 1.4, 0.3, 0.32, 0.9, '#e7e2d6'); // sweets rack
  k.goods(rnd, { x: 1.95, z: 1.4, along: 'z', len: 0.85, y: 1.02, depth: 0.25, h: 0.12, palette: PACKS });
  k.goods(rnd, { x: 1.95, z: 1.4, along: 'z', len: 0.85, y: 1.17, depth: 0.25, h: 0.12, palette: PACKS });
  // the gantry behind the counter: bottles up top, the tobacco shut away underneath, and the shop sign over it
  k.set(0.6);
  k.box(3.8, 0.9, 2.0, 0.4, 1.5, 3.2, '#2f3236');
  for (const y of [1.7, 2.05]) {
    k.box(3.7, y - 0.02, 2.0, 0.42, 0.02, 3.1, '#c8ccd0');
    k.goods(rnd, { x: 3.68, z: 2.0, along: 'z', len: 3.0, y, depth: 0.2, h: 0.28, palette: ['#4a2413', '#1f4d2e', '#8a1f2b', '#c98a2b', '#e9e4da'] });
  }
  k.set(0.5, 0.3);
  k.box(3.57, 1.0, 2.0, 0.06, 0.66, 3.1, '#8b9095');
  k.sign(512, shelfLabel('Tobacco · 18+', '#4a4f54'), { x: 3.53, y: 1.33, z: 2.0, w: 1.5, h: 0.2, face: 'right' });

  // two gondolas down the middle and wall shelving on the left: what's on each is in stock.js
  const shelves = [];
  const gondola = (x, z0, z1, sides) => {
    const len = z1 - z0, zc = (z0 + z1) / 2;
    k.set(0.5, 0.2);
    k.box(x, 0, zc, 0.95, 0.12, len, '#5d6166');
    k.box(x, 0, zc, 0.12, 1.6, len, '#e8eaeb');
    k.box(x, 1.6, zc, 1.0, 0.04, len + 0.05, '#2f6f4f'); // shelf-edge strip on top
    k.box(x, 1.64, zc, 0.03, 0.26, 1.9, '#2f6f4f');
    for (const s of [-1, 1]) {
      const { id, label, palette } = sides[s < 0 ? 0 : 1];
      shelves.push({ id, ax: x + s * 0.5, az: z0, bx: x + s * 0.5, bz: z1, nx: s, nz: 0 });
      k.sign(512, shelfLabel(label), { x: x + s * 0.02, y: 1.77, z: zc, w: 1.8, h: 0.22, face: s < 0 ? 'right' : 'left' });
      for (const y of [0.15, 0.55, 0.95, 1.3]) {
        k.set(0.5, 0.2);
        k.box(x + s * 0.27, y, zc, 0.42, 0.025, len, '#d9dcde');
        k.goods(rnd, { x: x + s * 0.3, z: zc, along: 'z', len: len - 0.05, y: y + 0.025, depth: 0.34, h: 0.28, palette });
      }
    }
    k.solid(x, zc, 1.0, len, 1.7);
  };
  // (far enough from the fridges to walk along the front of them)
  gondola(-2.0, -3.05, 1.6, [
    { id: 'sweets', label: 'Sweets and chocolate', palette: ['#5b2a86', '#c2185b', '#f2c230', '#6b3a1e', '#e0559a', '#00a0b0'] },
    { id: 'biscuits', label: 'Biscuits and cakes', palette: ['#c8872e', '#d8332f', '#8a5a2b', '#e8c98a', '#2f6fd1'] },
  ]);
  gondola(0.1, -3.05, 0.2, [
    { id: 'bakery', label: 'Bread and sandwiches', palette: ['#d9a55c', '#e9d3a3', '#b87a3a', '#f3ead2', '#7fb069'] },
    { id: 'tins', label: 'Tins and cupboard', palette: ['#00808a', '#c62828', '#b9bec3', '#e39b1f', '#2e7d4f'] },
  ]);
  k.set(0.6);
  k.box(-3.78, 0, -0.4, 0.44, 1.95, 7.6, '#e8eaeb');
  for (const y of [0.15, 0.55, 0.95, 1.35, 1.7]) {
    k.box(-3.7, y, -0.4, 0.46, 0.025, 7.6, '#d9dcde');
    k.goods(rnd, { x: -3.68, z: -0.4, along: 'z', len: 7.5, y: y + 0.025, depth: 0.36, h: 0.26, palette: ['#2f9bd1', '#1f9a52', '#e2558b', '#d8332f', '#f07f1d'] });
  }
  shelves.push({ id: 'snacks', ax: -3.5, az: -4.2, bx: -3.5, bz: 3.4, nx: 1, nz: 0 });
  k.sign(512, shelfLabel('Crisps and nuts'), { x: -3.97, y: 2.12, z: -0.4, w: 2.2, h: 0.27, face: 'left' });
  k.solid(-3.78, -0.4, 0.44, 7.6, 1.95);

  // chillers along the back wall: rows of bottles, lit from behind (three of cold drinks, two of energy drinks)
  k.set(0.4, 0.3);
  k.box(-1.3, 0, -4.62, 5.2, 2.05, 0.75, '#e4e6e8');
  for (let i = 0; i < 5; i++) {
    const x = -3.65 + i * 1.04 + 0.52;
    k.set(0.3, 0, 0.5);
    k.box(x, 0.2, -4.245, 0.94, 1.7, 0.02, i < 3 ? '#9fc4dd' : '#2b3440'); // the lit inside, with the bottles stood in front of it
    for (const y of [0.3, 0.72, 1.14, 1.56]) {
      for (let b = 0; b < 8; b++) {
        k.set(0.3, 0, 0.35);
        k.box(x - 0.385 + b * 0.11, y, -4.2, 0.07, 0.3, 0.07, (i < 3 ? ['#d8332f', '#f2c230', '#2f6fd1', '#1f9a52', '#f07f1d', '#e9e4da'] : ['#16181c', '#b6ff2e', '#16181c', '#ff2e88', '#22d3ee', '#16181c'])[Math.floor(rnd() * 6)]);
      }
    }
    k.set(0.5, 0.4);
    for (const y of [0.27, 0.69, 1.11, 1.53]) k.box(x, y, -4.2, 0.94, 0.02, 0.1, '#aab2b8'); // wire shelves
    k.box(x + 0.46, 0.2, -4.16, 0.04, 1.7, 0.04, '#8d949a'); // door frame
  }
  k.solid(-1.3, -4.62, 5.2, 0.75, 2.1);
  for (const [id, label, x0, x1, bg] of [['drinks', 'Cold drinks', -3.5, -0.53, '#1d5fa8'], ['energy', 'Energy drinks', -0.53, 1.55, '#16181c']]) {
    shelves.push({ id, ax: x0, az: -4.24, bx: x1, bz: -4.24, nx: 0, nz: 1 });
    k.set(0.5);
    k.box((x0 + x1) / 2, 2.05, -4.4, x1 - x0 - 0.04, 0.3, 0.1, bg);
    k.sign(512, shelfLabel(label, bg), { x: (x0 + x1) / 2, y: 2.2, z: -4.34, w: 1.7, h: 0.21 });
  }
  // ice-cream freezer chest
  k.set(0.5, 0.2);
  k.box(2.8, 0, -4.4, 1.7, 0.82, 0.8, '#f2f3f4');
  k.set(0.15, 0, 0.8);
  k.box(2.8, 0.82, -4.4, 1.5, 0.03, 0.66, '#d6ecff');
  k.solid(2.8, -4.4, 1.7, 0.8, 0.9);
  shelves.push({ id: 'freezer', ax: 1.95, az: -4, bx: 3.65, bz: -4, nx: 0, nz: 1 });
  k.sign(512, shelfLabel('Ice creams', '#c2185b'), { x: 2.8, y: 1.5, z: -4.97, w: 1.6, h: 0.2 });
  // newspaper rack by the door
  k.set(0.7);
  k.box(-3.4, 0, 4.72, 1.1, 0.85, 0.36, '#3a3d40');
  k.goods(rnd, { x: -3.4, z: 4.66, along: 'x', len: 1.0, y: 0.85, depth: 0.3, h: 0.06, palette: ['#f3f1ea', '#e8e4d8', '#d32f2f', '#f3f1ea'] });
  k.solid(-3.4, 4.72, 1.1, 0.4, 0.9);
  // posters
  k.set(0.8);
  k.box(-3.97, 2.05, 2.6, 0.02, 0.6, 0.85, '#f2c230');

  const sign = k.sign(1024, (ctx, w, h) => drawShopSign(ctx, w, h, ''), { x: 3.95, y: 2.45, z: 2.0, w: 3.0, h: 0.6, face: 'right' });
  return k.finish({
    shelves,
    staff: { x: 3.15, z: 2.0, facing: Math.PI / 2 },
    counter: { x: 1.55, z: 2.0 },
    sign: (name) => sign.redraw((ctx, w, h) => drawShopSign(ctx, w, h, name)),
    staffDef: {
      id: 'shopkeeper', name: 'Raj', style: 'cartoon', height: 1.72, color: '#3c5a7a',
      look: { skin: '#b98563', eyes: '#3b2a20', brows: '#1d1512', hair: { style: 'short', color: '#1d1714' }, outfit: { top: 'shirt', shirt: '#3c5a7a', trousers: '#2b2d31', shoes: '#151517' } },
    },
    lines: ['Alright? Shout if you can\'t find anything.', 'No ball games in the shop, lad.', 'We\'re open till ten, every day.'],
  });
}

/** A chippy: queue at the counter, the hot cabinet and fryers behind it, the menu on the wall. */
export function buildTakeaway() {
  const k = new RoomKit('takeaway', 7, 8, 2.8);
  const rnd = mulberry32(23);
  k.shell({
    floor: (i, j) => ((i + j) % 2 ? '#8e2f25' : '#e6dcc8'),
    wall: (y, w, i) => (y < 1.4 ? (Math.floor(y / 0.15 + i) % 2 ? '#f4f4f0' : '#e9ebe7') : '#f3dc8a'),
    cell: 0.35,
  });
  for (const [x, z] of [[-1.5, 2.2], [1.5, 2.2], [-1.6, -2.0], [1.6, -2.0]]) k.lamp(x, z, 1.0, 0.5, 1.1, '#fff1d6');
  k.door(-1.8);
  k.window(-1.0, 3.35, 0.9, 2.4);
  k.window(-3.35, -2.5, 0.9, 2.4);

  // the counter across the shop: red front, stainless top, the hot cabinet on it
  k.set(0.4);
  k.box(0, 0, 0.25, 7, 1.0, 0.75, '#b3261e');
  k.set(0.25, 0.8);
  k.box(0, 1.0, 0.25, 7, 0.04, 0.8, '#c8ccd0');
  k.solid(0, 0.25, 7, 0.75, 1.05);
  k.set(0.15, 0.2, 0.55);
  k.box(-1.6, 1.04, 0.2, 2.4, 0.5, 0.6, '#e3a04e'); // hot cabinet glass, lit warm
  k.set(0.3, 0.6);
  k.box(-1.6, 1.54, 0.2, 2.5, 0.05, 0.66, '#9ea4a8');
  // battered fish and sausages in the cabinet
  for (let i = 0; i < 9; i++) { k.set(0.7, 0, 0.25); k.box(-2.6 + i * 0.25, 1.08, 0.2, 0.18, 0.06, 0.32, '#c9862f'); }
  k.set(0.4, 0.4);
  k.box(1.0, 1.04, 0.3, 0.38, 0.14, 0.34, '#2b2b2e'); // till
  k.set(0.5);
  for (const [x, col] of [[1.8, '#e8e2d2'], [1.95, '#6d3a1a'], [2.15, '#d3c39a']]) k.box(x, 1.04, 0.4, 0.07, 0.2, 0.07, col); // salt, vinegar, wooden forks
  k.box(2.6, 1.04, 0.25, 0.5, 0.08, 0.4, '#f4f1e6'); // chip paper

  // behind: the fryer range, an extractor hood, prep bench
  k.set(0.3, 0.85);
  k.box(-1.3, 0, -3.55, 4.0, 0.95, 0.85, '#b9bec2');
  for (let i = 0; i < 4; i++) { k.set(0.2, 0.6); k.box(-2.8 + i * 1.0, 0.95, -3.5, 0.75, 0.02, 0.55, '#2c2a26'); }
  k.set(0.35, 0.8);
  k.box(-1.3, 2.05, -3.55, 4.1, 0.55, 0.95, '#aab0b4');
  k.box(2.4, 0, -3.65, 2.1, 0.9, 0.7, '#c4c8cb');
  k.solid(-1.3, -3.55, 4.0, 0.85, 1.0);
  k.solid(2.4, -3.65, 2.1, 0.7, 0.95);

  // the customers' side: a bench, a drinks fridge, two stools at a ledge
  k.set(0.6);
  k.box(-3.2, 0, 2.45, 0.55, 0.45, 2.4, '#7a3b2a');
  k.box(-3.42, 0.45, 2.45, 0.12, 0.5, 2.4, '#7a3b2a');
  k.solid(-3.2, 2.45, 0.55, 2.4, 0.95);
  k.set(0.3, 0.3);
  k.box(3.05, 0, 3.05, 0.75, 1.9, 0.7, '#e3e5e6');
  k.set(0.2, 0, 1.0);
  k.box(2.68, 0.25, 3.05, 0.02, 1.5, 0.6, '#d0e8ff');
  for (const y of [0.35, 0.8, 1.25]) for (let b = 0; b < 5; b++) { k.set(0.3, 0, 0.35); k.box(2.75, y, 2.8 + b * 0.12, 0.07, 0.28, 0.07, PACKS[Math.floor(rnd() * 6)]); }
  k.solid(3.05, 3.05, 0.75, 0.7, 1.9);
  k.set(0.5);
  k.box(3.3, 1.05, 1.7, 0.35, 0.05, 1.3, '#b88b5c'); // ledge
  k.solid(3.3, 1.7, 0.35, 1.3, 1.1);
  for (const z of [1.35, 2.05]) {
    k.set(0.4, 0.7);
    lathe(k.mb, [[0.03, 0], [0.03, 0.7]], C('#8d949a'), { x: 2.9, z, seg: 8 });
    k.set(0.6);
    lathe(k.mb, [[0.0, 0.7], [0.18, 0.7], [0.18, 0.76], [0.0, 0.76]], C('#b3261e'), { x: 2.9, z, seg: 12 });
    k.post(2.9, z, 0.2, 0.8);
  }
  // the menu: a lit board over the back counter
  k.sign(1024, drawMenu, { x: 1.55, y: 1.9, z: -3.97, w: 2.6, h: 1.3 });
  const sign = k.sign(1024, (ctx, w, h) => drawShopSign(ctx, w, h, '', '#b3261e'), { x: -1.3, y: 2.58, z: -3.06, w: 3.0, h: 0.42 });

  return k.finish({
    staff: { x: 0.2, z: -0.75, facing: Math.PI },
    counter: { x: 0.2, z: 1.2 },
    sign: (name) => sign.redraw((ctx, w, h) => drawShopSign(ctx, w, h, name, '#b3261e')),
    staffDef: {
      id: 'chippy', name: 'Bev', style: 'cartoon', height: 1.64, color: '#f4f1e6',
      look: { skin: '#f0c9ad', eyes: '#56708a', brows: '#8a6a4a', hair: { style: 'short', color: '#c9a26a' }, outfit: { top: 'shirt', shirt: '#f4f1e6', trousers: '#2b2d31', shoes: '#151517' } },
      apron: '#b3261e',
    },
    lines: ['What can I get you, love?', 'Five minutes on the fish, if you don\'t mind waiting.', 'We\'re busy Fridays. Come early.'],
  });
}

/** An estate pub: the bar with pumps and bottles, a fire, banquettes, a pool table and a dartboard. */
export function buildPub() {
  const k = new RoomKit('pub', 12, 11, 3.0);
  const rnd = mulberry32(37);
  // floor: carpet (textured, drawn below) everywhere but behind the bar, which is boards
  k.shell({
    floor: null,
    wall: (y) => (y < 1.0 ? '#4a2c1c' : y < 1.08 ? '#2e1a10' : '#e8d9b8'),
    ceiling: '#efe4cc',
  });
  const carpet = canvasTexture(256, drawCarpet);
  carpet.repeat.set(12 / 1.6, 11 / 1.6);
  const floorGeo = new THREE.PlaneGeometry(12, 11, 24, 22).rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({ map: carpet, roughness: 0.95, vertexColors: true });
  k.set(0.6);
  k.box(3.3, 0.005, -4.25, 5.4, 0.01, 2.5, '#7a5634'); // boards behind the bar
  for (const [x, z, s, c] of [[-3.2, -2.4, 1.0, '#ffe3b0'], [-3.2, 2.6, 1.0, '#ffe3b0'], [0.8, 0.2, 0.9, '#ffe3b0'], [3.4, -3.9, 1.1, '#ffd9a0'], [3.8, 2.6, 0.9, '#ffe3b0']]) {
    k.set(0.5, 0, 2.5);
    lathe(k.mb, [[0.0, k.H - 0.32], [0.2, k.H - 0.32], [0.08, k.H - 0.08], [0.02, k.H]], C(c), { x, z, seg: 12 }); // pendant shade, lit
    k.lamps.push([x, k.H - 0.4, z, s, C(c)]);
  }
  k.lamps.push([-5.4, 0.6, 0, 1.4, C('#ff9a4a')]); // the fire
  k.door(-3.5, { wood: '#4a2a18' });
  k.window(-1.8, 1.6, 0.95, 2.35, { mullion: 0.6, frame: '#3a2416', tint: '#f3e6c8' });
  k.window(2.8, 5.6, 0.95, 2.35, { mullion: 0.6, frame: '#3a2416', tint: '#f3e6c8' });
  // dado rail and ceiling beams
  k.set(0.5);
  for (const [x, z, w, d] of [[0, -5.47, 12, 0.06], [-5.97, 0, 0.06, 11], [5.97, 0, 0.06, 11], [0, 5.47, 12, 0.06]]) k.box(x, 1.0, z, w, 0.08, d, '#2e1a10');
  for (const x of [-4, -1.3, 1.4, 4.1]) k.box(x, k.H - 0.22, 0, 0.22, 0.22, 11, '#3a2416');

  // the bar: a long counter with a return, brass foot rail, pumps; bottles and a mirror behind
  const barWood = '#5a3420';
  k.set(0.45);
  k.box(3.4, 0, -2.6, 5.2, 1.05, 0.7, barWood);
  k.box(0.95, 0, -4.05, 0.7, 1.05, 2.9, barWood);
  k.set(0.3);
  k.box(3.4, 1.05, -2.6, 5.3, 0.05, 0.82, '#3b2314');
  k.box(0.95, 1.05, -4.05, 0.82, 0.05, 3.0, '#3b2314');
  k.solid(3.4, -2.6, 5.2, 0.7, 1.1);
  k.solid(0.95, -4.05, 0.7, 2.9, 1.1);
  k.set(0.25, 0.9);
  k.box(3.4, 0.18, -2.15, 5.0, 0.05, 0.05, '#c9a04a'); // foot rail
  for (let i = 0; i < 5; i++) {
    const x = 1.9 + i * 0.75;
    k.set(0.3, 0.8);
    lathe(k.mb, [[0.05, 1.1], [0.04, 1.42], [0.06, 1.45], [0.0, 1.47]], C('#c9a04a'), { x, z: -2.55, seg: 10 });
    k.set(0.5);
    k.box(x, 1.47, -2.55, 0.05, 0.28, 0.05, ['#1d1d1d', '#e9e4da', '#8a1f22', '#1f3b2c', '#d8a13b'][i]); // pump handle
  }
  // back bar
  k.set(0.5);
  k.box(3.6, 0, -5.25, 4.6, 0.95, 0.5, barWood);
  k.set(0.1, 0.9, 0.2);
  k.box(3.6, 1.15, -5.47, 4.4, 1.05, 0.02, '#c9b89a'); // mirror
  for (const y of [1.25, 1.75]) {
    k.set(0.4);
    k.box(3.6, y - 0.03, -5.33, 4.4, 0.03, 0.28, '#3b2314');
    for (let b = 0; b < 26; b++) {
      k.set(0.15, 0.1, 0.25);
      const x = 1.55 + b * 0.165, col = ['#2f5a2a', '#7a3b12', '#c9d2d4', '#5a1a1a', '#d8a13b', '#1a2a4a'][Math.floor(rnd() * 6)];
      lathe(k.mb, [[0.035, y], [0.035, y + 0.2], [0.012, y + 0.27], [0.012, y + 0.32], [0, y + 0.32]], C(col), { x, z: -5.33, seg: 8 });
    }
  }
  k.solid(3.6, -5.25, 4.6, 0.5, 1.0);
  // bar stools
  for (let i = 0; i < 5; i++) {
    const x = 1.9 + i * 0.85, z = -1.8;
    k.set(0.4, 0.6);
    lathe(k.mb, [[0.2, 0], [0.2, 0.03], [0.035, 0.05], [0.035, 0.72]], C('#2a2a2a'), { x, z, seg: 10 });
    k.set(0.6);
    lathe(k.mb, [[0.0, 0.72], [0.2, 0.72], [0.2, 0.78], [0.0, 0.8]], C('#7a1f22'), { x, z, seg: 12 });
    k.post(x, z, 0.2, 0.8);
  }

  // the fire: a chimney breast on the left wall, hearth, glowing coals
  k.set(0.8);
  k.box(-5.7, 0, 0, 0.6, k.H, 2.0, '#d8c8a6');
  k.set(0.5);
  k.box(-5.4, 0, 0, 0.12, 1.15, 1.5, '#2e1a10'); // surround
  k.box(-5.3, 1.15, 0, 0.35, 0.08, 1.7, '#2e1a10'); // mantel
  k.set(0.8, 0, 2.4);
  k.box(-5.42, 0.1, 0, 0.06, 0.55, 0.8, '#ff7a2a');
  k.set(0.9);
  k.box(-5.0, 0, 0, 0.7, 0.06, 1.6, '#3a3632'); // hearth
  k.solid(-5.55, 0, 0.9, 2.0, k.H);
  // banquettes along the left wall either side of the fire, with tables and stools
  for (const [z0, z1] of [[-5.3, -1.2], [1.2, 4.3]]) {
    const zc = (z0 + z1) / 2, len = z1 - z0;
    k.set(0.55);
    k.box(-5.65, 0, zc, 0.6, 0.45, len, '#7a1f22');
    k.box(-5.9, 0.45, zc, 0.15, 0.6, len, '#7a1f22');
    k.solid(-5.7, zc, 0.6, len, 1.05);
    for (const z of [zc - len / 4, zc + len / 4]) table(k, -4.75, z, 0.75, true, rnd);
  }
  // round tables in the middle, the pool table, a dartboard
  table(k, 0.4, 2.2, 0.8, false, rnd);
  table(k, 3.3, 1.6, 0.8, false, rnd);
  table(k, 2.0, 4.0, 0.8, false, rnd);
  const px = -1.9, pz = -1.6;
  k.set(0.5);
  k.box(px, 0, pz, 1.1, 0.62, 2.1, '#4a2a18');
  k.set(0.95);
  k.box(px, 0.62, pz, 1.05, 0.15, 2.05, '#1e6a3a'); // baize
  k.set(0.45);
  for (const [x, z, w, d] of [[px - 0.56, pz, 0.1, 2.2], [px + 0.56, pz, 0.1, 2.2], [px, pz - 1.07, 1.2, 0.1], [px, pz + 1.07, 1.2, 0.1]]) k.box(x, 0.62, z, w, 0.2, d, '#3b2314');
  for (let b = 0; b < 8; b++) { k.set(0.2); k.box(px - 0.3 + (b % 4) * 0.2, 0.77, pz - 0.4 + Math.floor(b / 4) * 0.8, 0.055, 0.055, 0.055, ['#f2c230', '#d8332f', '#f2f2f2', '#1a1a1a'][b % 4]); }
  k.set(0.5, 0, 2.2);
  k.box(px, k.H - 0.45, pz, 0.35, 0.12, 1.4, '#fff0c8'); // pool table light
  k.solid(px, pz, 1.2, 2.2, 0.85);
  // (dartboard: a flat disc on the right wall, built from a lathe and turned)
  const dart = k.mb.pos.length;
  lathe(k.mb, [[0, 0], [0.23, 0], [0.23, 0.035], [0.1, 0.04], [0, 0.045]], C('#2a2a2a'), { x: 0, z: 0, seg: 20 });
  turnToWall(k.mb, dart, 5.96, 1.73, 3.6);
  k.set(0.8);
  k.box(4.2, 0, 3.6, 0.04, 0.01, 0.6, '#d8c8a6'); // oche
  // pictures
  for (const [x, z, w, face] of [[-2.0, -5.45, 0.8, 'b'], [-5.94, 2.8, 0.6, 'l'], [-5.94, -2.8, 0.6, 'l'], [5.94, 0.6, 0.7, 'r']]) {
    k.set(0.5);
    if (face === 'b') { k.box(x, 1.5, z, w, 0.6, 0.04, '#2e1a10'); k.box(x, 1.56, z + 0.02, w - 0.1, 0.48, 0.02, '#6b7f6a'); }
    else { const s = face === 'l' ? 1 : -1; k.box(x, 1.5, z, 0.04, 0.6, w, '#2e1a10'); k.box(x + s * 0.02, 1.56, z, 0.02, 0.48, w - 0.1, '#8a6a4a'); }
  }

  const sign = k.sign(1024, (ctx, w, h) => drawPubSign(ctx, w, h, ''), { x: 3.6, y: 2.5, z: -5.44, w: 3.6, h: 0.4 });
  const room = k.finish({
    staff: { x: 3.4, z: -3.7, facing: Math.PI },
    counter: { x: 3.4, z: -1.45 },
    sign: (name) => sign.redraw((ctx, w, h) => drawPubSign(ctx, w, h, name)),
    staffDef: {
      id: 'barman', name: 'Mick', style: 'cartoon', height: 1.8, color: '#1f2a22',
      look: { skin: '#e8b99a', eyes: '#4d6b5a', brows: '#6b6b6b', hair: { style: 'short', color: '#8f8f8f' }, outfit: { top: 'shirt', shirt: '#1f2a22', trousers: '#26282b', shoes: '#151517' } },
    },
    lines: ['Alright, what are you having?', 'Darts team\'s in Thursday. Fancy a go?', 'Pool table\'s free if you want a game.', 'Quiz night Sunday. We never win.'],
  });
  // carpet floor (its own textured mesh, with the same baked light as the rest of the room)
  const floor = new THREE.Mesh(floorGeo, floorMat);
  bakeInto(floorGeo, k.lamps, 0.55);
  room.group.add(floor);
  floor.receiveShadow = true;
  return room;
}

/**
 * The front room of a semi on Dykin Road (Bobs House): the front door straight into the lounge,
 * stairs up the left wall, the telly on the back wall with a console under it, a settee facing it,
 * a fire on the chimney breast, an armchair in the bay. Original and generic, not anyone's real room.
 */
export function buildHouse() {
  const k = new RoomKit('house', 6, 7, 2.6);
  const rnd = mulberry32(53);
  const hw = 3, hd = 3.5;
  // carpet with a faint mottle, magnolia walls with a sage chimney breast wall, white skirting
  k.shell({
    floor: (i, j) => new THREE.Color('#a08f7a').multiplyScalar(0.985 + 0.015 * (((i * 7 + j * 13) % 5) / 5)),
    wall: (y, w) => (w === 'right' ? '#a9b59a' : '#efe6d2'),
    ceiling: '#f4f2ec',
    skirting: '#f1efe9',
  });
  // a pendant in the middle and a standard lamp in the corner (no panels: houses have shades)
  const pendant = (x, z) => {
    k.set(0.7);
    k.box(x, k.H - 0.4, z, 0.015, 0.4, 0.015, '#e8e4dc');
    k.set(0.6, 0, 0.6);
    lathe(k.mb, [[0.1, k.H - 0.4], [0.24, k.H - 0.66], [0.0, k.H - 0.66]], C('#f1d9a8'), { x, z, seg: 16 });
    k.lamps.push([x, k.H - 0.7, z, 1.15, C('#ffe9c4')]);
  };
  pendant(0.4, -0.4);
  pendant(0.6, 2.2);
  k.set(0.4, 0.6);
  lathe(k.mb, [[0.16, 0], [0.16, 0.03], [0.015, 0.05], [0.015, 1.45]], C('#3a3632'), { x: -1.2, z: -3.05, seg: 10 });
  k.set(0.6, 0, 0.5);
  lathe(k.mb, [[0.2, 1.4], [0.14, 1.66], [0, 1.66]], C('#f3e3c2'), { x: -1.2, z: -3.05, seg: 14 });
  k.lamps.push([-1.2, 1.5, -3.05, 0.55, C('#ffd9a0')]);
  k.post(-1.2, -3.05, 0.2, 1.6);

  // front door (white uPVC with frosted glass) and the bay window, a radiator under it
  k.door(-2.1, { wood: '#ecebe6' });
  k.window(-0.9, 2.6, 0.85, 2.15, { frame: '#f1f0ec', mullion: 1.2 });
  k.set(0.5, 0.2);
  k.box(0.85, 0.15, hd - 0.1, 1.6, 0.6, 0.08, '#f2f2ef');
  for (let i = 0; i < 12; i++) k.box(0.1 + i * 0.135, 0.15, hd - 0.15, 0.03, 0.6, 0.02, '#e2e2de');
  // net curtains / curtains either side of the bay
  k.set(0.9);
  for (const x of [-1.1, 2.8]) k.box(x, 0.6, hd - 0.12, 0.32, 1.8, 0.08, '#7b3b45');
  k.box(0.85, 2.22, hd - 0.1, 4.0, 0.04, 0.04, '#d9c8a8'); // curtain pole

  // stairs up the left wall, rising towards the back and into the ceiling, with a banister
  const sx = -2.5, sw = 0.95, rise = 0.2, run = 0.25, steps = 13;
  for (let i = 0; i < steps; i++) {
    const z = 0.4 - i * run;
    k.set(0.85);
    k.box(sx, 0, z - run / 2, sw, rise * (i + 1), run, i % 2 ? '#8c8072' : '#958877'); // carpeted treads
    k.set(0.5);
    k.box(sx, rise * (i + 1) - 0.005, z - run / 2 + run / 2 - 0.02, sw, 0.01, 0.04, '#d9d3c7'); // nosing
  }
  k.solid(sx, -1.25, sw + 0.1, 3.4, 2.6);
  // stringer and banister: newel post at the bottom, spindles following the pitch
  const bx = sx + sw / 2 + 0.03;
  k.set(0.45);
  k.box(bx, 0, 0.42, 0.09, 1.15, 0.09, '#f1efe9');
  k.box(bx, 1.15, 0.42, 0.12, 0.06, 0.12, '#f1efe9');
  for (let i = 0; i < 18; i++) {
    const z = 0.32 - i * 0.18;
    if (z < -2.6) break;
    const y0 = Math.max(0, ((0.4 - z) / run) * rise);
    k.box(bx, y0, z, 0.03, 0.9, 0.03, '#f1efe9');
  }
  // the handrail: a sloped run of short segments
  for (let i = 0; i < 14; i++) {
    const z = 0.36 - i * 0.2;
    if (z < -2.6) break;
    const y = ((0.4 - z) / run) * rise + 0.9;
    k.set(0.4);
    k.box(bx, y, z, 0.06, 0.06, 0.22, '#7a5236');
  }
  // a photo or two up the stair wall
  for (const [z, y, col] of [[-0.6, 1.9, '#5d7a8c'], [-1.6, 2.15, '#b07a4a']]) {
    k.set(0.5);
    k.box(-hw + 0.02, y, z, 0.03, 0.42, 0.34, '#2a2522');
    k.set(0.7);
    k.box(-hw + 0.035, y + 0.04, z, 0.01, 0.34, 0.26, col);
  }

  // chimney breast on the right wall with an electric fire, a mantel, a mirror and photos on it
  const cz = -0.9, cw = 1.7, cd = 0.4;
  k.set(0.8);
  k.box(hw - cd / 2, 0, cz, cd, k.H, cw, '#a9b59a');
  k.solid(hw - cd / 2, cz, cd, cw, k.H);
  k.set(0.35);
  k.box(hw - cd - 0.06, 0, cz, 0.14, 1.12, 1.4, '#f3f0ea'); // surround
  k.set(0.3);
  k.box(hw - cd - 0.1, 1.12, cz, 0.26, 0.06, 1.6, '#f3f0ea'); // mantel shelf
  k.set(0.4, 0.2);
  k.box(hw - cd - 0.135, 0.2, cz, 0.02, 0.62, 0.8, '#1a1a1c'); // fire
  k.set(0.3, 0, 0.9);
  for (let i = 0; i < 3; i++) k.box(hw - cd - 0.15, 0.3, cz - 0.25 + i * 0.25, 0.01, 0.12, 0.2, '#d9481a'); // glowing bars
  k.lamps.push([hw - cd - 0.6, 0.45, cz, 0.45, C('#ff9a4a')]);
  k.set(0.5);
  k.box(hw - cd - 0.25, 0, cz, 0.5, 0.06, 1.5, '#d9d3c7'); // hearth
  for (const [z, h, col] of [[-1.45, 0.24, '#8a5a3a'], [-1.2, 0.18, '#3b4a5a'], [-0.35, 0.22, '#7a6a5a']]) {
    k.set(0.5);
    k.box(hw - cd - 0.12, 1.18, z, 0.04, h, 0.18, col); // photo frames
  }
  k.set(0.3, 0.6);
  lathe(k.mb, [[0.08, 1.18], [0.08, 1.36], [0, 1.36]], C('#b58d3e'), { x: hw - cd - 0.12, z: -0.7, seg: 12 }); // carriage clock
  k.set(0.4);
  k.box(hw - cd - 0.01, 1.4, cz, 0.02, 0.9, 1.2, '#b8963e'); // gilt frame
  k.set(0.12, 0.5);
  k.box(hw - cd - 0.03, 1.45, cz, 0.02, 0.8, 1.1, '#8fa2ab'); // mirror

  // telly on a low unit against the back wall, a console and controller, soundbar
  const tvx = 0.7, tvz = -hd + 0.25;
  k.set(0.5);
  k.box(tvx, 0, tvz, 1.8, 0.48, 0.45, '#3a3430');
  k.box(tvx, 0.48, tvz, 1.84, 0.03, 0.48, '#2c2724');
  k.solid(tvx, tvz, 1.84, 0.5, 0.55);
  k.set(0.3, 0.4);
  k.box(tvx, 0.51, tvz - 0.02, 0.36, 0.03, 0.22, '#1b1c1f'); // stand
  k.box(tvx, 0.54, tvz - 0.05, 0.06, 0.18, 0.05, '#1b1c1f');
  k.box(tvx, 0.62, tvz - 0.07, 1.42, 0.82, 0.05, '#101113'); // set
  k.box(tvx, 0.51, tvz + 0.12, 0.9, 0.07, 0.08, '#202124'); // soundbar
  k.box(tvx - 0.6, 0.16, tvz + 0.05, 0.36, 0.08, 0.3, '#f2f2f2'); // console on the shelf
  k.box(tvx + 0.55, 0.51, tvz + 0.12, 0.14, 0.04, 0.09, '#1a1a1d'); // controller
  const screen = k.sign(512, drawTelly, { x: tvx, y: 1.03, z: tvz - 0.04 + 0.03, w: 1.34, h: 0.75 });
  screen.mesh.material.emissiveIntensity = 1.0;
  k.lamps.push([tvx, 1.0, tvz + 0.5, 0.35, C('#9fd0ff')]);

  // the settee facing the telly, cushions, a throw; a rug and coffee table between
  const so = { x: 0.7, z: 0.75, w: 2.1, d: 0.9 };
  const sofa = '#4a5566';
  k.set(0.9);
  k.box(so.x, 0.08, so.z, so.w, 0.34, so.d, sofa); // base
  k.box(so.x, 0.42, so.z + 0.3, so.w - 0.3, 0.45, 0.28, sofa); // back
  for (const s of [-1, 1]) k.box(so.x + s * (so.w / 2 - 0.12), 0.42, so.z, 0.24, 0.22, so.d, sofa); // arms
  for (const s of [-1, 1]) k.box(so.x + s * 0.43, 0.42, so.z - 0.08, 0.84, 0.1, 0.62, '#56627a'); // seat cushions
  for (const [x, col] of [[-0.25, '#d9b44a'], [1.55, '#c75c4a']]) { k.set(0.95); k.box(x, 0.5, so.z + 0.12, 0.34, 0.34, 0.14, col); }
  k.set(0.95);
  k.box(so.x + 0.5, 0.86, so.z + 0.32, 0.6, 0.03, 0.34, '#c9b79a'); // throw over the back
  k.set(0.4);
  for (const [x, z] of [[-0.3, 0.38], [1.7, 0.38], [-0.3, 1.12], [1.7, 1.12]]) k.box(x, 0, z, 0.06, 0.08, 0.06, '#2a2420'); // feet
  k.solid(so.x, so.z, so.w, so.d, 0.85);
  // rug
  k.set(0.95);
  k.box(0.7, 0.002, -1.35, 2.4, 0.008, 1.6, '#7a3b45');
  k.box(0.7, 0.006, -1.35, 2.1, 0.008, 1.3, '#c9a77a');
  k.box(0.7, 0.01, -1.35, 1.7, 0.008, 0.9, '#7a3b45');
  // coffee table with mugs and the remote
  k.set(0.4);
  k.box(0.7, 0.4, -1.3, 1.1, 0.04, 0.55, '#7a5236');
  for (const [x, z] of [[0.2, -1.52], [1.2, -1.52], [0.2, -1.08], [1.2, -1.08]]) k.box(x, 0, z, 0.05, 0.4, 0.05, '#5a3c28');
  k.box(0.7, 0.12, -1.3, 1.0, 0.02, 0.45, '#5a3c28'); // shelf
  k.set(0.6);
  for (const [x, z, col] of [[0.4, -1.4, '#f2f2f2'], [0.6, -1.18, '#2f6fd1']]) lathe(k.mb, [[0.04, 0.44], [0.042, 0.54], [0, 0.54]], C(col), { x, z, seg: 10 });
  k.set(0.4);
  k.box(1.0, 0.44, -1.3, 0.05, 0.02, 0.18, '#1b1c1f'); // remote
  k.box(0.95, 0.44, -1.45, 0.24, 0.04, 0.17, '#e8e2d2'); // a magazine or two
  k.solid(0.7, -1.3, 1.15, 0.6, 0.45);

  // armchair in the bay, angled at the fire; a side table, a plant
  const ac = { x: 2.15, z: 2.3 };
  k.set(0.9);
  k.box(ac.x, 0.08, ac.z, 0.85, 0.36, 0.85, '#6b4a3a');
  k.box(ac.x + 0.33, 0.44, ac.z, 0.22, 0.5, 0.85, '#6b4a3a'); // back (against the window wall side)
  for (const s of [-1, 1]) k.box(ac.x - 0.05, 0.44, ac.z + s * 0.33, 0.6, 0.22, 0.2, '#6b4a3a');
  k.box(ac.x - 0.1, 0.44, ac.z, 0.55, 0.09, 0.5, '#7d5a48');
  k.solid(ac.x, ac.z, 0.9, 0.9, 0.9);
  k.set(0.6);
  lathe(k.mb, [[0.2, 0], [0.2, 0.02], [0.03, 0.04], [0.03, 0.55], [0.22, 0.55], [0.22, 0.58], [0, 0.58]], C('#7a5236'), { x: 2.55, z: 1.45, seg: 14 });
  k.post(2.55, 1.45, 0.24, 0.6);
  k.set(0.7);
  lathe(k.mb, [[0.14, 0], [0.18, 0.32], [0, 0.32]], C('#b9673f'), { x: -0.55, z: 3.05, seg: 12 });
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rnd() * 0.3, r = 0.1 + rnd() * 0.08;
    k.set(0.8);
    k.box(-0.55 + Math.cos(a) * r, 0.3, 3.05 + Math.sin(a) * r, 0.1, 0.35 + rnd() * 0.35, 0.1, '#3d6b2c', a);
  }
  k.post(-0.55, 3.05, 0.22, 0.7);

  // pictures on the back wall, a wall clock above the door
  for (const [x, y, w, h, col] of [[1.95, 1.55, 0.6, 0.45, '#5d7a8c'], [-0.4, 1.35, 0.5, 0.42, '#a3874f']]) {
    k.set(0.6);
    k.box(x, y, -hd + 0.02, w, h, 0.03, '#2a2522');
    k.set(0.7);
    k.box(x, y + 0.05, -hd + 0.035, w - 0.1, h - 0.1, 0.01, col);
  }
  k.set(0.4);
  k.box(-2.1, 2.32, hd - 0.03, 0.3, 0.2, 0.03, '#2a2522');
  k.set(0.6, 0, 0.3);
  k.box(-2.1, 2.34, hd - 0.05, 0.24, 0.16, 0.01, '#f4f1e6');

  // a nameplate on the wall facing the door: the house's name (set on the way in)
  const plaque = k.sign(512, (ctx, w, h) => drawHomeSign(ctx, w, h, ''), { x: -0.4, y: 2.05, z: -hd + 0.03, w: 0.9, h: 0.3 });
  return k.finish({
    sign: (name) => plaque.redraw((ctx, w, h) => drawHomeSign(ctx, w, h, name)),
    lines: [],
  });
}

/** A pub table with a few stools (or against a banquette: stools on the far side only). */
function table(k, x, z, h, banquette, rnd) {
  k.set(0.4);
  if (banquette) k.box(x, h - 0.04, z, 0.7, 0.04, 0.8, '#5a3420');
  else lathe(k.mb, [[0, h - 0.04], [0.42, h - 0.04], [0.42, h], [0, h]], C('#5a3420'), { x, z, seg: 16 });
  k.set(0.3, 0.7);
  lathe(k.mb, [[0.25, 0], [0.25, 0.03], [0.04, 0.05], [0.04, h - 0.04]], C('#1d1d1d'), { x, z, seg: 10 });
  // a couple of drinks on it
  for (let i = 0; i < 2; i++) {
    const a = rnd() * Math.PI * 2, r = 0.15;
    k.set(0.1, 0, 0.15);
    lathe(k.mb, [[0.035, h], [0.04, h + 0.15], [0, h + 0.15]], C(['#c98a2a', '#3a1a0a', '#e8d27a'][Math.floor(rnd() * 3)]), { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r, seg: 8 });
  }
  if (banquette) k.solid(x, z, 0.7, 0.8, h);
  else k.post(x, z, 0.45, h);
  const seats = banquette ? [[0.75, 0]] : [[0.75, 0], [-0.75, 0], [0, 0.75]];
  for (const [ox, oz] of seats) {
    k.set(0.6);
    lathe(k.mb, [[0.17, 0], [0.17, 0.46], [0, 0.48]], C('#3b2314'), { x: x + ox, z: z + oz, seg: 10 });
    k.post(x + ox, z + oz, 0.18, 0.5);
  }
}

/** Turns lathe geometry (built around the y axis at the origin, from vertex `start`) to lie flat on the right wall at (x, y, z). */
function turnToWall(mb, start, x, y, z) {
  const p = mb.pos, n = mb.nor;
  for (let i = start; i < p.length; i += 3) {
    const px = p[i], py = p[i + 1], pz = p[i + 2];
    p[i] = x - py; p[i + 1] = y + pz; p[i + 2] = z - px;
    const nx = n[i], ny = n[i + 1], nz = n[i + 2];
    n[i] = -ny; n[i + 1] = nz; n[i + 2] = -nx;
  }
}

/** Baked light for a separate mesh (the pub carpet), as vertex colours. */
function bakeInto(geo, lamps, ambient) {
  const pos = geo.attributes.position, n = pos.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let r = ambient, g = ambient, b = ambient;
    for (const [lx, ly, lz, s, c] of lamps) {
      const d2 = (lx - x) ** 2 + ly * ly + (lz - z) ** 2, d = Math.sqrt(d2);
      const k = (s * (ly / d) * 2.2) / (1 + d2 * 0.16);
      r += c.r * k; g += c.g * k; b += c.b * k;
    }
    const edge = Math.min(1, (6 - Math.abs(x)) / 0.6, (5.5 - Math.abs(z)) / 0.6);
    const f = (0.75 + 0.25 * edge) * 0.85;
    col[i * 3] = Math.min(1.35, r) * f; col[i * 3 + 1] = Math.min(1.35, g) * f; col[i * 3 + 2] = Math.min(1.35, b) * f;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/* ============================================================ canvas art */

function fitText(ctx, text, maxW, size, font) {
  let s = size;
  do { ctx.font = `${font} ${s}px Georgia, "Times New Roman", serif`; s -= 4; } while (ctx.measureText(text).width > maxW && s > 20);
}

function drawShopSign(ctx, w, h, name, bg = '#3c5a7a') {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = name || 'Open';
  fitText(ctx, text, w - 90, Math.round(h * 0.55), '700');
  ctx.fillText(text, w / 2, h / 2 + 4);
}

/** The strip over a shelf or fridge saying what's on it. */
function shelfLabel(text, bg = '#2f6f4f') {
  return (ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitText(ctx, text, w - 20, Math.round(h * 0.62), '700');
    ctx.fillText(text, w / 2, h / 2 + 1);
  };
}

function drawPubSign(ctx, w, h, name) {
  ctx.fillStyle = '#1f3b2c';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#d9b44a';
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.fillStyle = '#ead7a0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = name || 'Free House';
  fitText(ctx, text, w - 100, Math.round(h * 0.55), '700');
  ctx.fillText(text, w / 2, h / 2 + 4);
}

function drawMenu(ctx, w, h) {
  ctx.fillStyle = '#16233a';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f2c230';
  ctx.font = '700 64px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('MENU', w / 2, 74);
  const items = [['Fish', '5.80'], ['Chips', '2.40'], ['Sausage', '1.60'], ['Fishcake', '1.70'], ['Pie', '3.20'], ['Curry sauce', '1.30'], ['Gravy', '1.20'], ['Mushy peas', '1.30'], ['Chip barm', '2.90'], ['Fish bits', '0.50']];
  ctx.font = '600 40px Georgia, serif';
  items.forEach(([n, p], i) => {
    const col = i < 5 ? 0 : 1, row = i % 5;
    const x0 = 50 + col * (w / 2), x1 = (col + 1) * (w / 2) - 50, y = 150 + row * 72;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText(n, x0, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f2c230';
    ctx.fillText(`£${p}`, x1, y);
  });
}

/** The telly: a football match on, from behind the goal-line camera's angle (original, no broadcaster). */
function drawTelly(ctx, w, h) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#2b6a35'); g.addColorStop(1, '#3f8f45');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let i = 0; i < 8; i++) if (i % 2) ctx.fillRect(0, (i * h) / 8, w, h / 8); // mown stripes
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(w * 0.05, h * 0.35); ctx.lineTo(w * 0.95, h * 0.35); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(w / 2, h * 0.35, w * 0.16, h * 0.08, 0, 0, Math.PI * 2); ctx.stroke();
  const players = [[0.3, 0.55, '#d8332f'], [0.45, 0.48, '#d8332f'], [0.62, 0.6, '#f2f2f2'], [0.7, 0.45, '#f2f2f2'], [0.2, 0.7, '#d8332f'], [0.55, 0.75, '#f2f2f2']];
  for (const [x, y, c] of players) {
    ctx.fillStyle = c;
    ctx.fillRect(x * w - 5, y * h - 16, 10, 16);
    ctx.fillStyle = '#e8c29a';
    ctx.beginPath(); ctx.arc(x * w, y * h - 20, 4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(w * 0.5, h * 0.62, 4, 0, Math.PI * 2); ctx.fill();
  // score bug, top left
  ctx.fillStyle = 'rgba(10,14,30,0.85)';
  ctx.fillRect(14, 12, 170, 30);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 20px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('WID 2 - 1 RUN', 22, 28);
  ctx.fillStyle = '#f2c230';
  ctx.fillText("67'", 140, 28);
}

/** A painted wooden nameplate: the house's name. */
function drawHomeSign(ctx, w, h, name) {
  ctx.fillStyle = '#6b4a2e';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#3e2a1a';
  ctx.lineWidth = 10;
  ctx.strokeRect(6, 6, w - 12, h - 12);
  ctx.fillStyle = '#f3e3c2';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = name || 'Home';
  fitText(ctx, text, w - 60, Math.round(h * 0.6), 'italic 700');
  ctx.fillText(text, w / 2, h / 2 + 3);
}

function drawCarpet(ctx, s) {
  // a busy red-and-gold pub carpet (an original repeat, not copied from anywhere)
  ctx.fillStyle = '#6a1420';
  ctx.fillRect(0, 0, s, s);
  const h = s / 2;
  for (const [cx, cy] of [[0, 0], [s, 0], [0, s], [s, s], [h, h]]) {
    ctx.fillStyle = '#2a3a5a';
    ctx.beginPath(); ctx.arc(cx, cy, 52, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c9a04a';
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * 34, cy + Math.sin(a) * 34, 14, 7, a, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#e6cf8a';
    ctx.beginPath(); ctx.arc(cx, cy, 12, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = '#8a2a2a';
  ctx.lineWidth = 6;
  for (const [cx, cy] of [[h, 0], [0, h], [s, h], [h, s]]) {
    ctx.beginPath();
    ctx.moveTo(cx - 30, cy); ctx.lineTo(cx, cy - 30); ctx.lineTo(cx + 30, cy); ctx.lineTo(cx, cy + 30); ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#c9a04a';
    ctx.beginPath(); ctx.arc(cx, cy, 8, 0, Math.PI * 2); ctx.fill();
  }
}

export function buildRooms() {
  return { shop: buildShop(), takeaway: buildTakeaway(), pub: buildPub(), house: buildHouse() };
}
