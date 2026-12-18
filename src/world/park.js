import * as THREE from 'three';
import { MeshBuilder, addBox, mulberry32 } from './geometryUtils.js';
import { pointInPolygon } from './osm.js';
import { PB, propMaterial, tube, lathe } from './props.js';
import { FenceKit } from './estate.js';
import { surfaceMaterial } from './surfaceMaterial.js';
import { isGrassPitch } from './ground.js';
import { models } from './models.js';

/**
 * Park and recreation-ground furnishings, driven by OpenStreetMap tags and modelled on
 * Street View of Crow Wood Park:
 *
 *  - leisure=playground: pale-blue bar railings with a yellow gate, a bark-chip area with
 *    galvanised arch climbing frames, a green "porthole" panel, and a blue wet-pour area
 *    with red swings, a slide tower, roundabout, see-saw and springers; a planted bed by
 *    the gate. Playgrounds listed under "playgrounds" in location.config.json as
 *    "adventure" get timber equipment on grass instead; "none" are left empty for hand-placed kit.
 *  - small hard pitches (courts): tarmac, white lines, low blue bar railing on chunky yellow posts,
 *    goal openings at each end with basketball hoops above them (the "cage")
 *  - sport=bowls: billiard-smooth green inside a tall green weldmesh fence, benches facing in
 *  - grass pitches: white goals at both ends, nets behind the goal line
 *  - lamp columns, benches and bins along the paths through parks
 *  - extras of type "pavilion": the green steel pavilion block on its brick plinth
 */

const C = (hex) => new THREE.Color(hex);
const GALV = C('#b4b8ba'), RED = C('#b4262a'), PARK_GREEN = C('#2f5e4a'), YELLOW = C('#e2b21f'), TIMBER = C('#8a6a4a'), ROPE = C('#3d3a36');

function frame(x, z, rot) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return (lx, ly, lz) => [x + lx * c + lz * s, ly, z - lx * s + lz * c];
}
const boxL = (mb, T, rot, lx, ly, lz, w, h, d, col, r2 = 0) => { const [x, , z] = T(lx, 0, lz); addBox(mb, x, ly, z, w, h, d, rot + r2, col); };
const tubeL = (mb, T, a, b, r, col, seg = 8) => tube(mb, T(...a), T(...b), r, col, seg);

/** Oriented bounding box: long axis (ux, uz), extents. */
function orientedBox(ring) {
  let best = null;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, z1] = ring[i], [x2, z2] = ring[i + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.5) continue;
    const ux = (x2 - x1) / len, uz = (z2 - z1) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, ux, uz, u0, u1, v0, v1 };
  }
  if (!best) return null;
  if (best.v1 - best.v0 > best.u1 - best.u0) {
    const { ux, uz, u0, u1, v0, v1 } = best;
    best = { area: best.area, ux: -uz, uz: ux, u0: v0, u1: v1, v0: -u1, v1: -u0 };
  }
  const L = best.u1 - best.u0, W = best.v1 - best.v0;
  const at = (u, v) => [best.ux * u - best.uz * v, best.uz * u + best.ux * v];
  return { ...best, L, W, at, rot: Math.atan2(-best.uz, best.ux) };
}

/** Fences a ring, leaving a gate gap in the middle of the edge nearest a footpath. */
function fenceRing(kit, roadIndex, ring, type, opts, gap = 1.6) {
  let gi = -1, gd = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const mx = (ring[i][0] + ring[i + 1][0]) / 2, mz = (ring[i][1] + ring[i + 1][1]) / 2;
    if (kit.seen.has(kit.key(ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]))) continue; // shared with a fenced neighbour
    const n = roadIndex.nearest(mx, mz, 30, (r) => r.kind === 'path' || r.kind === 'service');
    if (n && n.distance < gd && Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]) > gap * 3) { gd = n.distance; gi = i; }
  }
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[i + 1];
    if (i !== gi) { kit.run(ax, az, bx, bz, type, opts); continue; }
    const L = Math.hypot(bx - ax, bz - az), t0 = 0.5 - gap / 2 / L, t1 = 0.5 + gap / 2 / L;
    kit.run(ax, az, ax + (bx - ax) * t0, az + (bz - az) * t0, type, opts);
    kit.run(ax + (bx - ax) * t1, az + (bz - az) * t1, bx, bz, type, opts);
  }
  const mid = gi < 0 ? null : [(ring[gi][0] + ring[gi + 1][0]) / 2, (ring[gi][1] + ring[gi + 1][1]) / 2];
  return { edge: gi, gap, mid };
}

/**
 * Chunky yellow posts round a court fence: tall at the corners, shorter between, none in
 * the openings. gaps: [{ edge, t, half }] (t = centre along the edge 0..1, half-width in m).
 * Drawn with the Blender posts (cage_post / cage_post_tall) when they're loaded. Returns the
 * posts' positions, so the railing bays can be fitted between them.
 */
function courtPosts(b, ring, gaps, colliders) {
  b.set(0.5, 0.15);
  const short = models.get('cage_post'), tall = models.get('cage_post_tall'), posts = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[i + 1];
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 2.5)), rot = Math.atan2(-(bz - az), bx - ax);
    for (let k = 0; k < n; k++) {
      const t = k / n;
      if (gaps.some((g) => g.edge === i && Math.abs(t - g.t) * L < g.half + 0.25)) continue;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t, corner = k === 0;
      const M = corner ? tall : short;
      if (M) M.place(x, z, rot, { sy: (corner ? 2.0 : 1.25) / (M.meta.height || (corner ? 2.0 : 1.25)) });
      else {
        addBox(b, x, 0, z, 0.13, corner ? 2.0 : 1.25, 0.13, rot, YELLOW);
        addBox(b, x, corner ? 2.0 : 1.25, z, 0.12, 0.05, 0.12, rot, YELLOW); // yellow top (no black cap)
      }
      colliders.push({ x, z, r: corner ? 0.1 : 0.08, h: corner ? 2.0 : 1.25 });
      posts.push([x, z]);
    }
  }
  return posts;
}

/**
 * The cage railing drawn with the Blender bay (cage_rail): each fenced piece is split at the
 * yellow posts on it and every bay is stretched to fit, stopping short of a post's faces.
 * Collision isn't touched (FenceKit.run adds it, with draw: false).
 */
function railBays(M, pieces, posts) {
  const W = M.meta.width || 2.5, POST_HALF = 0.065;
  for (const [x0, z0, x1, z1] of pieces) {
    const L = Math.hypot(x1 - x0, z1 - z0);
    if (L < 0.2) continue;
    const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
    // stops along the piece: its ends, and any post standing on it
    const stops = [{ t: 0, post: false }, { t: L, post: false }];
    for (const [px, pz] of posts) {
      const t = (px - x0) * dx + (pz - z0) * dz, off = Math.abs((px - x0) * dz - (pz - z0) * dx);
      if (off > 0.12 || t < -0.12 || t > L + 0.12) continue;
      if (t < 0.12) stops[0].post = true;
      else if (t > L - 0.12) stops[1].post = true;
      else stops.push({ t, post: true });
    }
    stops.sort((a, b) => a.t - b.t);
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i].t + (stops[i].post ? POST_HALF : 0), b = stops[i + 1].t - (stops[i + 1].post ? POST_HALF : 0);
      if (b - a < 0.15) continue;
      const n = Math.max(1, Math.round((b - a) / W)), bw = (b - a) / n;
      for (let k = 0; k < n; k++) {
        const c = a + bw * (k + 0.5);
        M.place(x0 + dx * c, z0 + dz * c, Math.atan2(-dz, dx), { sx: bw / W });
      }
    }
  }
}

/**
 * The cage's goal, built into the end fence: tall yellow posts with a crossbar, and a
 * basketball backboard and hoop mounted above it facing into the court (the mesh back is
 * added with the fence). Local frame: x along the fence, -z into the court.
 */
function cageGoal(b, T, rot, w, h) {
  const M = models.get('cage_goal');
  if (M) { const [x, , z] = T(0, 0, 0); M.place(x, z, rot, { sx: w / (M.meta.width || w) }); return; }
  b.set(0.5, 0.3);
  const top = 3.85;
  for (const s of [-1, 1]) tubeL(b, T, [s * w / 2, 0, 0], [s * w / 2, top, 0], 0.065, YELLOW);
  tubeL(b, T, [-w / 2, h, 0], [w / 2, h, 0], 0.055, YELLOW);
  tubeL(b, T, [-w / 2, top, 0], [w / 2, top, 0], 0.05, YELLOW);
  boxL(b, T, rot, 0, 2.72, -0.04, 1.7, 1.05, 0.05, C('#e9ece9'));
  boxL(b, T, rot, 0, 2.95, -0.07, 0.55, 0.42, 0.01, C('#c42a26'));
  tubeL(b, T, [0, 3.03, -0.07], [0, 3.03, -0.2], 0.025, C('#d2481e'), 5);
  b.set(0.4, 0.6);
  for (let k = 0; k < 12; k++) {
    const a0 = (k / 12) * Math.PI * 2, a1 = ((k + 1) / 12) * Math.PI * 2;
    tubeL(b, T, [Math.cos(a0) * 0.23, 3.05, -0.43 + Math.sin(a0) * 0.23], [Math.cos(a1) * 0.23, 3.05, -0.43 + Math.sin(a1) * 0.23], 0.012, C('#d2481e'), 4);
  }
}

/** Flat polygon on the ground with world-projected UVs. */
function groundPoly(mb, ring, y, scale, color = null) {
  const pts = ring.slice(0, ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? -1 : undefined).map(([x, z]) => new THREE.Vector2(x, z));
  let tris = [];
  try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch { return; }
  for (const [a, b, c] of tris) {
    const P = (p) => [p.x, y, p.y, p.x / scale, p.y / scale];
    mb.triToward([0, 1, 0], P(pts[a]), P(pts[b]), P(pts[c]), color);
  }
}

function roundedRect(at, u0, u1, v0, v1, r, seg = 5) {
  const out = [];
  const corners = [[u1 - r, v1 - r, 0], [u0 + r, v1 - r, Math.PI / 2], [u0 + r, v0 + r, Math.PI], [u1 - r, v0 + r, Math.PI * 1.5]];
  for (const [cu, cv, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      out.push(at(cu + Math.cos(a) * r, cv + Math.sin(a) * r));
    }
  }
  return out;
}

function canvasTex(size, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function barkTexture() {
  return canvasTex(512, (g, S) => {
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.fillStyle = '#4a3121'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) {
      const t = rnd();
      g.fillStyle = t < 0.35 ? '#7a5235' : t < 0.65 ? '#8f6342' : t < 0.85 ? '#5e3e28' : '#a37650';
      g.save();
      g.translate(rnd() * S, rnd() * S); g.rotate(rnd() * Math.PI);
      g.fillRect(-3 - rnd() * 6, -1.5 - rnd() * 2, 6 + rnd() * 12, 3 + rnd() * 3);
      g.restore();
    }
  });
}

function wetpourTexture() {
  return canvasTex(256, (g, S) => {
    let seed = 9;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.fillStyle = '#7a88a3'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 14000; i++) {
      const t = rnd();
      g.fillStyle = t < 0.4 ? '#6a7894' : t < 0.75 ? '#8c98b0' : t < 0.9 ? '#56637d' : '#b3bccb';
      g.fillRect(rnd() * S, rnd() * S, 1.5, 1.5);
    }
  });
}

function gravelTexture() {
  return canvasTex(256, (g, S) => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.fillStyle = '#9d968a'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 6000; i++) {
      const v = 120 + rnd() * 110;
      g.fillStyle = `rgb(${v},${v - 6},${v - 16})`;
      g.beginPath(); g.arc(rnd() * S, rnd() * S, 1 + rnd() * 2, 0, Math.PI * 2); g.fill();
    }
  });
}

/* ------------------------------------------------------------------ equipment */

function archFrame(b, T, rot) {
  // three crossing galvanised arches with rope nets and a basket seat (Crow Wood's big frame)
  b.set(0.35, 0.8);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const ca = Math.cos(a), sa = Math.sin(a);
    const R = 2.3, n = 12;
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI;
      const p = [Math.cos(t) * R * ca, Math.sin(t) * R * 1.05, Math.cos(t) * R * sa];
      if (prev) tubeL(b, T, prev, p, 0.055, GALV, 8);
      prev = p;
    }
  }
  b.set(0.9, 0);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    tubeL(b, T, [0, 2.35, 0], [Math.cos(a) * 1.9, 0.5, Math.sin(a) * 1.9], 0.02, ROPE, 4);
    tubeL(b, T, [Math.cos(a) * 1.15, 1.55, Math.sin(a) * 1.15], [Math.cos(a + 1.05) * 1.15, 1.55, Math.sin(a + 1.05) * 1.15], 0.018, ROPE, 4);
    tubeL(b, T, [Math.cos(a) * 1.6, 0.95, Math.sin(a) * 1.6], [Math.cos(a + 1.05) * 1.6, 0.95, Math.sin(a + 1.05) * 1.6], 0.018, ROPE, 4);
  }
  // the basket seat swings, so it's drawn by the playground kit (src/game/playground)
}

function climbingUnit(b, T, rot) {
  b.set(0.35, 0.8);
  for (const x of [-1.6, 1.6]) for (const z of [-0.5, 0.5]) tubeL(b, T, [x, 0, z], [x, 2.3, z], 0.06, GALV);
  for (let i = 0; i < 9; i++) tubeL(b, T, [-1.6 + i * 0.4, 2.15, -0.5], [-1.6 + i * 0.4, 2.15, 0.5], 0.025, GALV, 6);
  for (const z of [-0.5, 0.5]) tubeL(b, T, [-1.6, 2.15, z], [1.6, 2.15, z], 0.04, GALV);
  b.set(0.6, 0);
  boxL(b, T, rot, -0.9, 0.2, -0.5, 1.3, 1.8, 0.06, PARK_GREEN);
  const holds = [C('#e14b2b'), C('#f2c12e'), C('#2f7fd0'), C('#7dc243')];
  for (let i = 0; i < 12; i++) boxL(b, T, rot, -1.45 + (i % 4) * 0.36, 0.45 + Math.floor(i / 4) * 0.5, -0.56, 0.1, 0.08, 0.06, holds[i % 4]);
  boxL(b, T, rot, 0.9, 0.2, -0.5, 1.3, 1.8, 0.06, C('#8e9599'));
}

function portholePanel(b, T, rot) {
  b.set(0.55, 0.1);
  const L = 5.6, H = 1.75;
  boxL(b, T, rot, 0, 0, 0, L, H, 0.24, PARK_GREEN);
  // round openings, seen as dark discs with a light rim on both faces
  for (const [u, v, r] of [[-2.0, 1.0, 0.36], [-0.9, 1.05, 0.3], [0.2, 1.0, 0.34], [1.5, 0.95, 0.5]]) {
    for (const s of [-1, 1]) {
      const z = s * 0.125;
      for (let k = 0; k < 14; k++) {
        const a0 = (k / 14) * Math.PI * 2, a1 = ((k + 1) / 14) * Math.PI * 2;
        const P = (a, rr, dz = 0) => T(u + Math.cos(a) * rr, v + Math.sin(a) * rr, z + dz * s);
        b.triToward(T(0, 0, s).map((q, i) => (i === 1 ? 0 : q - T(0, 0, 0)[i])), T(u, v, z + 0.003 * s), P(a0, r, 0.003), P(a1, r, 0.003), C('#173226'));
        b.quadToward(T(0, 0, s).map((q, i) => (i === 1 ? 0 : q - T(0, 0, 0)[i])), P(a0, r, 0.004), P(a1, r, 0.004), P(a1, r + 0.05, 0.004), P(a0, r + 0.05, 0.004), C('#e8ece6'));
      }
    }
  }
  // small round peep-holes
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) boxL(b, T, rot, -0.5 + i * 0.25, 0.55, s * 0.125, 0.08, 0.08, 0.01, C('#173226'));
}

function swings(b, T, rot, color = RED, timber = false) {
  const H = 2.4, L = timber ? 2.0 : 1.9;
  b.set(timber ? 0.9 : 0.45, timber ? 0 : 0.3);
  const r = timber ? 0.075 : 0.05;
  for (const s of [-1, 1]) {
    tubeL(b, T, [s * L, 0, -0.9], [s * L, H, 0], r, color);
    tubeL(b, T, [s * L, 0, 0.9], [s * L, H, 0], r, color);
  }
  tubeL(b, T, [-L - 0.1, H, 0], [L + 0.1, H, 0], r * 1.1, color);
  // the seats and chains swing, so the playground kit draws them (src/game/playground)
}

function slideTower(b, T, rot) {
  b.set(0.4, 0.7);
  for (const x of [-0.55, 0.55]) for (const z of [-0.55, 0.55]) tubeL(b, T, [x, 0, z], [x, 2.6, z], 0.05, GALV);
  b.set(0.7, 0);
  boxL(b, T, rot, 0, 1.15, 0, 1.15, 0.06, 1.15, C('#6b6f73'));
  for (const s of [-1, 1]) boxL(b, T, rot, s * 0.57, 1.25, 0, 0.04, 0.75, 1.1, PARK_GREEN);
  boxL(b, T, rot, 0, 1.25, -0.57, 1.1, 0.75, 0.04, PARK_GREEN);
  // roof
  boxL(b, T, rot, 0, 2.6, 0, 1.3, 0.08, 1.3, C('#2a6ca8'));
  // ladder
  b.set(0.4, 0.7);
  for (const x of [-0.25, 0.25]) tubeL(b, T, [x, 0, -1.25], [x, 1.25, -0.57], 0.03, GALV, 6);
  for (let i = 1; i < 5; i++) tubeL(b, T, [-0.25, i * 0.25, -1.25 + i * 0.136], [0.25, i * 0.25, -1.25 + i * 0.136], 0.02, GALV, 5);
  // stainless chute
  b.set(0.15, 0.9);
  const P = (x, y, z) => T(x, y, z);
  b.quadToward([0, 1, 0], P(-0.3, 1.2, 0.6), P(0.3, 1.2, 0.6), P(0.3, 0.25, 3.3), P(-0.3, 0.25, 3.3), C('#cfd3d6'));
  b.quadToward([0, 1, 0], P(-0.3, 0.25, 3.3), P(0.3, 0.25, 3.3), P(0.3, 0.22, 3.8), P(-0.3, 0.22, 3.8), C('#cfd3d6'));
  for (const s of [-1, 1]) {
    const o = T(s, 0, 0).map((q, i) => q - T(0, 0, 0)[i]);
    b.quadToward(o, P(s * 0.3, 1.2, 0.6), P(s * 0.3, 0.25, 3.3), P(s * 0.3, 0.45, 3.3), P(s * 0.3, 1.4, 0.6), C('#cfd3d6'));
  }
  b.set(0.4, 0.7);
  tubeL(b, T, [0, 0, 3.3], [0, 0.25, 3.3], 0.04, GALV, 6);
}

function roundabout(b, T, rot) {
  b.set(0.5, 0.2);
  const [x, , z] = T(0, 0, 0);
  lathe(b, [[0.1, 0], [0.12, 0.22]], GALV, { x, z, seg: 8 });
  // the deck, bars and grab ring turn, so the playground kit draws them (src/game/playground)
}

function seesaw(b, T, rot) {
  b.set(0.5, 0.2);
  boxL(b, T, rot, 0, 0, 0, 0.3, 0.45, 0.3, C('#2d6c3e'));
  // the beam tips, so the playground kit draws it (src/game/playground)
}

function springer(b, T) {
  // a small concrete pad; the spring and the rocking body are drawn by the playground kit
  b.set(0.9, 0);
  const [x, , z] = T(0, 0, 0);
  lathe(b, [[0.16, 0], [0.16, 0.035], [0, 0.04]], C('#9a978f'), { x, z, seg: 10 });
}

/*
 * Working play equipment: what each builder above leaves to the playground kit
 * (src/game/playground), which draws the moving parts and lets people use them.
 */
const PLAY = new Map([
  [swings, (color = RED, timber = false) => ({ type: 'swing', H: 2.4, color: timber ? '#c9b17c' : `#${color.getHexString()}`, seats: [{ lx: -0.8, kind: 'flat' }, { lx: 0.8, kind: 'cradle' }] })],
  [slideTower, () => ({ type: 'slide' })],
  [roundabout, () => ({ type: 'roundabout' })],
  [seesaw, () => ({ type: 'seesaw' })],
  [springer, (col) => ({ type: 'springer', color: `#${col.getHexString()}` })],
  [archFrame, () => ({ type: 'arch' })],
  [climbingUnit, () => ({ type: 'monkeybars' })],
  [portholePanel, () => ({ type: 'porthole' })],
]);

function timberFrame(b, T, rot) {
  // adventure-play climbing frame: log posts, deck, scramble net and ramp
  b.set(0.9, 0);
  for (const x of [-1.5, 1.5]) for (const z of [-1, 1]) tubeL(b, T, [x, 0, z], [x, 2.6, z], 0.09, TIMBER, 7);
  boxL(b, T, rot, 0, 1.3, 0, 3.2, 0.08, 2.2, C('#7a5a3c'));
  for (let i = 0; i < 8; i++) tubeL(b, T, [-1.5 + i * 0.43, 1.38, 1], [-1.5 + i * 0.43, 2.2, 1], 0.03, TIMBER, 4);
  tubeL(b, T, [-1.5, 2.2, 1], [1.5, 2.2, 1], 0.05, TIMBER, 5);
  for (let i = 0; i < 5; i++) tubeL(b, T, [-1.5, 1.3 - i * 0.26, -1 - i * 0.35], [1.5, 1.3 - i * 0.26, -1 - i * 0.35], 0.02, ROPE, 4);
  for (let i = 0; i < 7; i++) tubeL(b, T, [-1.5 + i * 0.5, 1.3, -1], [-1.5 + i * 0.5, 0.05, -2.75], 0.02, ROPE, 4);
  const P = (x, y, z) => T(x, y, z);
  b.quadToward([0, 1, 0], P(1.6, 1.3, -0.8), P(1.6, 1.3, 0.8), P(4.2, 0.05, 0.8), P(4.2, 0.05, -0.8), C('#7a5a3c'));
}

/** Rugby H-posts: uprights 5.6 m apart, crossbar at 3 m, uprights about 9 m tall, padded at the foot. */
function rugbyPosts(b, T) {
  const white = C('#f2f2ee');
  b.set(0.45, 0.2);
  for (const s of [-1, 1]) {
    tubeL(b, T, [s * 2.8, 0, 0], [s * 2.8, 9, 0], 0.06, white);
    tubeL(b, T, [s * 2.8, 0, 0], [s * 2.8, 1.6, 0], 0.2, C('#9a2b2b'), 8); // post protector
  }
  tubeL(b, T, [-2.8, 3, 0], [2.8, 3, 0], 0.055, white);
}

/** Three strands of barbed wire on arms leaning outwards along the top of a fence run. */
function barbedWire(b, ax, az, bx, bz, h, outward) {
  const L = Math.hypot(bx - ax, bz - az);
  if (L < 0.5) return;
  let nx = -(bz - az) / L, nz = (bx - ax) / L;
  if (nx * outward[0] + nz * outward[1] < 0) { nx = -nx; nz = -nz; }
  const rot = Math.atan2(-(bz - az), bx - ax);
  const wire = C('#8d9296');
  b.set(0.4, 0.7);
  for (let k = 0; k < 3; k++) {
    const off = 0.09 + k * 0.11, y = h + 0.08 + k * 0.11;
    addBox(b, (ax + bx) / 2 + nx * off, y, (az + bz) / 2 + nz * off, L, 0.02, 0.02, rot, wire);
  }
  const n = Math.max(1, Math.round(L / 2.5));
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    for (let k = 0; k < 4; k++) addBox(b, x + nx * (0.03 + k * 0.1), h + k * 0.1, z + nz * (0.03 + k * 0.1), 0.05, 0.12, 0.05, rot, wire);
  }
}

function goal(kit, b, x, z, rot, w, h) {
  const T = frame(x, z, rot);
  b.set(0.45, 0.2);
  const white = C('#f2f2ee');
  tubeL(b, T, [-w / 2, 0, 0], [-w / 2, h, 0], 0.05, white);
  tubeL(b, T, [w / 2, 0, 0], [w / 2, h, 0], 0.05, white);
  tubeL(b, T, [-w / 2, h, 0], [w / 2, h, 0], 0.05, white);
  const d = Math.min(1.5, h * 0.8);
  for (const s of [-1, 1]) tubeL(b, T, [s * w / 2, h, 0], [s * w / 2, 0, d], 0.025, white, 5);
  tubeL(b, T, [-w / 2, 0, d], [w / 2, 0, d], 0.025, white, 5);
  // nets: back and sides as fine mesh panels
  const p = (lx, lz) => T(lx, 0, lz);
  const [ax, , az] = p(-w / 2, d), [bx, , bz] = p(w / 2, d);
  kit.fence(ax, az, bx, bz, 'mesh', { tint: '#e6e6e2', h: h * 0.55 });
  // the net (back and sloping sides) is solid: walk into the goal mouth, not through the net
  const [lx0, , lz0] = p(-w / 2, 0), [rx0, , rz0] = p(w / 2, 0);
  const back = kit.collision.addSegment(ax, az, bx, bz, { h });
  if (back) Object.assign(back, { net: '#e6e6e2', netH: h * 0.55 }); // the ball's net ripple (src/game/impactFx.js): colour, drawn height
  kit.collision.addSegment(lx0, lz0, ax, az, { h });
  kit.collision.addSegment(rx0, rz0, bx, bz, { h });
}

function cordyline(b, T, rot) {
  // spiky cabbage-palm in the planted bed by the playground gate
  b.set(0.7, 0);
  tubeL(b, T, [0, 0, 0], [0, 0.6, 0], 0.07, C('#6b5a46'), 5);
  for (let k = 0; k < 22; k++) {
    const a = k * 2.4, up = 0.25 + (k % 5) * 0.18;
    const tip = [Math.cos(a) * 0.75, 0.6 + up * 1.2, Math.sin(a) * 0.75];
    const P0 = T(0, 0.62, 0), P1 = T(...tip);
    const side = T(Math.cos(a + 1.57) * 0.04, 0.6, Math.sin(a + 1.57) * 0.04);
    b.quadToward([0, 1, 0], P0, side, P1, P1, C(k % 3 ? '#5f7a35' : '#7d8f45'));
    b.quadToward([0, -1, 0], P0, side, P1, P1, C('#4e6a2c'));
  }
}

function pavilion(b, x, z, rot, L, W) {
  // The green steel pavilion at Crow Wood (Street View): ribbed mid-green panels on a
  // near-black plinth, a white vent grille high on the south side, a flight of steps with
  // tubular handrails up to the west end and a little concrete stair near the east end.
  const T = frame(x, z, rot);
  const PL = 0.85, H = 2.75;
  const panel = C('#356247'), rib = C('#2f5940'), trim = C('#2a4f3c');
  b.set(0.9, 0);
  boxL(b, T, rot, 0, 0, 0, L + 0.3, PL, W + 0.3, C('#252524'));
  b.set(0.55, 0.12);
  boxL(b, T, rot, 0, PL, 0, L, H, W, panel);
  for (let i = 1; i < Math.floor(L / 0.32); i++) {
    const u = -L / 2 + i * 0.32;
    for (const s of [-1, 1]) boxL(b, T, rot, u, PL + 0.05, s * (W / 2 + 0.01), 0.05, H - 0.14, 0.025, rib);
  }
  for (let i = 1; i < Math.floor(W / 0.32); i++) {
    const v = -W / 2 + i * 0.32;
    for (const s of [-1, 1]) boxL(b, T, rot, s * (L / 2 + 0.01), PL + 0.05, v, 0.025, H - 0.14, 0.05, rib);
  }
  boxL(b, T, rot, 0, PL + H, 0, L + 0.16, 0.16, W + 0.16, trim);
  // flush steel doors (outlined) at the west end and by the east stair
  for (const [u, s] of [[L / 2 - 1.3, 1]]) {
    boxL(b, T, rot, u, PL + 0.02, s * (W / 2 + 0.03), 0.95, 2.05, 0.02, trim);
    boxL(b, T, rot, u, PL + 0.06, s * (W / 2 + 0.04), 0.85, 1.97, 0.02, panel);
  }
  boxL(b, T, rot, -L / 2 - 0.03, PL + 0.02, 0, 0.02, 2.05, 0.95, trim);
  boxL(b, T, rot, -L / 2 - 0.04, PL + 0.06, 0, 0.02, 1.97, 0.85, panel);
  // white louvred vent near the top of the south side
  b.set(0.6, 0.2);
  boxL(b, T, rot, -L / 2 + L * 0.35, PL + H - 0.5, W / 2 + 0.03, 1.0, 0.32, 0.05, C('#e4e6e2'));
  for (let k = 0; k < 4; k++) boxL(b, T, rot, -L / 2 + L * 0.35, PL + H - 0.46 + k * 0.07, W / 2 + 0.06, 0.92, 0.02, 0.02, C('#b9bdb8'));
  // west steps with tubular handrails
  b.set(0.9, 0);
  const steps = 4, run = 0.3, rise = PL / steps;
  for (let i = 0; i < steps; i++) boxL(b, T, rot, -L / 2 - 0.15 - (steps - i) * run + run / 2, 0, 0, run + 0.02, (i + 1) * rise, 1.3, C('#7a7771'));
  b.set(0.4, 0.6);
  for (const s of [-1, 1]) {
    const v = s * 0.68;
    tubeL(b, T, [-L / 2 - 0.15 - steps * run, 0.95, v], [-L / 2 - 0.15, 0.95 + PL, v], 0.024, C('#3a3f3a'), 5);
    for (const u of [-L / 2 - 0.15 - steps * run, -L / 2 - 0.15]) tubeL(b, T, [u, 0, v], [u, u < -L / 2 - 0.2 ? 0.95 : 0.95 + PL, v], 0.024, C('#3a3f3a'), 5);
  }
  // little concrete stair up to the south door
  b.set(0.9, 0);
  for (let i = 0; i < 3; i++) boxL(b, T, rot, L / 2 - 1.3, 0, W / 2 + 0.15 + (2.5 - i) * 0.28, 1.0, (i + 1) * (PL / 3), 0.3, C('#86827a'));
}

/* ------------------------------------------------------------------ build */

function segDist(x, z, [ax, az], [bx, bz]) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

export function buildPark(f, { roadIndex, collision, hardMask, textures, config, projection }) {
  const kit = new FenceKit({ roadIndex, collision });
  const eq = new PB();
  const bark = new MeshBuilder(), wet = new MeshBuilder(), gravel = new MeshBuilder(), court = new MeshBuilder(), lines = new MeshBuilder(), green = new MeshBuilder(), skate = new MeshBuilder();
  const props = [], trees = [], colliders = [];
  let cageBin = null;
  let cage = null; // the fenced court (football cage), for the ball game
  const pitchGoals = []; // the grass pitches' goal mouths
  const swingGates = []; // working gates, built by SwingGates (they move, so not merged here)
  const play = []; // working play equipment for the playground kit (see PLAY)
  const swingGateDefs = (config.extras || []).filter((e) => e.type === 'swing_gate' && e.lat !== undefined).map((e) => {
    const p = projection.toLocal(e.lat, e.lon);
    return { x: p.x, z: p.z, width: e.width, used: false };
  });
  const styles = config.playgrounds || {};
  const pathRoads = f.roads.filter((r) => r.kind === 'path' || r.kind === 'dirt');

  for (const a of f.areas) {
    const ring = [...a.rings[0], a.rings[0][0]]; // OSM rings are open; close it for edge loops
    if (a.kind === 'playground') {
      const ob = orientedBox(ring);
      if (!ob || ob.L < 6 || ob.W < 4) continue;
      const rnd = mulberry32(Number(String(a.id).replace(/\D/g, '')) % 2147483000 || 7);
      const style = styles[String(a.id)];
      if (style === 'none') continue; // equipment hand-placed in location.config.json → extras
      const adventure = style === 'adventure';
      // make u run from north to south so the bark end sits at the north end (as at Crow Wood)
      let { ux, uz, u0, u1, v0, v1 } = ob;
      let at = ob.at;
      if (uz < 0) { ux = -ux; uz = -uz; [u0, u1] = [-u1, -u0]; [v0, v1] = [-v1, -v0]; at = (u, v) => ob.at(-u, -v); }
      const L = u1 - u0, W = v1 - v0, rot = Math.atan2(-uz, ux);
      const P = (fu, fv) => at(u0 + fu * L, v0 + fv * W);
      const place = (fu, fv, r2, fn, ...args) => {
        const [x, z] = P(fu, fv);
        if (!pointInPolygon(x, z, a.rings)) return;
        const m0 = eq.mark();
        fn(eq, frame(x, z, rot + r2), rot + r2, ...args);
        eq.rigid(m0, x, z); // stands level on the ground there (drape.js)
        // see: an open frame the camera can look through (it still stops you walking into it)
        colliders.push({ x, z, r: fn === roundabout ? 0.95 : fn === springer ? 0.3 : 0.35, h: fn === roundabout ? 0.4 : undefined, see: true });
        const def = PLAY.get(fn);
        if (def) play.push({ ...def(...args), x, z, rot: rot + r2, area: String(a.id) });
      };
      if (adventure) {
        place(0.3, 0.45, Math.PI / 2, swings, TIMBER, true);
        place(0.68, 0.5, 0.3, timberFrame);
        continue;
      }
      // fencing all round with a yellow gate: where location.config.json puts a "swing_gate",
      // otherwise on the side nearest a path
      let gate = null, gd = Infinity;
      const placed = swingGateDefs.find((g) => ring.some((p, i) => i < ring.length - 1 && segDist(g.x, g.z, p, ring[i + 1]) < 2));
      if (placed) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [x0, z0] = ring[i], [x1, z1] = ring[i + 1];
          const L2 = (x1 - x0) ** 2 + (z1 - z0) ** 2;
          const t = Math.max(0.1, Math.min(0.9, ((placed.x - x0) * (x1 - x0) + (placed.z - z0) * (z1 - z0)) / L2));
          const d = Math.hypot(x0 + (x1 - x0) * t - placed.x, z0 + (z1 - z0) * t - placed.z);
          if (d < gd) { gd = d; gate = { i, t, swing: placed }; }
        }
        placed.used = true;
      }
      for (let i = 0; i < ring.length - 1 && !placed; i++) {
        const [x0, z0] = ring[i], [x1, z1] = ring[i + 1];
        if (Math.hypot(x1 - x0, z1 - z0) <= 3) continue; // too short to take a gate (e.g. a cut corner)
        for (const t of [0.25, 0.5, 0.75]) {
          const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
          const n = roadIndex.nearest(x, z, 12, (r) => r.kind === 'path');
          if (n && n.distance < gd) { gd = n.distance; gate = { i, t }; }
        }
      }
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, z0] = ring[i], [x1, z1] = ring[i + 1];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (gate && gate.i === i && len > 3) {
          const tg = gate.t, half = (gate.swing ? (gate.swing.width || 1.2) / 2 + 0.05 : 0.65) / len;
          const xa = x0 + (x1 - x0) * (tg - half), za = z0 + (z1 - z0) * (tg - half);
          const xb = x0 + (x1 - x0) * (tg + half), zb = z0 + (z1 - z0) * (tg + half);
          kit.run(x0, z0, xa, za, 'railing', { tint: '#6c95c2', clearance: 0.2 });
          kit.run(xb, zb, x1, z1, 'railing', { tint: '#6c95c2', clearance: 0.2 });
          // gate swung open into the playground, yellow
          const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
          const inside = pointInPolygon(xa + nx * 0.5, za + nz * 0.5, a.rings) ? 1 : -1;
          if (gate.swing) {
            // a working self-closing gate (see SwingGates): hinged at one post, latched at the other
            swingGates.push({ hx: xa, hz: za, ux: (x1 - x0) / len, uz: (z1 - z0) / len, inx: nx * inside, inz: nz * inside, width: Math.hypot(xb - xa, zb - za), height: 1.0, tint: '#e3b51e' });
          } else {
            kit.fence(xa, za, xa + nx * inside * 1.2, za + nz * inside * 1.2, 'railing', { tint: '#e3b51e', h: 1.0 });
          }
          props.push({ kind: 'bin', x: xb + (x1 - x0) / len * 1.0 - nx * inside * 0.8, z: zb + (z1 - z0) / len * 1.0 - nz * inside * 0.8, rot: 0 });
          // planted bed with a cordyline and shrubs just inside the gate corner
          const [bx, bz] = [xa + nx * inside * 3 - (x1 - x0) / len * 2.5, za + nz * inside * 3 - (z1 - z0) / len * 2.5];
          if (pointInPolygon(bx, bz, a.rings)) {
            const bed = [];
            for (let k = 0; k < 14; k++) { const t = (k / 14) * Math.PI * 2; bed.push([bx + Math.cos(t) * 2.6, bz + Math.sin(t) * 1.8]); }
            groundPoly(gravel, bed, 0.032, 1.5);
            hardMask?.polygon(bed);
            const m0 = eq.mark();
            cordyline(eq, frame(bx, bz, 0), 0);
            eq.rigid(m0, bx, bz);
            for (let k = 0; k < 4; k++) trees.push({ x: bx + Math.cos(k * 1.7) * 1.6, z: bz + Math.sin(k * 1.7) * 1.1, species: 'bush', scale: 0.55 + rnd() * 0.25 });
          }
        } else kit.run(x0, z0, x1, z1, 'railing', { tint: '#6c95c2', clearance: 0.2 });
      }
      // bark-chip zone (north) and wet-pour zone (south)
      const barkRing = roundedRect(at, u0 + 1.2, u0 + L * 0.5, v0 + 1.2, v1 - W * 0.3, Math.min(3, W * 0.2));
      groundPoly(bark, barkRing, 0.034, 2.5);
      hardMask?.polygon(barkRing);
      const wetRing = roundedRect(at, u0 + L * 0.56, u1 - 1.2, v0 + W * 0.3, v1 - 1.2, Math.min(2.5, W * 0.15));
      groundPoly(wet, wetRing, 0.036, 3);
      hardMask?.polygon(wetRing);
      place(0.24, 0.32, 0, archFrame);
      place(0.1, 0.55, 0.15, climbingUnit);
      place(0.47, 0.28, Math.PI / 2, portholePanel);
      place(0.9, 0.62, 0, swings);
      place(0.7, 0.78, Math.PI / 2, slideTower);
      place(0.74, 0.5, 0, roundabout);
      place(0.63, 0.82, 0.4, seesaw);
      place(0.58, 0.45, 0.5, springer, C('#e7542d'));
      place(0.62, 0.38, -0.3, springer, C('#3c8fd6'));
      const [bx, bz] = P(0.5, 0.9), [cx, cz] = P(0.5, 0.5);
      props.push({ kind: 'bench', x: bx, z: bz, rot: Math.atan2(-(cx - bx), -(cz - bz)), fixed: true });
      for (const [fu, fv] of [[0.8, 0.2], [0.42, 0.75]]) { const [tx, tz] = P(fu, fv); trees.push({ x: tx, z: tz, species: 'birch', scale: 0.85 }); }
    } else if (a.kind === 'pitch' && a.sport === 'bowls') {
      const ob = orientedBox(ring);
      if (!ob) continue;
      const bowlsGate = fenceRing(kit, roadIndex, ring, 'mesh', { tint: '#2b4b35', h: 2.4, clearance: 0.1 }, 1.4); // tall green weldmesh all round (local knowledge)
      const inner = roundedRect(ob.at, ob.u0 + 1.6, ob.u1 - 1.6, ob.v0 + 1.6, ob.v1 - 1.6, 0.3, 1);
      const ditch = roundedRect(ob.at, ob.u0 + 1.1, ob.u1 - 1.1, ob.v0 + 1.1, ob.v1 - 1.1, 0.3, 1);
      groundPoly(gravel, ditch, 0.03, 1.5);
      groundPoly(green, inner, 0.036, 6);
      hardMask?.polygon(ditch);
      for (const s of [-1, 1]) {
        for (let k = 1; k < 4; k++) {
          const [x, z] = ob.at(ob.u0 + (ob.L * k) / 4, s > 0 ? ob.v1 - 0.6 : ob.v0 + 0.6);
          const [cx, cz] = ob.at((ob.u0 + ob.u1) / 2, (ob.v0 + ob.v1) / 2);
          if (bowlsGate.mid && Math.hypot(x - bowlsGate.mid[0], z - bowlsGate.mid[1]) < 3) continue; // keep the gate clear
          props.push({ kind: 'bench', x, z, rot: Math.atan2(-(cx - x), -(cz - z)), fixed: true });
        }
      }
    } else if (a.kind === 'pitch' && a.sport === 'skateboard') {
      if (styles[String(a.id)] === 'none') continue; // the pad is hand-placed in extras
      groundPoly(skate, ring, 0.035, 3);
      hardMask?.polygon(ring);
    } else if (a.kind === 'pitch' && !isGrassPitch(a)) {
      // multi-use games area
      const ob = orientedBox(ring);
      if (!ob) continue;
      groundPoly(court, ring, 0.035, 5);
      hardMask?.polygon(ring);
      if (styles[String(a.id)] === 'open') continue; // plain tarmac: no fence, lines or hoops
      // The "cage": low blue bar railing between chunky yellow posts (2026 photo; local
      // knowledge). A goal is built into the fence at each end, closed behind by a mesh back;
      // beside it the fence angles outwards to leave the way in and out (local knowledge).
      // There's no gate on the long sides; you can also climb the railing.
      const vm = (ob.v0 + ob.v1) / 2, GOAL_W = 3.0, GOAL_H = 2.0, EXIT_W = 1.9, BACK_D = 0.7;
      const goals = [];
      for (const s of [-1, 1]) {
        const [gx, gz] = ob.at(s > 0 ? ob.u1 : ob.u0, vm);
        let best = null;
        for (let i = 0; i < ring.length - 1; i++) {
          const [ax, az] = ring[i], [bx, bz] = ring[i + 1];
          const L = Math.hypot(bx - ax, bz - az);
          const t = Math.max(0, Math.min(1, ((gx - ax) * (bx - ax) + (gz - az) * (bz - az)) / (L * L)));
          const d = Math.hypot(ax + (bx - ax) * t - gx, az + (bz - az) * t - gz);
          if (!best || d < best.d) best = { edge: i, t, d, L, x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / L, dz: (bz - az) / L };
        }
        // inward normal: towards the court centre
        const [cx, cz] = ob.at((ob.u0 + ob.u1) / 2, vm);
        let nx = -best.dz, nz = best.dx;
        if (nx * (cx - best.x) + nz * (cz - best.z) < 0) { nx = -nx; nz = -nz; }
        // the exit is on the side of the goal nearer the main path (north)
        const side = best.dz < 0 ? 1 : -1;
        goals.push({ ...best, half: GOAL_W / 2, nx, nz, width: GOAL_W, height: GOAL_H, depth: BACK_D, side, exitW: EXIT_W });
      }
      // drawn with the Blender railing bay when it's loaded (the kit then only adds the collision)
      const RAIL = models.get('cage_rail');
      const opts = { tint: '#26457a', h: 1.1, clearance: 0.1, dedupe: false, draw: !RAIL };
      const railPieces = [];
      for (let i = 0; i < ring.length - 1; i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[i + 1];
        const L = Math.hypot(bx - ax, bz - az);
        // gap in the fence line: the goal mouth plus the exit beside it
        const cuts = goals.filter((g) => g.edge === i).map((g) => (g.side > 0
          ? [g.t - g.half / L, g.t + (g.half + g.exitW) / L]
          : [g.t - (g.half + g.exitW) / L, g.t + g.half / L])).sort((p, q) => p[0] - q[0]);
        let t = 0;
        for (const [c0, c1] of cuts) {
          if (c0 > t) railPieces.push(...kit.run(ax + (bx - ax) * t, az + (bz - az) * t, ax + (bx - ax) * c0, az + (bz - az) * c0, 'railing', opts));
          t = c1;
        }
        if (t < 1) railPieces.push(...kit.run(ax + (bx - ax) * t, az + (bz - az) * t, bx, bz, 'railing', opts));
        kit.seen.add(kit.key(ax, az, bx, bz));
      }
      const posts = courtPosts(eq, ring, goals.map((g) => ({ edge: g.edge, t: g.t + (g.side * g.exitW) / 2 / g.L, half: g.half + g.exitW / 2 })), colliders);
      if (RAIL) railBays(RAIL, railPieces, posts);
      for (const g of goals) {
        // local -z must point into the court: rot such that (sin r, cos r) = outward normal
        const rot = Math.atan2(-g.nx, -g.nz);
        const m0 = eq.mark();
        cageGoal(eq, frame(g.x, g.z, rot), rot, g.width, g.height);
        eq.rigid(m0, g.x, g.z);
        for (const s of [-1, 1]) {
          const px = g.x + g.dx * (g.width / 2) * s, pz = g.z + g.dz * (g.width / 2) * s;
          colliders.push({ x: px, z: pz, r: 0.09, h: 3.85 });
        }
        // above the crossbar the opening is closed by the backboard frame (ball only)
        collision.addSegment(g.x - g.dx * g.half, g.z - g.dz * g.half, g.x + g.dx * g.half, g.z + g.dz * g.half, { h: 3.85, y0: g.height });
        // P(a, b): a along the fence from the goal centre, b outwards
        const P = (a, b) => [g.x + g.dx * a - g.nx * b, g.z + g.dz * a - g.nz * b];
        const w2 = g.width / 2, sd = g.side;
        // mesh back and sides behind the goal mouth (a goal, not a doorway)
        const back = [[P(-w2, 0), P(-w2, BACK_D)], [P(-w2, BACK_D), P(w2, BACK_D)], [P(w2, BACK_D), P(w2, 0)]];
        for (const [[x0, z0], [x1, z1]] of back) {
          kit.run(x0, z0, x1, z1, 'mesh', { tint: '#2f5fae', h: g.height, clearance: 0, dedupe: false, collide: false });
          const s = collision.addSegment(x0, z0, x1, z1, { h: g.height, vault: false });
          if (s) Object.assign(s, { net: '#2f5fae', netH: g.height }); // the ball's net ripple (src/game/impactFx.js)
        }
        // the angled panel: from the goal's back corner out and away, so the exit beside the
        // goal leads out at a slant
        const [ex0, ez0] = P(sd * w2, BACK_D), [ex1, ez1] = P(sd * (w2 + 1.0), BACK_D + 1.1);
        const angled = kit.run(ex0, ez0, ex1, ez1, 'railing', { ...opts, clearance: 0 });
        if (RAIL) railBays(RAIL, angled, []);
        g.exit = P(sd * (w2 + g.exitW / 2), 0); // middle of the way in/out, on the fence line
      }
      // By the first goal's exit: a "no dogs" plate on the railing, facing out, and a litter bin
      // outside (2026 photo: both are at the courts; where exactly isn't known, so placed here).
      {
        const g = goals[0], w2 = g.width / 2, sd = g.side;
        const P = (a, b) => [g.x + g.dx * a - g.nx * b, g.z + g.dz * a - g.nz * b];
        const SIGN = models.get('court_sign');
        let a = sd * (w2 + g.exitW + 1.0);
        for (let k = 0; k < 3; k++) { // keep the plate clear of the yellow posts
          const [x, z] = P(a, 0);
          if (!posts.some(([px, pz]) => Math.hypot(px - x, pz - z) < 0.35)) break;
          a += sd * 0.5;
        }
        const [sx, sz] = P(a, 0);
        if (SIGN && railPieces.some(([x0, z0, x1, z1]) => segDist(sx, sz, [x0, z0], [x1, z1]) < 0.05)) SIGN.place(sx, sz, Math.atan2(g.nx, g.nz));
        const [bx, bz] = P(sd * (w2 + g.exitW + 0.6), 0.9);
        cageBin = { kind: 'bin', x: bx, z: bz, rot: Math.atan2(g.nx, g.nz), fixed: true }; // added after the path lamps, so it doesn't move them
      }
      cage = { id: a.id, ring, ob, goals, centre: ob.at((ob.u0 + ob.u1) / 2, vm) };
      const line = (u0, v0, u1, v1, w = 0.07) => {
        const [x0, z0] = ob.at(u0, v0), [x1, z1] = ob.at(u1, v1);
        const l = Math.hypot(x1 - x0, z1 - z0) || 1, nx = -(z1 - z0) / l * w / 2, nz = (x1 - x0) / l * w / 2;
        lines.quadToward([0, 1, 0], [x0 - nx, 0.04, z0 - nz], [x1 - nx, 0.04, z1 - nz], [x1 + nx, 0.04, z1 + nz], [x0 + nx, 0.04, z0 + nz]);
      };
      const m = 1.2, { u0, u1, v0, v1 } = ob, um = (u0 + u1) / 2;
      line(u0 + m, v0 + m, u1 - m, v0 + m); line(u0 + m, v1 - m, u1 - m, v1 - m);
      line(u0 + m, v0 + m, u0 + m, v1 - m); line(u1 - m, v0 + m, u1 - m, v1 - m);
      line(um, v0 + m, um, v1 - m);
      for (let k = 0; k < 16; k++) line(um + Math.cos((k / 16) * 6.283) * 1.8, vm + Math.sin((k / 16) * 6.283) * 1.8, um + Math.cos(((k + 1) / 16) * 6.283) * 1.8, vm + Math.sin(((k + 1) / 16) * 6.283) * 1.8);
    } else if (a.kind === 'pitch' && String(a.sport).startsWith('rugby')) {
      // rugby pitch: tall white H-posts at each end; with "fence": "security" in
      // location.config.json → "areas", a high galvanised mesh fence topped with barbed wire
      // all round it, a few metres out, with no way in (local knowledge)
      const ob = orientedBox(ring);
      if (!ob) continue;
      for (const s of [-1, 1]) {
        const [x, z] = ob.at(s > 0 ? ob.u1 - 0.1 : ob.u0 + 0.1, (ob.v0 + ob.v1) / 2);
        const T = frame(x, z, ob.rot + Math.PI / 2);
        const m0 = eq.mark();
        rugbyPosts(eq, T);
        eq.rigid(m0, x, z);
        for (const lx of [-2.8, 2.8]) { const [cx, , cz] = T(lx, 0, 0); colliders.push({ x: cx, z: cz, r: 0.12, h: 10 }); }
      }
      if (a.fence === 'security') {
        const m = 5, { u0, u1, v0, v1 } = ob;
        const box = [ob.at(u0 - m, v0 - m), ob.at(u1 + m, v0 - m), ob.at(u1 + m, v1 + m), ob.at(u0 - m, v1 + m)];
        const [cx, cz] = ob.at((u0 + u1) / 2, (v0 + v1) / 2);
        for (let i = 0; i < 4; i++) {
          const [ax, az] = box[i], [bx, bz] = box[(i + 1) % 4];
          kit.run(ax, az, bx, bz, 'mesh', { tint: '#9ea4a8', h: 2.4, clearance: 0, dedupe: false }); // 2.4 m: too high to climb
          barbedWire(eq, ax, az, bx, bz, 2.4, [(ax + bx) / 2 - cx, (az + bz) / 2 - cz]);
        }
      }
    } else if (a.kind === 'pitch' && isGrassPitch(a) && a.area < 20000) {
      const ob = orientedBox(ring);
      if (!ob) continue;
      const big = a.area > 5000, w = big ? 7.32 : a.area > 2500 ? 4.88 : 3.66, h = big ? 2.44 : a.area > 2500 ? 2.13 : 1.83;
      for (const s of [-1, 1]) {
        const [x, z] = ob.at(s > 0 ? ob.u1 - 0.06 : ob.u0 + 0.06, (ob.v0 + ob.v1) / 2); // posts on the painted goal line
        const r = ob.rot + (s > 0 ? Math.PI / 2 : -Math.PI / 2); // goal frame's +z (the net) points out of the pitch
        const m0 = eq.mark();
        goal(kit, eq, x, z, r, w, h);
        eq.rigid(m0, x, z);
        // the goal mouth, for goal confetti (src/game/Football.js): along the line, inward normal
        pitchGoals.push({ x, z, dx: Math.cos(r), dz: -Math.sin(r), nx: -Math.sin(r), nz: -Math.cos(r), half: w / 2, height: h, depth: Math.min(1.5, h * 0.8) });
        const T = frame(x, z, r);
        for (const lx of [-w / 2, w / 2]) { const [cx, , cz] = T(lx, 0, 0); colliders.push({ x: cx, z: cz, r: 0.1 }); }
      }
    }
  }

  // lamp columns, benches and bins along footpaths through parks and recreation grounds
  const parks = f.areas.filter((a) => ['park', 'recreation_ground', 'grass'].includes(a.kind) && a.area > 2500);
  const inPark = (x, z) => parks.some((a) => pointInPolygon(x, z, a.rings));
  const near = (list, x, z, d) => list.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < d * d);
  for (const r of pathRoads) {
    if (r.kind !== 'path') continue;
    let acc = 0, nextLamp = 10, nextSeat = 25, side = 1;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.3) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      while (nextLamp <= acc + len) {
        const t = nextLamp - acc;
        nextLamp += 34;
        const off = r.width / 2 + 0.5;
        const x = ax + dx * t + dz * off * side, z = az + dz * t - dx * off * side;
        if (!inPark(x, z) || collision.insideBuilding(x, z) || near(props, x, z, 12)) continue;
        props.push({ kind: 'park_lamp', x, z, rot: Math.atan2(dz * side, -dx * side) });
        side = -side;
      }
      while (nextSeat <= acc + len) {
        const t = nextSeat - acc;
        nextSeat += 70;
        const off = r.width / 2 + 0.9;
        const x = ax + dx * t - dz * off, z = az + dz * t + dx * off;
        if (!inPark(x, z) || near(props, x, z, 4) || roadIndex.nearest(x, z, 1.2, (q) => q !== r)) continue;
        props.push({ kind: 'bench', x, z, rot: 0 });
        const bxx = x + dx * 1.6, bzz = z + dz * 1.6;
        props.push({ kind: 'bin', x: bxx, z: bzz, rot: 0 });
      }
      acc += len;
    }
  }
  if (cageBin) props.push(cageBin);
  // benches face the path: models face -z, so -z must point back across the path
  for (const p of props) {
    if (p.kind !== 'bench' || p.fixed) continue;
    const n = roadIndex.nearest(p.x, p.z, 4, (q) => q.kind === 'path');
    if (n) p.rot = facing(p, n.road);
  }

  // hand-placed pavilion(s)
  for (const e of config.extras || []) {
    if (e.type !== 'pavilion') continue;
    const p = projection.toLocal(e.lat, e.lon);
    const rot = ((e.rotation || 0) * Math.PI) / 180, L = e.length || 9, W = e.width || 4;
    const m0 = eq.mark();
    pavilion(eq, p.x, p.z, rot, L, W);
    eq.rigid(m0, p.x, p.z);
    const T = frame(p.x, p.z, rot);
    const corners = [[-L / 2, -W / 2], [L / 2, -W / 2], [L / 2, W / 2], [-L / 2, W / 2]].map(([u, v]) => { const q = T(u - 0.15 * Math.sign(u), 0, v + 0.15 * Math.sign(v)); return [q[0], q[2]]; });
    collision.addPolygon([corners], 3.6);
    hardMask?.polygon(corners);
  }

  // --- meshes
  const meshes = kit.meshes(textures);
  if (!eq.empty) meshes.push(Object.assign(new THREE.Mesh(eq.build(), propMaterial({ uTime: { value: 0 } })), { name: 'play-equipment' }));
  const flat = (mb, mat, name) => {
    if (mb.empty) return;
    const m = new THREE.Mesh(mb.build(), mat);
    m.receiveShadow = true; m.name = name;
    meshes.push(m);
  };
  const decal = (opts) => new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, ...opts });
  flat(bark, decal({ map: barkTexture(), roughness: 0.95 }), 'bark-chips');
  flat(wet, decal({ map: wetpourTexture(), roughness: 0.8 }), 'wet-pour');
  // gravel is the surround: the bowling green, bark chips and wet-pour lie over it (one step lower, or
  // where they overlap they flicker)
  flat(gravel, decal({ map: gravelTexture(), roughness: 0.95, polygonOffsetFactor: -1.75, polygonOffsetUnits: -6 }), 'gravel');
  flat(court, surfaceMaterial({ textures, tex: 'asphalt', color: '#c2cbbf', scale: 4, order: 2 }), 'court');
  flat(skate, surfaceMaterial({ textures, tex: 'concrete', color: '#e0ddd6', scale: 3, order: 2 }), 'skate-park');
  flat(green, surfaceMaterial({ textures, tex: 'grass', color: '#7bb05a', scale: 2, order: 2, roughness: 0.9 }), 'bowling-green');
  flat(lines, decal({ color: '#f1f1ea', roughness: 0.7, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }), 'court-lines');
  for (const m of meshes) { if (m.name === 'play-equipment' || m.name === 'fences' || m.name === 'fence-posts') m.castShadow = true; m.matrixAutoUpdate = false; }
  for (const g of swingGateDefs) if (!g.used) console.warn('[park] swing_gate isn\'t on a playground fence, so it was skipped', g);
  return { meshes, props, trees, colliders, cage, pitchGoals, swingGates, play };
}

function facing(p, road) {
  let best = null, bd = Infinity;
  for (let i = 0; i < road.points.length - 1; i++) {
    const [ax, az] = road.points[i], [bx, bz] = road.points[i + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.z - az) * dz) / l2));
    const cx = ax + dx * t, cz = az + dz * t, d = Math.hypot(p.x - cx, p.z - cz);
    if (d < bd) { bd = d; best = [cx, cz]; }
  }
  return best ? Math.atan2(-(best[0] - p.x), -(best[1] - p.z)) : 0;
}
