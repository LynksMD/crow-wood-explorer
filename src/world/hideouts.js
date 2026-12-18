import * as THREE from 'three';
import { PB, propMaterial, tube, lathe } from './props.js';
import { mulberry32 } from './geometryUtils.js';
import { pointInPolygon } from './osm.js';

/**
 * Hiding spots for hide and seek (src/game/hide): stick dens, log piles and thick bushes,
 * throughout The Bongs and in Crow Wood Park ("Crowy"). The biggest den, The Den, sits in
 * the middle of the main wood with a log seat and a cold fire ring in front of it.
 *
 * Placement is seeded and only reads the map, so every player's game puts each spot in the
 * same place with the same index: online, "hide:7" is the same den for everyone.
 *
 * planHideouts() picks the places (pure: the checks are passed in, so it runs in tests);
 * buildHideouts() makes the meshes and colliders and returns the play defs.
 */

export const ARENA_NAMES = { bongs: /^the bongs$/i, park: /^crow wood park$/i };
const BONGS_SPACING = 26; // m between spots in The Bongs
const PARK_SPACING = 15; // and in Crowy, which is much smaller
const BONGS_MAX = 32;
const PARK_MAX = 8;
const NEED = { den: 2.1, logs: 1.7, bush: 1.9 }; // clear radius each kind needs

/** Centre of a ring's points. */
function centroid(ring) {
  let x = 0, z = 0;
  for (const p of ring) { x += p[0]; z += p[1]; }
  return [x / ring.length, z / ring.length];
}

/** The two play areas: The Bongs (the biggest area with that name) and Crow Wood Park. */
export function hideAreas(areas) {
  const bongs = areas.filter((a) => ARENA_NAMES.bongs.test(a.name || '')).sort((a, b) => b.area - a.area)[0] || null;
  const park = areas.find((a) => ARENA_NAMES.park.test(a.name || '')) || null;
  return { bongs, park };
}

/**
 * Where the hiding spots go.
 * @param areas features.areas (rings as [[x, z]…])
 * @param ok (x, z, r) => is there room for something r metres across here (no road, wall, tree, pitch)?
 * @param doorDir (x, z) => yaw the opening should face (towards the nearest path), or null
 * @returns [{ kind, name, x, z, rot, main? }] (The Den first)
 */
export function planHideouts(areas, { ok, doorDir = () => null, seed = 4242 } = {}) {
  const { bongs, park } = hideAreas(areas);
  const rnd = mulberry32(seed);
  const woods = bongs ? areas.filter((a) => a.kind === 'wood' && pointInPolygon(...centroid(a.rings[0]), bongs.rings)) : [];
  const inWood = (x, z) => woods.some((w) => pointInPolygon(x, z, w.rings));
  const spots = [];
  const farFromAll = (x, z, d) => spots.every((s) => Math.hypot(s.x - x, s.z - z) >= d);
  const facing = (x, z) => doorDir(x, z) ?? rnd() * Math.PI * 2;

  const candidates = (area, step) => {
    const ring = area.rings[0];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    const out = [];
    for (let gx = minX; gx < maxX; gx += step) {
      for (let gz = minZ; gz < maxZ; gz += step) {
        const x = gx + rnd() * step, z = gz + rnd() * step;
        if (pointInPolygon(x, z, area.rings)) out.push([x, z]);
      }
    }
    // shuffle (seeded), so spots spread over the area instead of filling it row by row
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  };

  // The Den: in the biggest wood, as near its middle as there's room
  const mainWood = [...woods].sort((a, b) => b.area - a.area)[0];
  if (mainWood) {
    const [cx, cz] = centroid(mainWood.rings[0]);
    const near = candidates(mainWood, 3).sort((a, b) => Math.hypot(a[0] - cx, a[1] - cz) - Math.hypot(b[0] - cx, b[1] - cz));
    const at = near.find(([x, z]) => ok(x, z, NEED.den + 0.6));
    if (at) spots.push({ kind: 'den', name: 'The Den', main: true, x: at[0], z: at[1], rot: facing(at[0], at[1]) });
  }

  const fill = (area, step, spacing, max) => {
    if (!area) return;
    let n = 0;
    for (const [x, z] of candidates(area, step)) {
      if (n >= max) break;
      if (!farFromAll(x, z, spacing)) continue;
      const wood = inWood(x, z), r = rnd();
      const kind = wood ? (r < 0.45 ? 'den' : r < 0.75 ? 'logs' : 'bush') : r < 0.15 ? 'den' : r < 0.55 ? 'logs' : 'bush';
      if (!ok(x, z, NEED[kind])) continue;
      spots.push({ kind, x, z, rot: facing(x, z) });
      n++;
    }
  };
  fill(bongs, 7, BONGS_SPACING, BONGS_MAX);
  fill(park, 5, PARK_SPACING, PARK_MAX);
  for (const s of spots) {
    s.x = Math.round(s.x * 100) / 100;
    s.z = Math.round(s.z * 100) / 100;
    s.rot = Math.round(s.rot * 1000) / 1000;
    s.name ||= s.kind === 'den' ? 'the den' : s.kind === 'logs' ? 'the log pile' : 'the bushes';
  }
  return spots;
}

/* ------------------------------------------------------------------ meshes */

const BARK = ['#5a4632', '#6b5440', '#4a3a2a', '#7a6248', '#584a3a'].map((c) => new THREE.Color(c));
const CUT = new THREE.Color('#c9a77a');
const STONE = ['#8a8783', '#77746f', '#9c978f'].map((c) => new THREE.Color(c));

/** Local (lx, ly, lz) around (x, z) turned by rot (local -z is the front) → [x, y, z]. */
const at = (s, y0) => (lx, ly, lz) => {
  const c = Math.cos(s.rot), n = Math.sin(s.rot);
  return [s.x + lx * c + lz * n, y0 + ly, s.z - lx * n + lz * c];
};

/** A flat disc closing the end of a log. */
function cap(b, centre, axis, r, color, seg = 8) {
  const A = new THREE.Vector3(...axis).normalize();
  const t1 = Math.abs(A.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const t2 = new THREE.Vector3().crossVectors(A, t1).normalize();
  t1.crossVectors(t2, A).normalize();
  const C = new THREE.Vector3(...centre);
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
    const p0 = C.clone().addScaledVector(t1, Math.cos(a0) * r).addScaledVector(t2, Math.sin(a0) * r);
    const p1 = C.clone().addScaledVector(t1, Math.cos(a1) * r).addScaledVector(t2, Math.sin(a1) * r);
    b.triToward(axis, [C.x, C.y, C.z], [p0.x, p0.y, p0.z], [p1.x, p1.y, p1.z], color);
  }
}

function log(b, P, a, c, r, rnd) {
  const A = P(...a), B = P(...c);
  tube(b, A, B, r, BARK[Math.floor(rnd() * BARK.length)], 7);
  const ax = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
  cap(b, B, ax, r, CUT);
  cap(b, A, ax.map((v) => -v), r, CUT);
}

/**
 * A stick den: a ridge pole from a crossed pair of sticks at the front down to the ground at
 * the back, with sticks leaned against it from both sides. Open at the front (local -z).
 */
function den(b, s, y0, rnd, big) {
  const P = at(s, y0);
  const H = big ? 1.75 : 1.45, L = big ? 3.8 : 3.0, W = big ? 1.45 : 1.15;
  const bark = () => BARK[Math.floor(rnd() * BARK.length)];
  const front = -L / 2, back = L / 2 + 0.2;
  // the crossed front sticks and the ridge pole
  tube(b, P(-W * 0.8, 0, front + 0.05), P(0.18, H + 0.3, front), 0.05, bark(), 6);
  tube(b, P(W * 0.8, 0, front + 0.05), P(-0.18, H + 0.3, front), 0.05, bark(), 6);
  tube(b, P(0, H + 0.05, front - 0.25), P(0, 0.05, back), 0.06, bark(), 6);
  // sticks leaned on the ridge from each side; none across the doorway
  const n = big ? 22 : 16;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const t = 0.06 + (i / (n - 1)) * 0.9 + (rnd() - 0.5) * 0.03;
      const rz = front + (back - front) * t, ry = H * (1 - t) + 0.05 * t;
      const foot = W * (1 - t * 0.55) * (0.95 + rnd() * 0.15);
      const over = 0.12 + rnd() * 0.18; // the tops poke past the ridge
      tube(b, P(side * foot, 0, rz + (rnd() - 0.5) * 0.2), P(-side * over, ry + over * 0.6, rz + (rnd() - 0.5) * 0.15), 0.025 + rnd() * 0.025, bark(), 5);
    }
  }
  if (!big) return;
  // The Den: a log to sit on and a ring of stones round an old fire, out front
  log(b, P, [-1.6, 0.17, front - 1.9], [-0.1, 0.17, front - 2.5], 0.17, rnd);
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2, [x, y, z] = P(1.1 + Math.cos(a) * 0.45, 0, front - 2.1 + Math.sin(a) * 0.45);
    const r = 0.1 + rnd() * 0.05;
    lathe(b, [[r, y], [r * 1.05, y + r * 0.5], [r * 0.6, y + r * 1.05], [0, y + r * 1.2]], STONE[k % 3], { x, z, seg: 7 });
  }
  tube(b, P(1.0, 0.04, front - 2.1), P(1.25, 0.06, front - 2.0), 0.03, new THREE.Color('#2c2621'), 5); // charred sticks
  tube(b, P(1.15, 0.04, front - 2.25), P(1.05, 0.07, front - 1.95), 0.03, new THREE.Color('#2c2621'), 5);
}

/** A pile of cut logs (or, one in three, a fallen trunk) to crouch behind. */
function logs(b, s, y0, rnd) {
  const P = at(s, y0);
  if (rnd() < 0.33) {
    const r = 0.36;
    log(b, P, [-2.6, r, -0.05], [2.4, r * 0.9, 0.1], r, rnd);
    tube(b, P(-0.6, r * 1.7, 0), P(-1.6, 1.15, -0.4), 0.06, BARK[1], 5); // a broken branch
    return;
  }
  const r = 0.19, len = 1.25;
  const row = (y, xs) => { for (const x of xs) log(b, P, [-len, y, x], [len + (rnd() - 0.5) * 0.3, y, x + (rnd() - 0.5) * 0.08], r * (0.9 + rnd() * 0.2), rnd); };
  row(r, [-0.4, 0, 0.4]);
  row(r * 2.7, [-0.2, 0.2]);
  row(r * 4.4, [0]);
}

/**
 * Meshes, colliders and play defs for the planned spots.
 * @returns { meshes, trees (bushes for the tree field), play (defs for PlayKit), colliders }
 */
export function buildHideouts(spots, { heightAt = () => 0, uniforms = { uTime: { value: 0 } } } = {}) {
  const b = new PB().set(0.95);
  const rnd = mulberry32(777);
  const trees = [], play = [], colliders = [];
  spots.forEach((s, i) => {
    const y0 = heightAt(s.x, s.z);
    const local = (lx, lz) => [s.x + lx * Math.cos(s.rot) + lz * Math.sin(s.rot), s.z - lx * Math.sin(s.rot) + lz * Math.cos(s.rot)];
    let seat, doors, facing = s.rot;
    if (s.kind === 'den') {
      den(b, s, y0, rnd, !!s.main);
      const L = s.main ? 3.8 : 3.0;
      // tucked in against a bush or two at the back
      for (const side of s.main ? [-1, 1] : [rnd() < 0.5 ? -1 : 1]) {
        const [x, z] = local(side * (1.6 + rnd() * 0.4), L / 2 - 0.2 + rnd() * 0.6);
        trees.push({ x, z, species: 'bush', scale: 1.2 + rnd() * 0.4 });
      }
      seat = local(0, -L / 2 + 0.75);
      doors = [local(0, -L / 2 - 0.9)];
      for (const [lz, r] of [[-L / 2 + 0.9, 1.0], [0.3, 0.85], [L / 2 - 0.4, 0.55]]) colliders.push({ ...xz(local(0, lz)), r, h: 1.8 });
    } else if (s.kind === 'logs') {
      logs(b, s, y0, rnd);
      seat = local(0, 0.8); // tucked in behind, back to the logs
      facing = s.rot + Math.PI;
      doors = [local(0, 1.5), local(0, -1.3)];
      colliders.push({ ...xz(local(-0.75, 0)), r: 0.6, h: 0.9 }, { ...xz(local(0.75, 0)), r: 0.6, h: 0.9 });
    } else {
      // three big bushes round a hollow you crawl into
      for (let k = 0; k < 3; k++) {
        const a = s.rot + (k / 3) * Math.PI * 2 + 0.5, d = 1.25 + rnd() * 0.25;
        trees.push({ x: s.x + Math.sin(a) * d, z: s.z + Math.cos(a) * d, species: 'bush', scale: 1.35 + rnd() * 0.35 });
      }
      seat = [s.x, s.z];
      doors = [local(0, -2.1), local(0, 2.1)];
    }
    play.push({
      type: 'hide', index: i, kind: s.kind, name: s.name, main: !!s.main, x: s.x, z: s.z, rot: s.rot,
      seat: { x: seat[0], z: seat[1], y: heightAt(seat[0], seat[1]) + 0.1, facing },
      doors: doors.map(([x, z]) => ({ x, z, y: heightAt(x, z) })),
    });
  });
  const meshes = [];
  if (!b.empty) {
    const m = new THREE.Mesh(b.build(), propMaterial(uniforms));
    m.castShadow = m.receiveShadow = true;
    m.name = 'hideouts';
    m.userData.onTerrain = true; // built on heightAt already
    m.matrixAutoUpdate = false;
    meshes.push(m);
  }
  return { meshes, trees, play, colliders };
}

const xz = ([x, z]) => ({ x, z });
