import * as THREE from 'three';
import { MeshBuilder, addBox } from './geometryUtils.js';
import { PB, propMaterial, tube, glassMaterial } from './props.js';
import { models } from './models.js';
import { surfaceMaterial } from './surfaceMaterial.js';
import { canClimb } from './collision.js';

/**
 * Hand-placed local landmarks from location.config.json → "extras", each matched to
 * Street View of the real place (see README → "Adding things the map is missing"):
 *
 *  - surface        tarmac apron (polygon of [lat, lon]) with optional "holes"
 *  - flower_island  oval lawn with a concrete edge and a planted bed, set in tarmac
 *  - park_gate      red-brick piers with stone caps, dark-green bar gates (open) and railings
 *  - fence          post-and-rail ("postrail") or green bar railing ("railing") along points
 *  - field_gate     timber pedestrian gate between two posts, hung open
 *  - sign_board     blank board on two posts (the real lettering isn't legible, so none is drawn)
 *  - store          small green steel store on a dark plinth
 *  - hedge          a tall clipped hedge along points
 *  - glass_pavilion the 2019 park pavilion: brick block, glass café box, paved terrace
 *  - road_sign      a sign on a pole with legible text ("lines"; "@20" draws a roundel)
 *  - bollards       a row of black steel bollards along points
 *  - timber_swing   pale log A-frame swing with a flat seat and a cradle seat
 *  - timber_climber log posts and rails, a plank deck, a sloping log, a leaning A-frame and a rope net
 *  - skate_ramp     galvanised quarter pipe ("quarter", with guard rail) or "kicker"; you can run up it
 *  - shelter        youth shelter: blue octagonal roof on dark-green posts, bench inside
 *
 * All shapes are simple boxes and tubes so they sit with the rest of the game's look.
 */

const C = (hex) => new THREE.Color(hex);
const GATE_GREEN = C('#1f3b2c'), BRICK = C('#7e4436'), STONE = C('#cfc8b6'), RAIL_WOOD = C('#55432f'), STEEL_GREEN = C('#356247');

function frame(x, z, rot) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return (lx, ly, lz) => [x + lx * c + lz * s, ly, z - lx * s + lz * c];
}

/** Flat polygon (with optional holes) on the ground, world-space UVs. */
function groundPoly(mb, ring, holes, y) {
  const V = (r) => r.map(([x, z]) => new THREE.Vector2(x, z));
  const outer = V(ring), hs = holes.map(V);
  let tris = [];
  try { tris = THREE.ShapeUtils.triangulateShape(outer, hs); } catch { return; }
  const all = [...outer, ...hs.flat()];
  for (const [a, b, c] of tris) {
    const P = (p) => [p.x, y, p.y, p.x, p.y];
    mb.triToward([0, 1, 0], P(all[a]), P(all[b]), P(all[c]));
  }
}

function ellipse(cx, cz, a, b, rot, n = 28) {
  const c = Math.cos(rot), s = Math.sin(rot), out = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, u = Math.cos(t) * a, v = Math.sin(t) * b;
    out.push([cx + u * c + v * s, cz - u * s + v * c]);
  }
  return out;
}

/** Box between two points on the ground plane (rails, bars, kerbs). */
function beam(b, ax, az, bx, bz, y, h, t, col) {
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 0.01) return;
  addBox(b, (ax + bx) / 2, y, (az + bz) / 2, len, h, t, Math.atan2(-(bz - az), bx - ax), col);
}

function brickPier(b, x, z, rot, h = 2.05) {
  const M = models.get('gate_pier');
  if (M) { M.place(x, z, rot, { sy: h / (M.meta.height || 2.05) }); return; }
  b.set(0.9, 0);
  addBox(b, x, 0, z, 0.56, h, 0.56, rot, BRICK);
  addBox(b, x, h, z, 0.7, 0.1, 0.7, rot, STONE);
  addBox(b, x, h + 0.1, z, 0.5, 0.1, 0.5, rot, STONE);
}

/**
 * Vertical-bar steel panel from a to b (gate leaf or railing), y0..y1.
 *
 * The bars are one alpha-textured quad (`barSink`, a 'wire' cut-out: src/core/alphaCoverage.js),
 * not a box per bar. 2 cm boxes every 9–14 cm are thinner than a pixel from a few tens of metres,
 * and without MSAA they aliased into thick diagonal stripes wherever a gate leaf or railing was
 * seen at an angle. The texture's mips average them into an even haze instead. The top and bottom
 * rails stay solid.
 */
let barSink = null;
function barPanel(b, ax, az, bx, bz, y0, y1, col, gap = 0.13) {
  b.set(0.55, 0.3);
  beam(b, ax, az, bx, bz, y0, 0.06, 0.05, col);
  beam(b, ax, az, bx, bz, y1 - 0.06, 0.06, 0.05, col);
  const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / gap));
  if (barSink) {
    // u counts bars: one texture period per bar, bars centred on u = 0, 1 … n (a to b), v runs up
    const ya = y0, yb = y1 + 0.02;
    barSink.quad([ax, ya, az, 0, 0], [bx, ya, bz, n, 0], [bx, yb, bz, n, 1], [ax, yb, az, 0, 1], col);
    return;
  }
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    addBox(b, x, y0, z, 0.022, y1 - y0 + 0.08, 0.022, 0, col);
  }
}

/** One bar per texture period, centred on u = 0: white, tinted by the vertex colour. */
function barTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 4;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 6, 4); ctx.fillRect(58, 0, 6, 4); // 12/64 of the period: ~2 cm bars at 11 cm
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * leaves: gets { x, z, b, bars, segs, wings } for the gate's open leaves (wings: where its railings
 * stop, [x, z, outwards x, z], for World.closeParkEdge to join up). They're kept out of the merged
 * landmarks mesh, in a mesh of their own: when the keeper locks up at night (src/game/DayNight.js)
 * the closed pair takes their place, and these are hidden (or the gate would be there twice).
 */
function parkGate(b, e, x, z, rot, collision, leaves) {
  const T = frame(x, z, rot);
  const open = e.width || 3.2, half = open / 2;
  const [wl, wr] = e.wings || [2.5, 2.5];
  const at = (lx, lz) => { const p = T(lx, 0, lz); return [p[0], p[2]]; };
  const leaf = { x, z, b: new PB(), bars: new MeshBuilder(), segs: [], wings: [] };
  leaves.push(leaf);
  for (const s of [-1, 1]) {
    const [px, pz] = at(s * (half + 0.28), 0);
    brickPier(b, px, pz, rot);
    collision.addCircle(px, pz, 0.4, 2.3);
    // gate leaves stand open, folded back against the railings inside the park
    const [hx, hz] = at(s * (half - 0.02), -0.15), [tx, tz] = at(s * (half - 0.02), -0.15 - half + 0.05);
    const sink = barSink;
    barSink = leaf.bars;
    barPanel(leaf.b, hx, hz, tx, tz, 0.08, 1.85, GATE_GREEN);
    barSink = sink;
    leaf.segs.push(collision.addSegment(hx, hz, tx, tz, { h: 1.85 }));
    // railings out to the neighbouring gardens
    const w = s < 0 ? wl : wr, end = at(s * (half + 0.56 + Math.max(0, w)), 0), o = at(0, 0), far = at(s, 0);
    leaf.wings.push([...end, far[0] - o[0], far[1] - o[1]]);
    if (w > 0.2) {
      const [ax, az] = at(s * (half + 0.56), 0), [bx, bz] = at(s * (half + 0.56 + w), 0);
      barPanel(b, ax, az, bx, bz, 0.05, 1.8, GATE_GREEN);
      for (const [qx, qz] of [[bx, bz]]) { b.set(0.55, 0.3); addBox(b, qx, 0, qz, 0.08, 1.9, 0.08, rot, GATE_GREEN); }
      collision.addSegment(ax, az, bx, bz, { h: 1.8 });
    }
  }
}

function postRail(b, pts, collision) {
  b.set(0.92, 0);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 2.4));
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
      addBox(b, x0, 0, z0, 0.13, 1.2, 0.13, Math.atan2(-(bz - az), bx - ax), RAIL_WOOD);
      for (const y of [0.32, 0.66, 1.0]) beam(b, x0, z0, x1, z1, y, 0.1, 0.045, RAIL_WOOD);
    }
    collision.addSegment(ax, az, bx, bz, { h: 1.2, vault: true });
  }
  const [lx, lz] = pts.at(-1);
  addBox(b, lx, 0, lz, 0.13, 1.2, 0.13, 0, RAIL_WOOD);
}

function fieldGate(b, x, z, rot, w, collision, leaves) {
  // timber gate posts either side of the opening, the leaf swung open into the field (and, where the
  // keeper locks it at night, the same leaf shut: src/game/DayNight.js shows one or the other)
  const T = frame(x, z, rot);
  const at = (lx, lz) => { const p = T(lx, 0, lz); return [p[0], p[2]]; };
  b.set(0.92, 0);
  for (const s of [-1, 1]) {
    const [px, pz] = at(s * (w / 2 + 0.08), 0);
    addBox(b, px, 0, pz, 0.16, 1.35, 0.16, rot, RAIL_WOOD);
    collision.addCircle(px, pz, 0.15, 1.4);
  }
  const L = w - 0.1;
  const drawLeaf = (pb, h, t) => {
    const [hx, hz] = at(...h), [tx, tz] = at(...t);
    pb.set(0.92, 0);
    for (const y of [0.15, 0.45, 0.75, 1.05]) beam(pb, hx, hz, tx, tz, y, 0.08, 0.04, RAIL_WOOD);
    addBox(pb, tx, 0.1, tz, 0.07, 1.05, 0.07, rot, RAIL_WOOD);
    addBox(pb, hx, 0.1, hz, 0.07, 1.05, 0.07, rot, RAIL_WOOD);
    tube(pb, T(h[0], 0.2, h[1]), T(t[0], 1.05, t[1]), 0.03, RAIL_WOOD, 4); // diagonal brace
    return [hx, hz, tx, tz];
  };
  const leaf = { x, z, b: new PB(), bars: new MeshBuilder(), shut: new PB(), segs: [], rot, timber: w };
  const open = drawLeaf(leaf.b, [-w / 2 + 0.05, -0.1], [-w / 2 + 0.05, -0.1 - L]);
  drawLeaf(leaf.shut, [-w / 2 + 0.05, 0], [w / 2 - 0.05, 0]);
  leaf.segs.push(collision.addSegment(...open));
  leaves.push(leaf);
}

function signBoard(b, x, z, rot, e, collision) {
  const T = frame(x, z, rot);
  const W = e.width || 1.4, H = e.height || 0.9, y0 = e.base || 1.15;
  const notice = e.style === 'notice';
  const postCol = notice ? C('#2b2f2c') : GATE_GREEN;
  b.set(0.6, 0.2);
  for (const s of [-1, 1]) {
    const p = T(s * (W / 2 + 0.06), 0, 0);
    addBox(b, p[0], 0, p[2], 0.09, y0 + H + 0.12, 0.09, rot, postCol);
  }
  const c = T(0, 0, 0);
  addBox(b, c[0], y0 - 0.05, c[2], W + 0.1, H + 0.1, 0.06, rot, postCol);
  // the face: pale panel with a coloured header strip; the real text is too small to read
  b.set(0.5, 0);
  const f = T(0, 0, 0.035);
  addBox(b, f[0], y0, f[2], W, H, 0.012, rot, C(notice ? '#e9e6da' : '#f3f3ef'));
  const h = T(0, 0, 0.043);
  addBox(b, h[0], y0 + H - 0.2, h[2], W, 0.16, 0.012, rot, notice ? C('#2f5e4a') : C('#2a6a3c'));
  collision.addCircle(c[0], c[2], 0.3 + W * 0.3, 2.5);
}

/**
 * Kick wall (rebound wall) at the end of a games court: a solid teal steel panel between
 * posts, with a goal outline and target circles painted on the face (local +z). No lettering.
 */
function kickWall(b, x, z, rot, e, collision) {
  const T = frame(x, z, rot);
  const W = e.width || 5, H = e.height || 2.4;
  const teal = C(e.color || '#1d8a84'), postCol = C('#2b2f2c'), white = C('#f1f3ef');
  b.set(0.55, 0.25);
  for (const s of [-1, 0, 1]) {
    const p = T(s * (W / 2 + 0.05), 0, -0.08);
    addBox(b, p[0], 0, p[2], 0.1, H + 0.15, 0.1, rot, postCol);
  }
  const c = T(0, 0, 0);
  addBox(b, c[0], 0.08, c[2], W, H - 0.08, 0.1, rot, teal);
  addBox(b, c[0], H, c[2], W + 0.12, 0.06, 0.14, rot, postCol);
  // painted face: goal outline, and three target circles above it
  b.set(0.5, 0);
  const paint = (lx, ly, w, h) => { const p = T(lx, 0, 0.056); addBox(b, p[0], ly, p[2], w, h, 0.008, rot, white); };
  const gw = Math.min(3, W - 0.6), gh = 1.2;
  paint(-gw / 2, 0.1, 0.07, gh); paint(gw / 2, 0.1, 0.07, gh); paint(0, 0.1 + gh, gw + 0.07, 0.07);
  for (const [cx, cy, r] of [[-W / 2 + 0.75, 1.75, 0.32], [0, 1.85, 0.26], [W / 2 - 0.75, 1.75, 0.32]]) {
    const n = 18;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, lx = cx + Math.cos(a) * r, ly = cy + Math.sin(a) * r;
      paint(lx, ly - 0.03, 0.12, 0.06);
    }
  }
  const [ax, , az] = T(-W / 2 - 0.05, 0, 0), [bx, , bz] = T(W / 2 + 0.05, 0, 0);
  collision.addSegment(ax, az, bx, bz, { h: H, vault: false });
}

function store(b, x, z, rot, L, W, collision) {
  const T = frame(x, z, rot);
  b.set(0.9, 0);
  addBox(b, x, 0, z, L + 0.2, 0.35, W + 0.2, rot, C('#2b2a28'));
  b.set(0.55, 0.12);
  addBox(b, x, 0.35, z, L, 2.0, W, rot, STEEL_GREEN);
  addBox(b, x, 2.35, z, L + 0.12, 0.1, W + 0.12, rot, C('#264e3d'));
  for (let i = 1; i < Math.round(L / 0.3); i++) {
    const p = T(-L / 2 + i * 0.3, 0, W / 2 + 0.01);
    addBox(b, p[0], 0.4, p[2], 0.05, 1.9, 0.03, rot, C('#28503f'));
  }
  const c = [[-L / 2, -W / 2], [L / 2, -W / 2], [L / 2, W / 2], [-L / 2, W / 2]].map(([u, v]) => { const q = T(u, 0, v); return [q[0], q[2]]; });
  collision.addPolygon([c], 2.6);
  return c;
}

function flowerIsland(lawn, bedSoil, edge, b, cx, cz, a, bb, rot) {
  const outer = ellipse(cx, cz, a, bb, rot);
  groundPoly(lawn, outer, [], 0.05);
  // concrete edging around the lawn
  b.set(0.85, 0);
  for (let i = 0; i < outer.length; i++) {
    const [ax, az] = outer[i], [bx, bz] = outer[(i + 1) % outer.length];
    beam(b, ax, az, bx, bz, 0, 0.09, 0.16, C('#bdb9b0'));
  }
  // planted bed: dark soil with clumps of bedding plants
  const bed = ellipse(cx, cz, a * 0.55, bb * 0.32, rot, 20);
  groundPoly(bedSoil, bed, [], 0.065);
  const cols = ['#c0262d', '#d9b21f', '#b0336b', '#f0e6d8', '#c0262d'];
  const c = Math.cos(rot), s = Math.sin(rot);
  let k = 0;
  for (let u = -a * 0.5; u <= a * 0.5; u += 0.42) {
    for (let v = -bb * 0.25; v <= bb * 0.25; v += 0.42) {
      if ((u / (a * 0.55)) ** 2 + (v / (bb * 0.32)) ** 2 > 0.85) continue;
      const x = cx + u * c + v * s, z = cz - u * s + v * c;
      b.set(0.8, 0);
      addBox(b, x, 0.06, z, 0.3, 0.16, 0.3, k * 0.7, C('#3f6a2a'));
      addBox(b, x, 0.2, z, 0.24, 0.08, 0.24, k * 0.7, C(cols[k % cols.length]));
      k++;
    }
  }
}

/**
 * The new park pavilion (built 2019; café unit "The Glass Nook" from 2026). Footprint and
 * layout come from the May 2025 aerial; looks from the Arcus / Halton Council photos:
 * a pale grey brick block with a dark fascia (keeper's store, public WCs), a glass
 * viewing box under a deep, dark flat roof with a fan on top, and a pale paved terrace
 * with a shallow step and handrails onto the tarmac. Local frame: +x east, +z south,
 * origin at the south-east corner of the brick block.
 */
function glassPavilion(b, gl, paving, face, atlas, terrain, x, z, rot, collision) {
  const T = frame(x, z, rot);
  const box = (lx, y, lz, w, h, d, col) => { const p = T(lx, 0, lz); addBox(b, p[0], y, p[2], w, h, d, rot, col); };
  const pt = (lx, lz) => { const p = T(lx, 0, lz); return [p[0], p[2]]; };
  const BRICKG = C('#433f3d'), FASCIA = C('#44474c'), FRAME = C('#3a3e43'), SHUT = C('#8d9196'), FLOOR = 0.3, STEEL = C('#c3c7c9'); // dark brick, grey cladding (Arcus / HBC photos)

  // raised terrace of pale slabs, two broad steps with dark nosings down to the tarmac on the
  // south and east sides, and a ramp down the west side, beside the low brick wall; you can walk
  // up onto it.
  // The real ground (LiDAR, terrain.js) falls 0.2–0.6 m from the building to the tarmac in front,
  // most at the west end. The building stays level; the terrace falls gently from the café front
  // to its edge, so the steps come down onto the tarmac all along, and the ramp runs from the
  // terrace's level by the building down to the ground at its south end. fall(lx, lz): how far
  // below the building's level the terrace is there (0 on a flat map). Slabs, steps and kerbs
  // come in ~1 m pieces so they bend with it.
  const clamp = (v, a, c) => (v < a ? a : v > c ? c : v);
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const local = (wx, wz) => [(wx - x) * cr - (wz - z) * sr, (wx - x) * sr + (wz - z) * cr];
  const RAMP_E = -11.58; // the ramp is west of this, the terrace east of it
  const rampT = (lz) => clamp((lz - 0.5) / 6, 0, 1); // 0 at the top (by the building), 1 at its foot
  let level = null;
  const rel = (lx, lz) => { const p = T(lx, 0, lz); return terrain.ground(p[0], p[2]) - level; };
  const fall = (lx, lz) => {
    if (!terrain?.grid) return 0;
    level ??= terrain.ground(x, z);
    if (lx < RAMP_E) {
      const t = rampT(lz);
      return Math.max(Math.min(0, rel(clamp(lx, -16.5, -11.5), 6.6)) * t, rel(clamp(lx, -16.5, -11.5), clamp(lz, 0.5, 6.5)) + 0.03 - FLOOR * (1 - t));
    }
    const tx = clamp(lx, -11.5, 13.45), tz = clamp(lz, 0, 7.95);
    const front = Math.min(0, rel(tx, 8.0)) * clamp((tz - 2.4) / 5.1, 0, 1);
    const east = Math.min(0, rel(13.5, tz)) * clamp((tx - 11.9) / 1.1, 0, 1);
    // never under the ground (the LiDAR has a low hump in front of the café)
    return Math.max(Math.min(front, east), rel(clamp(tx, -11.5, 13), clamp(tz, 0, 7.5)) + 0.04 - FLOOR);
  };
  const atFall = (wx, wz) => { const d = fall(...local(wx, wz)); return level + d; };
  const PALE = C('#b6b1a8'), NOSE = C('#2a2b2d');
  const slabs = (lx0, lz0, lx1, lz1, y) => { // y(lx, lz): the surface's height before the fall
    const nx = Math.max(1, Math.ceil(lx1 - lx0 - 0.01)), nz = Math.max(1, Math.ceil(lz1 - lz0 - 0.01));
    const V = (i, j) => { const lx = lx0 + ((lx1 - lx0) * i) / nx, lz = lz0 + ((lz1 - lz0) * j) / nz, p = T(lx, y(lx, lz), lz); return [p[0], p[1], p[2], p[0], p[2]]; };
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) paving.quadToward([0, 1, 0], V(i, j), V(i + 1, j), V(i + 1, j + 1), V(i, j + 1));
  };
  const run = (ax, az, bx2, bz, y, h, t, col) => { // a box along local x or z, in ~1 m pieces
    const alongX = Math.abs(bx2 - ax) > Math.abs(bz - az), len = Math.hypot(bx2 - ax, bz - az), n = Math.max(1, Math.ceil(len - 0.01));
    for (let i = 0; i < n; i++) box(ax + ((bx2 - ax) * (i + 0.5)) / n, y, az + ((bz - az) * (i + 0.5)) / n, alongX ? len / n : t, h, alongX ? t : len / n, col);
  };
  const rampY = (lx, lz) => FLOOR * (1 - rampT(lz));
  const pm = paving.mark(), bm = b.mark();
  slabs(-11.5, 0, 13, 7.5, () => FLOOR);
  slabs(-11.5, 7.5, 13.45, 7.95, () => FLOOR / 2);
  slabs(13, 0, 13.45, 7.5, () => FLOOR / 2);
  slabs(-16.5, 0.5, RAMP_E, 6.5, rampY);
  const terrace = [pt(-11.5, 0), pt(13, 0), pt(13, 7.5), pt(-11.5, 7.5)];
  const on = (y) => (wx, wz) => { const [lx, lz] = local(wx, wz); return y(lx, lz) + fall(lx, lz); };
  terrain?.addPlatform(terrace, on(() => FLOOR), { x, z });
  terrain?.addPlatform([pt(-11.5, 7.5), pt(13, 7.5), pt(13, 0), pt(13.45, 0), pt(13.45, 7.95), pt(-11.5, 7.95)], on(() => FLOOR / 2), { x, z });
  terrain?.addPlatform([pt(-16.5, 0.5), pt(-11.5, 0.5), pt(-11.5, 6.5), pt(-16.5, 6.5)], on(rampY), { x, z });
  b.set(0.9, 0);
  run(-11.5, 7.5, 13, 7.5, 0, FLOOR, 0.06, PALE);
  run(13, 0, 13, 7.5, 0, FLOOR, 0.06, PALE);
  run(-11.5, 7.95, 13.45, 7.95, 0, FLOOR / 2, 0.06, PALE);
  run(13.45, 0, 13.45, 7.95, 0, FLOOR / 2, 0.06, PALE);
  run(-11.53, 0, -11.53, 7.5, 0, FLOOR, 0.08, PALE); // the terrace's west edge, above the ramp
  run(-11.53, 7.5, -11.53, 7.95, 0, FLOOR / 2, 0.08, PALE);
  run(-16.5, 0.53, RAMP_E - 0.01, 0.53, 0, FLOOR, 0.06, PALE); // the ramp's top end, by the bin enclosure (its foot is at the ground)
  b.set(0.6, 0);
  run(-11.5, 7.42, 13, 7.42, FLOOR - 0.01, 0.02, 0.12, NOSE); // nosings
  run(-11.5, 7.87, 13.45, 7.87, FLOOR / 2 - 0.01, 0.02, 0.12, NOSE);
  run(12.92, 0, 12.92, 7.5, FLOOR - 0.01, 0.02, 0.12, NOSE);
  run(13.37, 0, 13.37, 7.95, FLOOR / 2 - 0.01, 0.02, 0.12, NOSE);
  b.set(0.25, 0.85);
  for (const lx of [5.2, 10.6]) {
    tube(b, T(lx, FLOOR + 0.95, 6.6), T(lx, 0.95, 8.4), 0.025, STEEL, 6);
    for (const [lz, y] of [[6.6, FLOOR], [8.4, 0]]) tube(b, T(lx, y, lz), T(lx, y + 0.95, lz), 0.025, STEEL, 6);
  }
  paving.rigid(pm, x, z, { at: atFall });
  b.rigid(bm, x, z, { at: atFall, feet: true });

  // brick block: keeper's store, WCs and the café kitchen
  const H = 3.3;
  b.set(0.85, 0);
  box(-4.25, 0, -3.5, 16.5, H, 7, BRICKG);
  for (let y = 0.15; y < H - 0.5; y += 0.15) box(-4.25, y, -3.5, 16.52, 0.012, 7.02, C('#55504d')); // lighter mortar courses
  b.set(0.6, 0.1);
  box(-4.25, H - 0.5, -3.5, 16.7, 0.62, 7.2, FASCIA);
  box(-4.25, H + 0.1, -3.5, 16.4, 0.04, 6.9, C('#3c3f43')); // roof membrane
  // south face: wide shutter door (keeper's store), two WC doors, a dark window, a blank sign panel
  box(-9.6, 0.02, 0.02, 3.0, 2.55, 0.06, SHUT);
  for (let y = 0.15; y < 2.5; y += 0.12) box(-9.6, y, 0.06, 2.92, 0.015, 0.02, C('#7a7e83'));
  for (const lx of [-5.4, -3.6]) { box(lx, FLOOR, 0.02, 1.0, 2.1, 0.06, FRAME); box(lx, FLOOR + 0.05, 0.05, 0.9, 2.0, 0.03, C('#3d4247')); }
  box(-1.4, 0.9, 0.02, 0.7, 1.9, 0.06, C('#1e2022')); // tall dark louvred panel
  for (let y = 1.0; y < 2.7; y += 0.12) box(-1.4, y, 0.06, 0.62, 0.02, 0.02, C('#3a3d40'));
  // entrance: glazed door between two navy timber panels lettered "crow wood park" (photos)
  box(2.1, FLOOR, 0.02, 1.1, 2.3, 0.06, FRAME);
  box(2.1, FLOOR + 0.08, 0.06, 0.9, 2.12, 0.02, C('#5d7580'));
  for (const lx of [0.95, 3.25]) {
    box(lx, FLOOR, 0.03, 0.62, 2.5, 0.06, C('#1f2f52'));
    const rect = atlas?.add('pavilion-name', 512, 72, (ctx, w, h) => {
      ctx.fillStyle = '#1f2f52'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f1f1ee'; ctx.font = '400 44px "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('crow wood park', w / 2, h / 2 + 2);
    });
    if (rect) {
      // text runs up the panel, read with the head tilted left
      const y0 = FLOOR + 0.25, y1 = FLOOR + 2.25, hw = 0.13;
      const P = (u, y) => T(lx + u, y, 0.065);
      face.quadToward([Math.sin(rot), 0, Math.cos(rot)],
        [...P(hw, y0), rect.u0, rect.v0], [...P(hw, y1), rect.u1, rect.v0], [...P(-hw, y1), rect.u1, rect.v1], [...P(-hw, y0), rect.u0, rect.v1]);
    }
  }
  // west face: a door (position estimated; it's behind the enclosure). The north (rear) wall is
  // clad in big pale buff blocks right up to the parapet, with no fascia band and no windows
  // showing, and the dark brick turns the north-west corner as a narrow strip (Dec 2026 player
  // photos from the timber play area, looking south-east, and a Dec 2026 video from the garden
  // path behind: a plain pale wall over a dark brick plinth. The 2022 planning render had light
  // grey render and two grilled windows there, and a green wall that wasn't built)
  box(-12.52, FLOOR, -3.5, 0.06, 2.1, 1.0, FRAME);
  {
    const PLINTH = 0.32, ROWS = 7, rowH = (H + 0.12 - PLINTH) / ROWS, BLK = 0.9, x0 = -12.0, x1 = 4.0;
    b.set(0.9, 0);
    box((x0 + x1) / 2, 0, -7.06, x1 - x0, H + 0.12, 0.08, C('#a29c8f')); // joints (fine, barely there in the video)
    b.set(0.85, 0);
    box((x0 + x1) / 2, 0, -7.11, x1 - x0, PLINTH, 0.04, BRICKG); // dark brick plinth
    b.set(0.9, 0);
    const BUFF = C('#aba597');
    for (let r = 0; r < ROWS; r++) {
      for (let bx0 = x0 - (r % 2 ? BLK / 2 : 0); bx0 < x1; bx0 += BLK) {
        const a = Math.max(x0, bx0), c = Math.min(x1, bx0 + BLK);
        if (c - a < 0.05) continue;
        const k = 0.975 + 0.05 * ((Math.sin(r * 12.9898 + bx0 * 78.233) * 43758.5453) % 1 + 1) % 1; // per-block shade
        box((a + c) / 2, PLINTH + r * rowH + 0.004, -7.11, c - a - 0.008, rowH - 0.008, 0.02, BUFF.clone().multiplyScalar(k));
      }
    }
    b.set(0.85, 0);
    box(-12.3, 0, -6.8, 0.6, H + 0.12, 0.66, BRICKG); // brick return at the north-west corner
    for (let y = 0.15; y < H; y += 0.15) box(-12.3, y, -6.8, 0.62, 0.012, 0.68, C('#55504d'));
    b.set(0.5, 0.3);
    box(2.6, 0, -7.17, 0.1, H + 0.05, 0.1, FASCIA); // downpipe
  }
  // CCTV camera on the fascia at the south-west corner (photo: dark dome at the roof corner)
  b.set(0.4, 0.4);
  box(-12.72, H - 0.12, -0.35, 0.16, 0.06, 0.16, C('#2b2d30'));
  tube(b, T(-12.72, H - 0.12, -0.35), T(-12.72, H - 0.3, -0.35), 0.07, C('#2b2d30'), 8);

  // glass viewing box under a deep dark roof
  const gx0 = 4.0, gx1 = 11.9, gz0 = -5.4, gz1 = 2.4, GH = 3.0;
  b.set(0.6, 0.15);
  box((gx0 + gx1) / 2, 0, (gz0 + gz1) / 2, gx1 - gx0 + 0.1, FLOOR + 0.02, gz1 - gz0 + 0.1, C('#9c9890'));
  box(8.25, GH + 0.2, -1.5, 8.5, 0.42, 9.0, FASCIA); // roof slab with ~0.6 m overhang
  box(8.25, GH + 0.18, -1.5, 8.3, 0.03, 8.8, C('#55585c')); // soffit
  box(7.6, GH + 0.62, -1.9, 1.2, 0.6, 1.2, C('#c9ccce')); // roof extract fan
  box(7.6, GH + 1.22, -1.9, 0.9, 0.08, 0.9, C('#a9adb0'));
  terrain?.addPlatform([pt(gx0, gz0), pt(gx1, gz0), pt(gx1, gz1), pt(gx0, gz1)], FLOOR + 0.02, { x, z }); // café floor
  b.set(0.5, 0.2);
  for (const [cx, cz] of [[gx1, gz1], [gx1, gz0], [gx0 + 0.15, gz1]]) box(cx, 0, cz, 0.3, GH + 0.2, 0.3, FASCIA); // chunky clad corner posts
  // each glazed side: shutter housing tucked under the roof edge, sill, transom, mullions, glass
  const side = (ax, az, bx2, bz, gap) => {
    const len = Math.hypot(bx2 - ax, bz - az), n = Math.max(1, Math.round(len / 1.3));
    const A = pt(ax, az), B = pt(bx2, bz);
    b.set(0.5, 0.35);
    beam(b, ...A, ...B, GH - 0.28, 0.3, 0.22, SHUT);
    beam(b, ...A, ...B, FLOOR, 0.1, 0.09, FRAME);
    beam(b, ...A, ...B, GH - 0.38, 0.08, 0.08, FRAME);
    b.set(0.5, 0);
    beam(b, ...A, ...B, 1.15, 0.05, 0.1, C('#e9ecec')); // white dot manifestation band on the glass
    for (let i = 0; i <= n; i++) {
      const t = i / n, px = A[0] + (B[0] - A[0]) * t, pz = A[1] + (B[1] - A[1]) * t;
      addBox(b, px, FLOOR, pz, 0.08, GH - FLOOR, 0.08, rot, FRAME);
    }
    // glass panes (left out across an open doorway)
    const segs = gap ? [[0, gap[0]], [gap[1], 1]] : [[0, 1]];
    for (const [t0, t1] of segs) {
      const P = (t, y) => [A[0] + (B[0] - A[0]) * t, y, A[1] + (B[1] - A[1]) * t];
      gl.quadToward([-(B[1] - A[1]), 0, B[0] - A[0]], P(t0, FLOOR + 0.05), P(t1, FLOOR + 0.05), P(t1, GH - 0.4), P(t0, GH - 0.4));
      const [p0, , q0] = P(t0, 0), [p1, , q1] = P(t1, 0);
      collision.addSegment(p0, q0, p1, q1);
    }
  };
  side(gx0, gz1, gx1, gz1, [0.42, 0.62]); // south front with open double doors onto the terrace
  side(gx1, gz1, gx1, gz0);
  side(gx1, gz0, gx0, gz0);
  side(gx0, gz0 + 5.4, gx0, gz1); // west, the bit not against the brick block
  // inside: light floor, a counter and café tables with orange and green chairs (as in the photos)
  b.set(0.7, 0);
  box(8, FLOOR, -4.7, 4.5, 1.0, 0.7, C('#e8e6e0'));
  box(8, FLOOR + 1.0, -4.7, 4.6, 0.05, 0.8, C('#8a6a48'));
  const chair = (cx, cz, col) => { box(cx, FLOOR, cz, 0.42, 0.46, 0.42, col); box(cx, FLOOR + 0.46, cz + 0.18, 0.42, 0.42, 0.06, col); };
  let k = 0;
  for (const [tx, tz] of [[5.8, -2.2], [9.6, -2.2], [5.8, 0.8], [9.6, 0.8]]) {
    b.set(0.6, 0);
    box(tx, FLOOR + 0.7, tz, 1.1, 0.05, 0.75, C('#c9a77c'));
    box(tx, FLOOR, tz, 0.08, 0.7, 0.08, FRAME);
    for (const s of [-1, 1]) chair(tx + s * 0.8, tz, k++ % 2 ? C('#3fae3c') : C('#e8761f'));
    const c = pt(tx, tz); collision.addCircle(c[0], c[1], 0.7, 1);
  }
  collision.addPolygon([[pt(-12.6, -7.1), pt(4.05, -7.1), pt(4.05, 0.1), pt(-12.6, 0.1)]], H + 0.2);
  // Bin / plant enclosure at the west end (footprint from the aerial). Dec 2026 player photos
  // from the timber play area: a low dark-brick wall with a darker coping course, black steel bar
  // panels on top between slim black posts up to ~2.5 m, and a tall square brick pier at its
  // south-west corner. The low wall carries on south past the pier along the ramp. The south
  // side, facing the ramp, is closed by black bar panels right down to the ground with no brick
  // wall under them (Paddy, Dec 2026).
  const BLACK = C('#1d1f21'), MORTAR = C('#55504d'), COPING = C('#363331'), LOW = 1.35, TOP = 2.6;
  const wall = (ax, az, bx2, bz, h) => {
    const ns = Math.abs(bz - az) > Math.abs(bx2 - ax), len = Math.hypot(bx2 - ax, bz - az), cx = (ax + bx2) / 2, cz = (az + bz) / 2;
    const run = (l, t, y, hh, col) => box(cx, y, cz, ns ? t : l, hh, ns ? l : t, col); // l along the wall, t across it
    b.set(0.85, 0);
    run(len, 0.33, 0, h, BRICKG);
    for (let y = 0.15; y < h - 0.1; y += 0.15) run(len + 0.02, 0.35, y, 0.012, MORTAR);
    run(len + 0.04, 0.37, h, 0.08, COPING);
  };
  wall(-16.5, -5, -12.5, -5, LOW);
  wall(-16.5, -5, -16.5, 0.5, LOW);
  const wm = b.mark();
  wall(-16.67, 0.95, -16.67, 6.5, 0.9); // along the ramp, south of the pier: it falls with the ramp
  b.rigid(wm, x, z, { at: atFall, feet: true });
  barPanel(b, ...pt(-16.4, -5), ...pt(-12.6, -5), LOW + 0.08, TOP, BLACK, 0.07);
  barPanel(b, ...pt(-16.5, -4.9), ...pt(-16.5, 0.05), LOW + 0.08, TOP, BLACK, 0.07);
  b.set(0.55, 0.3);
  for (const [px, pz] of [[-16.5, -5], [-15.2, -5], [-13.9, -5], [-12.65, -5], [-16.5, -3.7], [-16.5, -2.4], [-16.5, -1.1]]) box(px, LOW, pz, 0.07, TOP - LOW + 0.04, 0.07, BLACK);
  barPanel(b, ...pt(-16.05, 0.1), ...pt(-12.5, 0.1), 0, TOP, BLACK, 0.07); // the front, pier to building
  for (const px of [-16.0, -14.83, -13.67, -12.55]) box(px, 0, 0.1, 0.07, TOP + 0.04, 0.07, BLACK);
  b.set(0.85, 0);
  const PIER = 3.15;
  box(-16.5, 0, 0.5, 0.9, PIER, 0.9, BRICKG);
  for (let y = 0.15; y < PIER - 0.1; y += 0.15) box(-16.5, y, 0.5, 0.92, 0.012, 0.92, MORTAR);
  box(-16.5, PIER, 0.5, 0.98, 0.08, 0.98, COPING);
  collision.addSegment(...pt(-16.5, -5), ...pt(-12.5, -5), { h: TOP });
  collision.addSegment(...pt(-16.5, -5), ...pt(-16.5, 0.05), { h: TOP });
  collision.addSegment(...pt(-16.05, 0.1), ...pt(-12.5, 0.1), { h: TOP });
  collision.addSegment(...pt(-16.67, 0.95), ...pt(-16.67, 6.5), { h: 0.98, vault: true });
  collision.addPolygon([[pt(-16.95, 0.05), pt(-16.05, 0.05), pt(-16.05, 0.95), pt(-16.95, 0.95)]], PIER);
  return [pt(-17.0, -7.2), pt(13.1, -7.2), pt(13.1, 8.0), pt(-17.0, 8.0)];
}

const PALE_TIMBER = C('#c9b17c'), GALV = C('#b9bdbf'), GALV_DARK = C('#8f9496');

/** Log between two points (pale pressure-treated timber, as in the play-area photos). */
const log = (b, a, c, r = 0.09) => tube(b, a, c, r, PALE_TIMBER, 7);

/**
 * Timber A-frame swing: weathered log legs splayed across the beam, a galvanised steel tube beam
 * and one black rope nest seat on chains (Dec 2026 player photos: no cross braces, grass mats
 * worn through underneath). The 2015 Street View had a flat seat and a cradle seat here.
 */
function timberSwing(b, x, z, rot, e, collision) {
  const T = frame(x, z, rot), L = e.length || 3.6, H = e.height || 2.4, sp = 0.95;
  const AGED = C('#8a8572'); // weathered grey timber
  b.set(0.9, 0);
  for (const s of [-1, 1]) {
    const lx = (s * L) / 2;
    tube(b, T(lx, 0, -sp), T(lx, H + 0.12, 0.05), 0.085, AGED, 7);
    tube(b, T(lx, 0, sp), T(lx, H + 0.12, -0.05), 0.085, AGED, 7);
    for (const lz of [-sp, sp]) { const p = T(lx, 0, lz); collision.addCircle(p[0], p[2], 0.1, H); }
  }
  b.set(0.35, 0.85);
  tube(b, T(-L / 2 - 0.1, H, 0), T(L / 2 + 0.1, H, 0), 0.055, GALV, 10);
  for (const s of [-1, 1]) { const p = T((s * L) / 2, H - 0.12, 0); addBox(b, p[0], p[1], p[2], 0.2, 0.24, 0.16, rot, GALV_DARK); } // clamp brackets
  // the seat swings, so the playground kit draws it (src/game/playground)
  return { type: 'swing', x, z, rot, H, color: '#7d8285', timber: true, seats: [{ lx: 0, kind: 'nest' }] };
}

/**
 * Timber climbing trail: log posts with rails, a plank deck, a sloping log, a leaning A-frame and a net.
 * The deck and the log are walkable (terrain platforms); you get up by walking up the log or
 * climbing the A-frame or the net (src/game/playground), and down by jumping off.
 */
function timberClimber(b, x, z, rot, e, collision, terrain, hardMask) {
  const T = frame(x, z, rot);
  b.set(0.85, 0);
  const posts = [[-2.4, -0.9, 2.3], [-2.4, 0.9, 2.5], [0, -0.9, 2.6], [0, 0.9, 2.2], [2.4, -0.9, 2.0], [2.4, 0.9, 2.4]];
  for (const [lx, lz, h] of posts) { log(b, T(lx, 0, lz), T(lx, h, lz)); const p = T(lx, 0, lz); collision.addCircle(p[0], p[2], 0.12, h); }
  for (const lz of [-0.9, 0.9]) for (const y of [0.55, 1.75]) log(b, T(-2.4, y, lz), T(2.4, y, lz), 0.055);
  for (const lx of [-2.4, 0, 2.4]) log(b, T(lx, 1.15, -0.9), T(lx, 1.15, 0.9), 0.055);
  // plank deck along both bays
  for (let i = 0; i < 18; i++) { const p = T(-2.25 + i * 0.27, 0, 0); addBox(b, p[0], 1.15, p[2], 0.22, 0.05, 1.8, rot, PALE_TIMBER); }
  const pt = (lx, lz) => { const p = T(lx, 0, lz); return [p[0], p[2]]; };
  const deck = [pt(-2.45, -0.95), pt(2.45, -0.95), pt(2.45, 0.95), pt(-2.45, 0.95)];
  terrain?.addPlatform(deck, 1.2, { x, z });
  hardMask?.polygon(deck);
  // the long rails keep you on the deck (and off it from the ground); the ends are open
  for (const lz of [-0.95, 0.95]) collision.addSegment(...pt(-2.4, lz), ...pt(2.4, lz), { h: 1.9 });
  // walk up (or down) the sloping log: 1.2 m at the deck down to its foot
  const c = Math.cos(rot), s = Math.sin(rot);
  const ax = 2.42, az = 0, bx = 5.6, bz = 0.3, len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
  const beam = [pt(ax - uz * 0.27, az + ux * 0.27), pt(bx - uz * 0.27, bz + ux * 0.27), pt(bx + uz * 0.27, bz - ux * 0.27), pt(ax + uz * 0.27, az - ux * 0.27)];
  terrain?.addPlatform(beam, (wx, wz) => {
    const lx = (wx - x) * c - (wz - z) * s, lz = (wx - x) * s + (wz - z) * c;
    const t = Math.max(0, Math.min(1, ((lx - ax) * ux + (lz - az) * uz) / len));
    return 1.2 + (0.2 - 1.2) * t;
  }, { x, z });
  hardMask?.polygon(beam);
  // long sloping log down from the deck, and a leaning A-frame with rungs at the far end
  log(b, T(2.4, 1.15, 0), T(5.6, 0.05, 0.3), 0.13);
  const a = (lz) => [T(-2.4, 0, lz), T(-4.2, 0, lz)];
  for (const lz of [-0.8, 0.8]) { const [top, foot] = a(lz); log(b, foot, [top[0], 2.3, top[2]], 0.08); }
  for (let k = 1; k < 6; k++) { const t = k / 6; const y = 2.3 * t, lx = -4.2 + 1.8 * t; log(b, T(lx, y, -0.8), T(lx, y, 0.8), 0.04); }
  // rope scramble net hung between the middle posts
  b.set(0.9, 0);
  for (let k = 0; k <= 6; k++) tube(b, T(-2.4 + k * 0.4, 1.75, 0.9), T(-2.4 + k * 0.4, 0.1, 1.9), 0.018, C('#4a3f33'), 4);
  for (let k = 1; k <= 3; k++) { const t = k / 4; tube(b, T(-2.4, 1.75 - 1.65 * t, 0.9 + t), T(0, 1.75 - 1.65 * t, 0.9 + t), 0.018, C('#4a3f33'), 4); }
}

/**
 * Galvanised steel skate ramp. style "quarter": a quarter pipe with a deck and a mesh guard rail,
 * the curved face toward local +z; "kicker": a low wedge rising away from local +z. Both are
 * walkable (their surface goes into the terrain height) and solid at the back and sides.
 */
function skateRamp(b, x, z, rot, e, collision, terrain) {
  const T = frame(x, z, rot), W = e.width || (e.style === 'kicker' ? 1.4 : 5.5);
  const pt = (lx, lz) => { const p = T(lx, 0, lz); return [p[0], p[2]]; };
  const prof = [];
  let back, H;
  if (e.style === 'kicker') {
    const Lk = e.length || 2.0; H = e.height || 0.45;
    for (let i = 0; i <= 4; i++) prof.push([Lk / 2 - (Lk * i) / 4, (H * i) / 4]);
    back = -Lk / 2;
  } else {
    H = e.height || 1.2;
    const R = 1.6, run = Math.sqrt(R * R - (R - H) ** 2), front = (e.length || 2.2) / 2;
    for (let i = 0; i <= 10; i++) { const d = (run * i) / 10; prof.push([front - d, R - Math.sqrt(R * R - d * d)]); }
    back = -front;
    prof.push([back, H]);
  }
  const top = (pz) => { // ramp height at local z
    for (let i = 0; i < prof.length - 1; i++) {
      const [z0, y0] = prof[i], [z1, y1] = prof[i + 1];
      if (pz <= z0 && pz >= z1) return y0 + ((y1 - y0) * (z0 - pz)) / (z0 - z1 || 1);
    }
    return 0;
  };
  const ring = [pt(-W / 2, prof[0][0]), pt(W / 2, prof[0][0]), pt(W / 2, back), pt(-W / 2, back)];
  const ride = () => terrain?.addPlatform(ring, (wx, wz) => {
    const dx = wx - x, dz = wz - z;
    return top(dx * Math.sin(rot) + dz * Math.cos(rot));
  }, { x, z });
  const M = models.get(e.style === 'kicker' ? 'skate_kicker' : 'skate_quarter');
  if (M) {
    // the model is fitted to the configured size; you ride the same profile as the built-in version
    const fit = { sx: W / (M.meta.width || W), sy: H / (M.meta.height || H), sz: (e.length || M.meta.length) / (M.meta.length || 1) };
    M.place(x, z, rot, fit);
    M.addColliders(collision, x, z, rot, fit);
    ride();
    return ring;
  }
  // riding surface: quads between profile stations, galvanised with darker seams
  b.set(0.35, 0.75);
  for (let i = 0; i < prof.length - 1; i++) {
    const [z0, y0] = prof[i], [z1, y1] = prof[i + 1];
    const A = T(-W / 2, y0 + 0.01, z0), B = T(W / 2, y0 + 0.01, z0), Cc = T(W / 2, y1 + 0.01, z1), D = T(-W / 2, y1 + 0.01, z1);
    b.quadToward([Math.sin(rot) * (y1 - y0), Math.abs(z0 - z1), Math.cos(rot) * (y1 - y0)], A, B, Cc, D, i % 2 ? GALV : C('#c3c7c9'));
  }
  // side cheeks and back as dark-galvanised plate
  b.set(0.5, 0.6);
  for (const s of [-1, 1]) {
    for (let i = 0; i < prof.length - 1; i++) {
      const [z0, y0] = prof[i], [z1, y1] = prof[i + 1];
      b.quadToward([Math.cos(rot) * s, 0, -Math.sin(rot) * s], T((s * W) / 2, 0, z0), T((s * W) / 2, 0, z1), T((s * W) / 2, y1, z1), T((s * W) / 2, y0, z0), GALV_DARK);
    }
  }
  b.quadToward([-Math.sin(rot), 0, -Math.cos(rot)], T(-W / 2, 0, back), T(W / 2, 0, back), T(W / 2, H, back), T(-W / 2, H, back), GALV_DARK);
  // coping pipe, and on a quarter pipe a guard rail with mesh along the back and sides of the deck
  const lip = e.style === 'kicker' ? back : prof[prof.length - 2][0];
  tube(b, T(-W / 2, H + 0.03, lip), T(W / 2, H + 0.03, lip), 0.035, C('#dfe2e3'), 6);
  if (e.style !== 'kicker') {
    const rz = back + 0.05, dz = prof[prof.length - 2][0];
    const rail = [[-W / 2 + 0.05, dz], [-W / 2 + 0.05, rz], [W / 2 - 0.05, rz], [W / 2 - 0.05, dz]];
    for (let i = 0; i < rail.length - 1; i++) {
      tube(b, T(rail[i][0], H + 1.0, rail[i][1]), T(rail[i + 1][0], H + 1.0, rail[i + 1][1]), 0.025, GALV, 6);
      barPanel(b, ...pt(...rail[i]), ...pt(...rail[i + 1]), H, H + 1.0, GALV, 0.1);
    }
    for (const [lx, lz] of rail) tube(b, T(lx, H, lz), T(lx, H + 1.0, lz), 0.025, GALV, 6);
  }
  // you can run up the face; the back and sides are solid
  ride();
  collision.addSegment(...pt(-W / 2, back), ...pt(W / 2, back));
  for (const s of [-1, 1]) collision.addSegment(...pt((s * W) / 2, back), ...pt((s * W) / 2, prof[0][0] - (e.style === 'kicker' ? 0.6 : 0.4)));
  return ring;
}

/** Youth shelter: blue octagonal roof on dark-green posts, perforated back panels and a bench. */
/** Places to sit on the youth shelter's bench (round the five closed sides), facing the middle. */
function shelterSeats(x, z, rot, e) {
  const T = frame(x, z, rot), R = (e.radius || 2.4) - 0.5, n = 8, out = [];
  for (let k = 3; k < n; k++) {
    const a = ((k + 0.5) / n) * Math.PI * 2 + Math.PI / n, r = R * Math.cos(Math.PI / n);
    const p = T(Math.cos(a) * r, 0, Math.sin(a) * r);
    out.push({ x: p[0], z: p[2], y: 0.47, facing: Math.atan2(-(x - p[0]), -(z - p[2])) });
  }
  return out;
}

function shelter(b, x, z, rot, e, collision) {
  const M = models.get('youth_shelter');
  if (M) {
    const k = (e.radius || 2.4) / (M.meta.radius || 2.3);
    M.place(x, z, rot, { sx: k, sz: k });
    M.addColliders(collision, x, z, rot, { sx: k, sz: k });
    return;
  }
  const T = frame(x, z, rot), R = e.radius || 2.4, H = 2.4, n = 8, BLUE = C(e.color || '#2f5aa8'), POST = C('#22392c');
  const at = (k, r, y = 0) => { const a = (k / n) * Math.PI * 2 + Math.PI / n; return T(Math.cos(a) * r, y, Math.sin(a) * r); };
  b.set(0.5, 0.4);
  for (let k = 0; k < n; k++) {
    const p = at(k, R - 0.1);
    addBox(b, p[0], 0, p[2], 0.1, H, 0.1, rot, POST);
    collision.addCircle(p[0], p[2], 0.1, H);
  }
  // perforated steel panels on the back five sides, the front three left open
  for (let k = 3; k < n; k++) {
    const A = at(k, R - 0.1), B = at(k + 1, R - 0.1);
    barPanel(b, A[0], A[2], B[0], B[2], 0.15, 1.9, POST, 0.07);
    collision.addSegment(A[0], A[2], B[0], B[2]);
  }
  // bench round the inside of the back
  b.set(0.7, 0.1);
  for (let k = 3; k < n; k++) {
    const A = at(k, R - 0.5), B = at(k + 1, R - 0.5);
    beam(b, A[0], A[2], B[0], B[2], 0.45, 0.05, 0.4, C('#3a4a3f'));
    beam(b, A[0], A[2], B[0], B[2], 0, 0.45, 0.06, POST);
  }
  // roof: shallow octagonal cone with an eaves fascia and a ball finial
  b.set(0.45, 0.3);
  const apex = T(0, H + 0.7, 0);
  for (let k = 0; k < n; k++) {
    const A = at(k, R + 0.25, H + 0.05), B = at(k + 1, R + 0.25, H + 0.05);
    b.triToward([(A[0] + B[0]) / 2 - x, 1.5, (A[2] + B[2]) / 2 - z], apex, A, B, BLUE);
    b.triToward([0, -1, 0], A, B, [x, H + 0.05, z], C('#24467f'));
    beam(b, A[0], A[2], B[0], B[2], H - 0.08, 0.14, 0.04, BLUE);
  }
  addBox(b, x, H + 0.68, z, 0.16, 0.16, 0.16, rot, POST);
}

/** Road sign on a single galvanised pole with text from the atlas (legible signs only). */
function roadSign(b, face, atlas, x, z, rot, e, collision) {
  const T = frame(x, z, rot);
  const W = e.width || 0.9, H = e.height || 1.2, y0 = e.base || 1.6;
  const lines = e.lines || [];
  const rect = atlas?.add(`roadsign:${lines.join('|')}`, 256, Math.round(256 * H / W), (ctx, w, h) => {
    ctx.fillStyle = '#fbfbf7'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 10; ctx.strokeRect(9, 9, w - 18, h - 18);
    let y = 22;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const ln of lines) {
      if (ln.startsWith('@')) { // a roundel: red ring with the number in it
        const r = w * 0.3; y += 6;
        ctx.lineWidth = r * 0.24; ctx.strokeStyle = '#d0202a';
        ctx.beginPath(); ctx.arc(w / 2, y + r, r * 0.88, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#111'; ctx.font = `700 ${Math.round(r * 0.95)}px Arial, sans-serif`; ctx.textBaseline = 'middle';
        ctx.fillText(ln.slice(1), w / 2, y + r + 4); ctx.textBaseline = 'top';
        y += r * 2 + 12;
      } else {
        const big = ln === ln.toUpperCase();
        const px = big ? 44 : 26;
        ctx.fillStyle = '#111'; ctx.font = `700 ${px}px Arial, sans-serif`;
        ctx.fillText(ln, w / 2, y, w - 30);
        y += px + 8;
      }
    }
  });
  b.set(0.45, 0.6);
  const p = T(0, 0, -0.06);
  addBox(b, p[0], 0, p[2], 0.08, y0 + H, 0.08, rot, C('#9aa0a3'));
  const c = T(0, 0, 0);
  addBox(b, c[0], y0, c[2], W + 0.04, H + 0.04, 0.03, rot, C('#a3a7aa'));
  if (rect) {
    const L = T(-W / 2, 0, 0.02), R = T(W / 2, 0, 0.02);
    face.quadToward([Math.sin(rot), 0, Math.cos(rot)],
      [L[0], y0, L[2], rect.u0, rect.v0], [R[0], y0, R[2], rect.u1, rect.v0],
      [R[0], y0 + H, R[2], rect.u1, rect.v1], [L[0], y0 + H, L[2], rect.u0, rect.v1]);
  }
  collision.addCircle(x, z, 0.15, y0 + H);
}

export function buildLandmarks(config, { projection, collision, hardMask, keepOut, textures, atlas, terrain }) {
  // mark a strip either side of a run of points so generated garden fences / cars keep away
  const claim = (pts, hw = 0.9) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], l = Math.hypot(bx - ax, bz - az) || 1;
      keepOut?.rect((ax + bx) / 2, (az + bz) / 2, (bx - ax) / l, (bz - az) / l, l / 2 + 0.3, hw);
    }
  };
  const b = new PB();
  const bars = new MeshBuilder();
  barSink = bars; // barPanel() puts its bars here (see barPanel)
  const tarmac = new MeshBuilder(), lawn = new MeshBuilder(), soil = new MeshBuilder(), edge = new MeshBuilder();
  const hedges = [];
  const L = ([lat, lon]) => { const p = projection.toLocal(lat, lon); return [p.x, p.z]; };
  const islands = [];
  const glass = new MeshBuilder(), paving = new MeshBuilder(), face = new MeshBuilder();
  const tinted = new Map();
  const play = []; // working play equipment and seats for the playground kit (src/game/playground)
  const railings = []; // where the hand-placed railings stop (World.closeParkEdge joins them up)
  const gateLeaves = []; // the park gates' open leaves, one mesh per gate (see parkGate)
  const ramps = [];

  // a hand-placed structure stands level on the ground at its origin (drape.js); surfaces,
  // fences and hedges follow the ground instead
  const RIGID = new Set(['park_gate', 'field_gate', 'kick_wall', 'sign_board', 'store', 'glass_pavilion', 'timber_swing', 'timber_climber', 'skate_ramp', 'shelter', 'road_sign']);
  const builders = [b, bars, glass, paving, face];
  for (const e of config.extras || []) {
    const rot = ((e.rotation || 0) * Math.PI) / 180;
    const here = e.lat !== undefined ? projection.toLocal(e.lat, e.lon) : null;
    const marks = here && RIGID.has(e.type) ? builders.map((m) => m.mark()) : null;
    switch (e.type) {
      case 'surface': {
        const ring = e.points.map(L), holes = (e.holes || []).map((h) => h.map(L));
        if (e.color) {
          // coloured road surfacing (e.g. a red entry treatment): drawn over the carriageway, under the paint
          const k = `${e.color}`;
          if (!tinted.has(k)) tinted.set(k, new MeshBuilder());
          groundPoly(tinted.get(k), ring, holes, 0.012);
          break;
        }
        groundPoly(tarmac, ring, holes, 0.03);
        hardMask?.polygon(ring);
        for (const h of holes) hardMask?.polygon(h, 0);
        break;
      }
      case 'flower_island':
        islands.push([here.x, here.z, (e.length || 8) / 2, (e.width || 5) / 2, rot]);
        break;
      case 'park_gate':
        parkGate(b, e, here.x, here.z, rot, collision, gateLeaves);
        keepOut?.rect(here.x, here.z, Math.cos(rot), -Math.sin(rot), (e.width || 3.2) / 2 + Math.max(...(e.wings || [2.5, 2.5])) + 0.8, 2.6);
        break;
      case 'fence': {
        const pts = e.points.map(L);
        claim(pts);
        if (e.style === 'postrail') postRail(b, pts, collision);
        else railings.push({ ends: [pts[0], pts.at(-1)], h: e.height || 1.5, tint: e.color || '#24402f' });
        if (e.style !== 'postrail') for (let i = 0; i < pts.length - 1; i++) {
          barPanel(b, ...pts[i], ...pts[i + 1], 0.05, e.height || 1.5, e.color ? C(e.color) : GATE_GREEN, 0.14);
          collision.addSegment(...pts[i], ...pts[i + 1], { h: e.height || 1.5, vault: canClimb('fence', e.height || 1.5) });
        }
        break;
      }
      case 'field_gate':
        fieldGate(b, here.x, here.z, rot, e.width || 1.5, collision, gateLeaves);
        keepOut?.rect(here.x, here.z, Math.cos(rot), -Math.sin(rot), 1.5, 1.8);
        break;
      case 'kick_wall':
        kickWall(b, here.x, here.z, rot, e, collision);
        claim([[here.x - Math.cos(rot) * (e.width || 5) / 2, here.z + Math.sin(rot) * (e.width || 5) / 2], [here.x + Math.cos(rot) * (e.width || 5) / 2, here.z - Math.sin(rot) * (e.width || 5) / 2]]);
        break;
      case 'sign_board':
        signBoard(b, here.x, here.z, rot, e, collision);
        break;
      case 'store': {
        const c = store(b, here.x, here.z, rot, e.length || 3, e.width || 2.4, collision);
        hardMask?.polygon(c);
        keepOut?.polygon(c);
        break;
      }
      case 'glass_pavilion': {
        const c = glassPavilion(b, glass, paving, face, atlas, terrain, here.x, here.z, rot, collision);
        hardMask?.polygon(c);
        keepOut?.polygon(c);
        break;
      }
      case 'timber_swing':
        play.push(timberSwing(b, here.x, here.z, rot, e, collision));
        keepOut?.rect(here.x, here.z, Math.cos(rot), -Math.sin(rot), 2.4, 2);
        break;
      case 'timber_climber':
        timberClimber(b, here.x, here.z, rot, e, collision, terrain, hardMask);
        play.push({ type: 'climber', x: here.x, z: here.z, rot });
        keepOut?.rect(here.x, here.z, Math.cos(rot), -Math.sin(rot), 5.2, 2.2);
        break;
      case 'skate_ramp': {
        ramps.push(here);
        const c = skateRamp(b, here.x, here.z, rot, e, collision, terrain);
        hardMask?.polygon(c);
        keepOut?.polygon(c);
        break;
      }
      case 'shelter':
        shelter(b, here.x, here.z, rot, e, collision);
        play.push({ type: 'seats', name: 'the bench in the shelter', seats: shelterSeats(here.x, here.z, rot, e) });
        hardMask?.polygon(ellipse(here.x, here.z, (e.radius || 2.4) - 0.2, (e.radius || 2.4) - 0.2, 0, 8));
        keepOut?.polygon(ellipse(here.x, here.z, (e.radius || 2.4) + 0.6, (e.radius || 2.4) + 0.6, 0, 8));
        break;
      case 'road_sign':
        roadSign(b, face, atlas, here.x, here.z, rot, e, collision);
        break;
      case 'bollards': {
        // a row of black steel bollards, evenly spaced along points
        const pts = e.points.map(L), gap = e.spacing || 1.6;
        b.set(0.5, 0.4);
        for (let i = 0; i < pts.length - 1; i++) {
          const [ax, az] = pts[i], [bx, bz] = pts[i + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / gap));
          for (let k = i ? 1 : 0; k <= n; k++) {
            const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
            addBox(b, x, 0, z, 0.14, 0.9, 0.14, 0, C('#1d1f21'));
            addBox(b, x, 0.72, z, 0.15, 0.05, 0.15, 0, C('#d8d8d2'));
            collision.addCircle(x, z, 0.12, 0.9);
          }
        }
        break;
      }
      case 'hedge':
        hedges.push({ kind: 'hedge', points: e.points.map(L), h: e.height || 2 });
        claim(e.points.map(L), 1.4);
        break;
      default:
    }
    if (marks) builders.forEach((m, i) => m.rigid(marks[i], here.x, here.z));
  }
  // a skateboard waits on the flat between the mini ramp's two sides
  if (ramps.length >= 2) {
    const [r0, r1] = ramps;
    play.push({ type: 'skateboard', x: (r0.x + r1.x) / 2, z: (r0.z + r1.z) / 2, rot: Math.atan2(r1.x - r0.x, r1.z - r0.z) });
  }
  // islands go after the tarmac so their lawns aren't masked off
  for (const [x, z, a, bb, rot] of islands) {
    flowerIsland(lawn, soil, edge, b, x, z, a, bb, rot);
    hardMask?.polygon(ellipse(x, z, a * 0.6, bb * 0.4, rot, 20)); // no grass blades through the flowers
  }

  const meshes = [];
  const flat = (mb, mat, name) => {
    if (mb.empty) return;
    const m = new THREE.Mesh(mb.build(), mat);
    m.receiveShadow = true; m.name = name; m.matrixAutoUpdate = false;
    meshes.push(m);
  };
  flat(tarmac, surfaceMaterial({ textures, tex: 'asphalt', color: '#d9d6d1', scale: 4, order: 2 }), 'apron');
  flat(lawn, surfaceMaterial({ textures, tex: 'grass', color: '#9fb36a', scale: 2, order: 3, roughness: 0.95 }), 'island-lawn');
  for (const [col, mb] of tinted) flat(mb, surfaceMaterial({ textures, tex: 'asphalt', color: col, scale: 4, order: 6.5, edge: 'pavement' }), 'tinted-surface');
  flat(paving, surfaceMaterial({ textures, tex: 'slabs', color: '#e2ded6', scale: 1.8, order: 3 }), 'terrace');
  flat(soil, new THREE.MeshStandardMaterial({ color: '#4a3a2c', roughness: 1, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }), 'flower-bed');
  const pm = propMaterial({ uTime: { value: 0 } });
  if (!b.empty) {
    const m = new THREE.Mesh(b.build(), pm);
    m.castShadow = m.receiveShadow = true; m.name = 'landmarks'; m.matrixAutoUpdate = false;
    meshes.push(m);
  }
  barSink = null;
  const bm = new THREE.MeshStandardMaterial({ map: barTexture(), vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.3 });
  bm.userData.a2c = 'wire'; // see src/core/alphaCoverage.js
  if (!bars.empty) {
    const m = new THREE.Mesh(bars.build(), bm);
    m.castShadow = m.receiveShadow = true; m.name = 'bar-railings'; m.matrixAutoUpdate = false;
    meshes.push(m);
  }
  for (const l of gateLeaves) {
    l.object = new THREE.Group();
    l.object.name = 'park-gate-leaves';
    for (const [mb, mat] of [[l.b, pm], [l.bars, bm]]) {
      if (mb.empty) continue;
      const m = new THREE.Mesh(mb.build(), mat);
      m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false;
      l.object.add(m);
    }
    meshes.push(l.object);
    if (l.shut) {
      l.shut = Object.assign(new THREE.Mesh(l.shut.build(), pm), { name: 'field-gate-shut', visible: false, castShadow: true, receiveShadow: true, matrixAutoUpdate: false });
      meshes.push(l.shut);
    }
    delete l.b; delete l.bars;
  }
  if (!glass.empty) {
    // clearer than the bus-shelter glass so the café inside reads from the path
    const gm = glassMaterial();
    gm.color.set('#d4e6ec'); gm.opacity = 0.14; gm.envMapIntensity = 0.7;
    meshes.push(Object.assign(new THREE.Mesh(glass.build(), gm), { name: 'landmark-glass', renderOrder: 2 }));
  }
  if (!face.empty && atlas) meshes.push(Object.assign(new THREE.Mesh(face.build(), atlas.useIn(new THREE.MeshStandardMaterial({ roughness: 0.45 }))), { name: 'landmark-signs' }));
  return { meshes, hedges, play, gateLeaves, railings };
}
