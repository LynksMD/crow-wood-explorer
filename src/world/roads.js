import * as THREE from 'three';
import { MeshBuilder } from './geometryUtils.js';
import { surfaceMaterial } from './surfaceMaterial.js';

/**
 * Builds the street network from OpenStreetMap roads, UK style:
 *  carriageway (asphalt) · kerbstones · pavements (respecting sidewalk=* tags) ·
 *  park paths and woodland tracks with worn edges · turning circles ·
 *  markings: centre lines, trunk-road edge lines, give-way lines at T-junctions,
 *  zebra crossings (+ Belisha beacons) and signal-controlled crossings (+ signal poles) ·
 *  street name plates at junctions, using the real street names.
 */
const Y = 0.012; // every flat layer sits at the same height; draw order + polygon offset decide what's on top
const KERB = 0.3;
const CARRIAGEWAY = new Set(['major', 'minor', 'service']);
const RANK = { major: 3, minor: 2, service: 1 };
const PAVED_BY_DEFAULT = new Set(['primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street']);

function dirAt(points, i) {
  const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}
// Left of a heading (x east, z south): heading north (0,-1) → left is west (-1,0).
const leftOf = ([dx, dz]) => [dz, -dx];

/** Flat strip between two offsets from the centreline (positive = left). uv = (metres along, 0..1 across). */
function addStrip(mb, pts, offA, offB, color = null) {
  const n = pts.length;
  if (n < 2) return;
  const A = [], B = [], along = [0];
  for (let i = 0; i < n; i++) {
    if (i > 0) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const d = dirAt(pts, i);
    const [lx, lz] = leftOf(d);
    // miter: keep constant width around bends
    let k = 1;
    if (i > 0 && i < n - 1) {
      const d2 = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
      const l2 = Math.hypot(d2[0], d2[1]) || 1;
      const [l2x, l2z] = leftOf([d2[0] / l2, d2[1] / l2]);
      k = 1 / Math.max(0.5, lx * l2x + lz * l2z);
    }
    A.push([pts[i][0] + lx * offA * k, pts[i][1] + lz * offA * k]);
    B.push([pts[i][0] + lx * offB * k, pts[i][1] + lz * offB * k]);
  }
  for (let i = 0; i < n - 1; i++) {
    mb.quadToward([0, 1, 0],
      [A[i][0], Y, A[i][1], along[i], 0], [B[i][0], Y, B[i][1], along[i], 1],
      [B[i + 1][0], Y, B[i + 1][1], along[i + 1], 1], [A[i + 1][0], Y, A[i + 1][1], along[i + 1], 0], color);
  }
}

/**
 * A speed hump (round top, 3.7 m long) or a raised table (flat top, 1 m ramps), 75 mm high, kerb to
 * kerb across the carriageway, with a white triangle on each approach ramp for the lane that drives
 * up it (UK: traffic keeps left). The ground height follows it (Terrain.addBump), so cars bump over
 * it and people step up onto it.
 */
export function calmingProfile(type) {
  const H = 0.075;
  if (type === 'table') {
    const top = 3.4, ramp = 1.0; // half-length of the flat top, ramp length
    return { half: top + ramp, ramp, h: (a) => { const u = Math.abs(a); return u <= top ? H : u >= top + ramp ? 0 : H * (1 - (u - top) / ramp); } };
  }
  const half = 1.85;
  return { half, ramp: half, h: (a) => { const u = Math.abs(a) / half; return u >= 1 ? 0 : H * (1 - u * u); } };
}

function addCalming(mb, paint, terrain, c, d, hw, white) {
  const { half, ramp, h } = calmingProfile(c.type);
  const lft = leftOf(d);
  const at = (a, s, lift = 0) => [c.x + d[0] * a + lft[0] * s, Y + h(a) + lift, c.z + d[1] * a + lft[1] * s];
  const steps = c.type === 'table' ? [-half, -half + ramp, half - ramp, half] : Array.from({ length: 9 }, (_, k) => -half + (k / 8) * 2 * half);
  for (let k = 0; k < steps.length - 1; k++) {
    const a0 = steps[k], a1 = steps[k + 1];
    mb.quadToward([0, 1, 0], [...at(a0, -hw), a0, 0], [...at(a0, hw), a0, 1], [...at(a1, hw), a1, 1], [...at(a1, -hw), a1, 0]);
    for (const s of [hw, -hw]) { // the raised edge at each kerb
      const p0 = at(a0, s), p1 = at(a1, s);
      mb.quadToward([lft[0] * Math.sign(s), 0, lft[1] * Math.sign(s)], [p0[0], Y, p0[2], a0, 0], [p1[0], Y, p1[2], a1, 0], [...p1, a1, 0.02], [...p0, a0, 0.02]);
    }
  }
  // white triangles: base at the foot of the ramp, point up it, one per lane
  const tri = (sgn) => {
    const s = sgn * hw / 2, aFoot = -sgn * half, aTip = -sgn * (half - Math.min(ramp, 1.2) * 0.95), bw = Math.min(0.8, hw / 2 - 0.2);
    const sample = (a, o) => at(a, s + o, 0.006);
    const n = 4;
    for (let k = 0; k < n; k++) { // split along the ramp so the paint follows the hump's curve
      const t0 = k / n, t1 = (k + 1) / n;
      const a0 = aFoot + (aTip - aFoot) * t0, a1 = aFoot + (aTip - aFoot) * t1;
      const w0 = bw * (1 - t0), w1 = bw * (1 - t1);
      paint.quadToward([0, 1, 0], [...sample(a0, -w0), 0, 0], [...sample(a0, w0), 0, 0], [...sample(a1, w1), 0, 0], [...sample(a1, -w1), 0, 0], white);
    }
  };
  tri(1); tri(-1);
  if (terrain) {
    const ring = [at(-half, -hw), at(half, -hw), at(half, hw), at(-half, hw)].map((p) => [p[0], p[2]]);
    terrain.addBump(ring, (x, z) => h((x - c.x) * d[0] + (z - c.z) * d[1]));
  }
}

function addDisc(mb, x, z, r, seg = 18, color = null) {
  for (let i = 0; i < seg; i++) {
    const a1 = (i / seg) * Math.PI * 2, a2 = ((i + 1) / seg) * Math.PI * 2;
    mb.triToward([0, 1, 0], [x, Y, z, 0, 0.5], [x + Math.cos(a1) * r, Y, z + Math.sin(a1) * r, 0, 0.5], [x + Math.cos(a2) * r, Y, z + Math.sin(a2) * r, 0, 0.5], color);
  }
}

function addAnnulus(mb, x, z, r0, r1, seg = 28) {
  for (let i = 0; i < seg; i++) {
    const a1 = (i / seg) * Math.PI * 2, a2 = ((i + 1) / seg) * Math.PI * 2;
    const c1 = Math.cos(a1), s1 = Math.sin(a1), c2 = Math.cos(a2), s2 = Math.sin(a2);
    mb.quadToward([0, 1, 0],
      [x + c1 * r0, Y, z + s1 * r0, a1 * r0, 0], [x + c1 * r1, Y, z + s1 * r1, a1 * r0, 1],
      [x + c2 * r1, Y, z + s2 * r1, a2 * r0, 1], [x + c2 * r0, Y, z + s2 * r0, a2 * r0, 0]);
  }
}

/** A painted rectangle centred at (x, z), `len` along `dir`, `wid` across. */
function addPaint(mb, x, z, dir, len, wid, color) {
  const [dx, dz] = dir, [lx, lz] = leftOf(dir);
  const hl = len / 2, hw = wid / 2;
  const P = (a, b) => [x + dx * a + lx * b, Y, z + dz * a + lz * b, 0, 0.5];
  mb.quadToward([0, 1, 0], P(-hl, -hw), P(hl, -hw), P(hl, hw), P(-hl, hw), color);
}

/** Solid line parallel to a polyline, painted only between along-distances a..b (clipped exactly). */
function addLineRange(mb, pts, off, width, color, a, b) {
  let dist = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const t0 = Math.max(0, a - dist), t1 = Math.min(len, b - dist);
    if (t1 > t0) {
      const d = [(bx - ax) / len, (bz - az) / len], [lx, lz] = leftOf(d), c = (t0 + t1) / 2;
      addPaint(mb, ax + d[0] * c + lx * off, az + d[1] * c + lz * off, d, t1 - t0, width, color);
    }
    dist += len;
  }
}

/** Dashed line parallel to a polyline at lateral offset `off`. */
function addDashedLine(mb, pts, off, dash, gap, width, color, start = 0, end = Infinity) {
  let dist = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const d = [(bx - ax) / len, (bz - az) / len];
    const [lx, lz] = leftOf(d);
    const period = dash + gap;
    let t = (period - (dist % period)) % period;
    if (gap === 0) t = 0;
    while (t < len) {
      const t2 = Math.min(len, t + dash);
      const g0 = dist + t, g1 = dist + t2;
      if (g1 > start && g0 < end) {
        const c = (t + t2) / 2;
        addPaint(mb, ax + d[0] * c + lx * off, az + d[1] * c + lz * off, d, t2 - t, width, color);
      }
      t += gap === 0 ? len : period;
    }
    dist += len;
  }
}

const CONCRETE_JOINTS = `
  {
    float bay = 4.6;
    float dj = abs(fract(vRoad.x / bay + 0.5) - 0.5) * bay;            // metres to the nearest transverse joint
    float fw = max(fwidth(vRoad.x), 1e-3);
    float joint = 1.0 - smoothstep(0.015, 0.015 + fw * 1.5, dj);
    float dl = abs(vRoad.y - 0.5);
    float fy = max(fwidth(vRoad.y), 1e-4);
    joint = max(joint, 1.0 - smoothstep(0.003, 0.003 + fy * 1.5, dl)); // longitudinal joint down the middle
    float slab = h21(vec2(floor(vRoad.x / bay), step(0.5, vRoad.y)));
    diffuseColor.rgb *= mix(0.93, 1.04, slab);
    diffuseColor.rgb *= 1.0 - joint * 0.45;
  }`;

export function sidewalks(road) {
  const s = road.sidewalk;
  const verge = road.verge || 0; // grass strip between the kerb and the footway (config "roads" override)
  if (s === 'no' || s === 'none' || s === 'separate') return { left: 0, right: 0, verge: 0 };
  const w = road.kind === 'major' ? 2.0 : 1.8;
  if (s === 'left') return { left: w, right: 0, verge };
  if (s === 'right') return { left: 0, right: w, verge };
  if (s === 'both' || s === 'yes' || PAVED_BY_DEFAULT.has(road.highway)) return { left: w, right: w, verge };
  return { left: 0, right: 0, verge: 0 };
}

/**
 * A bridge deck's height at (x, z): the ground at its two ends, joined in a straight line along
 * the way (by the nearest point on it). (x, z, terrain) → y.
 */
export function bridgeDeck(points) {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = along.at(-1) || 1;
  let ends = null;
  return (x, z, terrain) => {
    ends ||= [terrain.ground(...points[0]), terrain.ground(...points.at(-1))];
    let best = Infinity, at = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i], [bx, bz] = points[i + 1];
      const L = Math.hypot(bx - ax, bz - az) || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (L * L)));
      const d = Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z);
      if (d < best) { best = d; at = along[i] + t * L; }
    }
    return ends[0] + (ends[1] - ends[0]) * (at / total);
  };
}

/**
 * A bridge's concrete sides along a polyline: on each side (wl left, wr right of the centre line)
 * a deck edge 0.9 m deep below the road and a solid parapet 1.05 m above it, 0.3 m thick, and the
 * deck's underside. Built at y = 0 (drape.js lifts it to the deck).
 */
function bridgeSides(b, pts, wl, wr) {
  const D = 0.9, H = 1.05, T = 0.3;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const l = Math.hypot(bx - ax, bz - az) || 1, dx = (bx - ax) / l, dz = (bz - az) / l;
    const [lx, lz] = leftOf([dx, dz]);
    const at = (x, z, o, y) => [x + lx * o, y, z + lz * o];
    for (const [side, w] of [[1, wl], [-1, wr]]) {
      const o = side * w, oi = side * (w - T), out = [lx * side, 0, lz * side];
      b.quadToward(out, at(ax, az, o, -D), at(bx, bz, o, -D), at(bx, bz, o, H), at(ax, az, o, H)); // outer face
      b.quadToward([-out[0], 0, -out[2]], at(ax, az, oi, 0), at(bx, bz, oi, 0), at(bx, bz, oi, H), at(ax, az, oi, H)); // inner face
      b.quadToward([0, 1, 0], at(ax, az, oi, H), at(bx, bz, oi, H), at(bx, bz, o, H), at(ax, az, o, H)); // coping
    }
    b.quadToward([0, -1, 0], at(ax, az, wl, -D), at(bx, bz, wl, -D), at(bx, bz, -wr, -D), at(ax, az, -wr, -D)); // underside
  }
}

/** A polygon round a polyline, hw either side (the deck's footprint for heightAt). */
function deckRing(points, hw) {
  const left = [], right = [];
  for (let i = 0; i < points.length; i++) {
    const [dx, dz] = dirAt(points, i);
    left.push([points[i][0] - dz * hw, points[i][1] + dx * hw]);
    right.push([points[i][0] + dz * hw, points[i][1] - dx * hw]);
  }
  return [...left, ...right.reverse()];
}

export function buildRoads(features, { textures, atlas, bounds = null, terrain = null }) {
  const L = {
    pavement: new MeshBuilder(), kerb: new MeshBuilder(), service: new MeshBuilder(), minor: new MeshBuilder(), major: new MeshBuilder(),
    concrete: new MeshBuilder(), path: new MeshBuilder(), slabs: new MeshBuilder(), dirt: new MeshBuilder(), track: new MeshBuilder(), paint: new MeshBuilder(), rail: new MeshBuilder(),
  };
  const white = new THREE.Color('#f2f1ea'), yellow = new THREE.Color('#e8c22a');
  const layerOf = (r) => (r.surfaceOverride === 'concrete' ? 'concrete' : r.kind);
  const props = []; // { kind, x, z, rot }
  const plates = [];

  // --- Which roads meet at which nodes ---
  const nodeRoads = new Map();
  for (const r of features.roads) {
    if (!CARRIAGEWAY.has(r.kind)) continue;
    r.nodeIds?.forEach((id, i) => {
      if (!nodeRoads.has(id)) nodeRoads.set(id, []);
      nodeRoads.get(id).push({ road: r, i });
    });
  }

  // --- Surfaces ---
  const builders = Object.values(L);
  const decks = new MeshBuilder(); // bridges' concrete edges and parapets
  for (const r of features.roads) {
    const hw = r.width / 2;
    // a bridge spans straight between the ground at its two ends on real terrain (the DTM has
    // the cutting or valley under it, not the deck): its strips are lifted by deck() (drape.js)
    const deck = r.bridge && r.points.length >= 2 ? bridgeDeck(r.points) : null;
    const marks = deck ? builders.map((m) => m.mark()) : null;
    if (deck) terrain?.addDeck(deckRing(r.points, hw + 2.2), deck);
    if (CARRIAGEWAY.has(r.kind)) {
      addStrip(L[layerOf(r)], r.points, -hw, hw);
      for (const end of [0, r.points.length - 1]) addDisc(L[layerOf(r)], r.points[end][0], r.points[end][1], hw);
      const sw = sidewalks(r), g = KERB + sw.verge;
      if (sw.left) { addStrip(L.kerb, r.points, hw, hw + KERB); addStrip(L.pavement, r.points, hw + g, hw + g + sw.left); }
      if (sw.right) { addStrip(L.kerb, r.points, -hw, -hw - KERB); addStrip(L.pavement, r.points, -hw - g, -hw - g - sw.right); }
      const dyl = r.markings?.find((m) => m.startsWith('double_yellow'));
      if (dyl) {
        // no-waiting lines along the kerb(s), broken where side roads join
        const along = [0];
        for (let i = 1; i < r.points.length; i++) along.push(along[i - 1] + Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]));
        const cuts = [];
        r.nodeIds?.forEach((id, i) => {
          for (const o of nodeRoads.get(id) || []) if (o.road !== r) cuts.push([along[i] - o.road.width / 2 - 2.5, along[i] + o.road.width / 2 + 2.5]);
        });
        cuts.sort((p, q) => p[0] - q[0]);
        const runs = [];
        let from = 0;
        for (const [c0, c1] of cuts) { if (c0 > from) runs.push([from, c0]); from = Math.max(from, c1); }
        if (from < along.at(-1)) runs.push([from, along.at(-1)]);
        const sides = dyl === 'double_yellow_left' ? [1] : dyl === 'double_yellow_right' ? [-1] : [1, -1]; // left/right of the way's drawing direction
        for (const [a, b] of runs) for (const side of sides) for (const o of [0.22, 0.4]) addLineRange(L.paint, r.points, side * (hw - o), 0.09, yellow, a, b);
      }
      // markings
      if (r.kind === 'major' && !r.oneway && r.width >= 6.5) addDashedLine(L.paint, r.points, 0, 4, 8, 0.12, white);
      if (r.oneway && (r.lanes || 1) >= 2) addDashedLine(L.paint, r.points, 0, 3, 6, 0.12, white);
      if (r.highway === 'trunk' || r.highway === 'primary') {
        addDashedLine(L.paint, r.points, hw - 0.35, 1, 0, 0.15, white);
        addDashedLine(L.paint, r.points, -hw + 0.35, 1, 0, 0.15, white);
      }
    } else {
      const layer = r.surface === 'paving_stones' || r.surface === 'concrete' ? 'slabs' : L[r.kind] ? r.kind : 'path';
      addStrip(L[layer], r.points, -hw, hw);
    }
    if (deck) {
      builders.forEach((m, i) => m.rigid(marks[i], r.points[0][0], r.points[0][1], { at: (x, z, t) => deck(x, z, t) + 0.02 }));
      const m0 = decks.mark();
      const sw = CARRIAGEWAY.has(r.kind) ? sidewalks(r) : { left: 0, right: 0, verge: 0 };
      bridgeSides(decks, r.points, hw + (sw.left ? KERB + sw.verge + sw.left : 0) + 0.3, hw + (sw.right ? KERB + sw.verge + sw.right : 0) + 0.3);
      decks.rigid(m0, r.points[0][0], r.points[0][1], { at: (x, z, t) => deck(x, z, t) });
    }
  }

  // --- Turning circles at the end of cul-de-sacs ---
  for (const tc of features.turningCircles || []) {
    const r = nodeRoads.get(tc.nodeId)?.[0]?.road;
    if (!r) continue;
    const R = Math.max(6, r.width * 1.25);
    addDisc(L[layerOf(r)], tc.x, tc.z, R, 28);
    const sw = sidewalks(r);
    if (sw.left || sw.right) {
      addAnnulus(L.kerb, tc.x, tc.z, R, R + KERB);
      addAnnulus(L.pavement, tc.x, tc.z, R + KERB + sw.verge, R + KERB + sw.verge + Math.max(sw.left, sw.right));
    }
  }

  // --- Junctions: give-way lines + street name plates on the minor road ---
  const platedNames = [];
  for (const r of features.roads) {
    if (!CARRIAGEWAY.has(r.kind) || !r.nodeIds) continue;
    for (const end of [0, r.points.length - 1]) {
      const others = (nodeRoads.get(r.nodeIds[end]) || []).filter((o) => o.road !== r);
      if (!others.length) continue;
      // We give way if a road runs *through* this node, or a more important road meets it.
      const major = others.find((o) => (o.i > 0 && o.i < o.road.points.length - 1) || RANK[o.road.kind] > RANK[r.kind]);
      if (!major || RANK[major.road.kind] < RANK[r.kind]) continue;
      const node = r.points[end];
      const next = end === 0 ? r.points[Math.min(2, r.points.length - 1)] : r.points[Math.max(0, r.points.length - 3)];
      let d = [next[0] - node[0], next[1] - node[1]];
      const dl = Math.hypot(d[0], d[1]);
      if (dl < 3) continue;
      d = [d[0] / dl, d[1] / dl]; // pointing away from the junction, into our road
      const hw = r.width / 2;
      const D = major.road.width / 2 + 0.5;
      if (D + 1 > dl) continue;
      // Give-way: double broken line across the lane approaching the junction (left side when driving in)
      if (r.kind !== 'service' || r.width >= 4.5) {
        const approachLeft = leftOf([-d[0], -d[1]]);
        const lanes = r.oneway ? [-hw, hw] : [0, hw];
        for (const k of [0, 0.45]) {
          const along = D + k;
          const cx = node[0] + d[0] * along, cz = node[1] + d[1] * along;
          for (let s = lanes[0] + 0.3; s < lanes[1] - 0.2; s += 0.9) {
            addPaint(L.paint, cx + approachLeft[0] * (s + 0.3), cz + approachLeft[1] * (s + 0.3), [approachLeft[0], approachLeft[1]], 0.6, 0.2, white);
          }
        }
        if (!r.oneway && r.width >= 5) {
          // short warning centre line leading into the junction
          const seg = [[node[0] + d[0] * (D + 1), node[1] + d[1] * (D + 1)], [node[0] + d[0] * Math.min(dl, D + 14), node[1] + d[1] * Math.min(dl, D + 14)]];
          addDashedLine(L.paint, seg, 0, 2, 1.2, 0.1, white);
        }
      }
      // Name plate on the corner (UK plates face the road you're turning from)
      const inside = !bounds || (r.points[end][0] > bounds.minX && r.points[end][0] < bounds.maxX && r.points[end][1] > bounds.minZ && r.points[end][1] < bounds.maxZ);
      if (r.name && atlas && inside) { // only plates you can walk up to: the map data runs well past the play area
        const near = platedNames.some((p) => p.name === r.name && Math.hypot(p.x - node[0], p.z - node[1]) < 40);
        const sw = sidewalks(r);
        if (!near) {
          const side = leftOf([-d[0], -d[1]]); // left-hand corner as you turn in
          const lat = hw + KERB + (sw.verge || 0) + Math.max(1.2, (sw.left || 1.4) * 0.75);
          const along = major.road.width / 2 + KERB + 1.6;
          const x = node[0] + d[0] * along + side[0] * lat, z = node[1] + d[1] * along + side[1] * lat;
          plates.push({ name: r.name, x, z, dir: d });
          platedNames.push({ name: r.name, x: node[0], z: node[1] });
        }
      }
    }
  }

  // --- Crossings ---
  const roadAtNode = (id) => (nodeRoads.get(id) || []).sort((a, b) => RANK[b.road.kind] - RANK[a.road.kind])[0];

  // --- Speed humps and raised tables (OSM traffic_calming; Belmont Road has both, OSM Sept 2026) ---
  for (const c of features.calming || []) {
    const hit = roadAtNode(c.nodeId);
    if (!hit) continue;
    const r = hit.road;
    addCalming(L[layerOf(r)], L.paint, terrain, c, dirAt(r.points, hit.i), r.width / 2, white);
  }
  for (const c of features.crossings || []) {
    const hit = roadAtNode(c.nodeId);
    if (!hit) continue;
    const r = hit.road;
    const d = dirAt(r.points, hit.i);
    const lft = leftOf(d);
    const hw = r.width / 2;
    const sw = sidewalks(r);
    const poleLat = hw + KERB + 0.45;
    if (c.type === 'zebra') {
      for (let s = -hw + 0.25; s <= hw - 0.25; s += 1.0) {
        addPaint(L.paint, c.x + lft[0] * s, c.z + lft[1] * s, d, 2.6, 0.5, white);
      }
      for (const side of [1, -1]) props.push({ kind: 'beacon', x: c.x + lft[0] * poleLat * side, z: c.z + lft[1] * poleLat * side, rot: 0 });
      // zig-zag approach markings along the kerbs
      for (const side of [1, -1]) {
        for (const sgn of [1, -1]) {
          for (let k = 0; k < 8; k++) {
            const a0 = sgn * (2.2 + k * 1.2);
            const off = (hw - 0.25) * side;
            const x0 = c.x + d[0] * a0 + lft[0] * (off - side * (k % 2 ? 0.25 : 0));
            const z0 = c.z + d[1] * a0 + lft[1] * (off - side * (k % 2 ? 0.25 : 0));
            const dd = [d[0] * sgn + lft[0] * side * 0.2 * (k % 2 ? 1 : -1), d[1] * sgn + lft[1] * side * 0.2 * (k % 2 ? 1 : -1)];
            const l = Math.hypot(dd[0], dd[1]);
            addPaint(L.paint, x0 + d[0] * sgn * 0.6, z0 + d[1] * sgn * 0.6, [dd[0] / l, dd[1] / l], 1.25, 0.1, white);
          }
        }
      }
    } else if (c.type === 'signals' || c.type === 'marked') {
      // studded crossing lines + stop lines for each direction
      for (const a of [-1.25, 1.25]) {
        for (let s = -hw + 0.2; s <= hw - 0.2; s += 0.35) addPaint(L.paint, c.x + d[0] * a + lft[0] * s, c.z + d[1] * a + lft[1] * s, d, 0.14, 0.14, white);
      }
      if (c.type === 'signals') {
        for (const sgn of [1, -1]) {
          // traffic approaching along +d*sgn stops before the crossing, in its left lane
          const travel = [d[0] * sgn, d[1] * sgn];
          const tl = leftOf(travel);
          const along = -3.0;
          const span = r.oneway ? [-hw, hw] : [0, hw];
          const mid = (span[0] + span[1]) / 2;
          if (!r.oneway || sgn === 1) {
            addPaint(L.paint, c.x + travel[0] * along + tl[0] * mid, c.z + travel[1] * along + tl[1] * mid, [tl[0], tl[1]], span[1] - span[0] - 0.3, 0.3, white);
          }
          // signal pole on the near-side pavement, facing oncoming traffic
          const px = c.x + travel[0] * -2.2 + tl[0] * poleLat, pz = c.z + travel[1] * -2.2 + tl[1] * poleLat;
          props.push({ kind: 'signal', x: px, z: pz, rot: Math.atan2(travel[0], travel[1]) });
        }
      }
    }
  }

  // Railway (rarely inside the area, but keep it tidy)
  for (const rail of features.rails) {
    addStrip(L.rail, rail.points, -2, 2);
    addDashedLine(L.paint, rail.points, 0.72, 1, 0, 0.08, new THREE.Color('#8a8f94'));
    addDashedLine(L.paint, rail.points, -0.72, 1, 0, 0.08, new THREE.Color('#8a8f94'));
  }

  // --- Materials (draw order low → high) ---
  // Surfaces that touch need orders at least 0.5 apart (2 polygon-offset units), or where they overlap
  // they flicker (z-fighting). Driveways (2.5) and garden paths (1.5) in estate.js fit round these.
  const M = {
    // estate footways here are grey tarmac, a shade lighter than the carriageway
    pavement: surfaceMaterial({ textures, tex: 'asphalt', color: '#f2efea', scale: 4, order: 1, edge: 'pavement' }),
    kerb: surfaceMaterial({ textures, tex: 'concrete', color: '#d4d1c9', scale: 2, order: 2, edge: 'kerb', normalScale: 0.6 }),
    // dirt paths, tracks and the railway bed run up to the kerb, which lies over them
    dirt: surfaceMaterial({ textures, tex: 'dirt', color: '#c9b79b', scale: 3, order: 1.5, edge: 'crumble' }),
    track: surfaceMaterial({ textures, tex: 'dirt', color: '#b8a88f', scale: 3, order: 1.5, edge: 'crumble' }),
    rail: surfaceMaterial({ textures, tex: 'dirt', color: '#8f8377', scale: 2, order: 1.5 }),
    // park paths: dark tarmac with precast concrete edging (Crow Wood Park Street View)
    path: surfaceMaterial({ textures, tex: 'asphalt', color: '#d9d6d1', scale: 4, order: 3, edge: 'parkpath' }),
    // a slabbed footway carries on across the end of a park path that meets it
    slabs: surfaceMaterial({ textures, tex: 'slabs', color: '#d8d4cc', scale: 2.4, order: 3.5, edge: 'pavement' }),
    service: surfaceMaterial({ textures, tex: 'asphalt', color: '#e4e1dc', scale: 5, order: 4, edge: 'carriageway' }),
    // pale concrete carriageway in bays with sealed joints (Barnes Road and its drives, Street View 2025).
    // Its own order, just under minor: Barnes Road's end discs and strip run onto the asphalt roads it
    // joins, and with the same order (same polygon offset, same renderOrder, so three sorts them by
    // distance) the two flickered in brown shards that came and went with the camera. Below minor,
    // the through road's asphalt runs across the junction mouth, as on the street.
    concrete: surfaceMaterial({ textures, tex: 'concrete', color: '#fbfaf6', scale: 3, order: 4.5, edge: 'carriageway', normalScale: 0.5, extra: CONCRETE_JOINTS }),
    minor: surfaceMaterial({ textures, tex: 'asphalt', color: '#d6d3ce', scale: 5, order: 5, edge: 'carriageway' }),
    major: surfaceMaterial({ textures, tex: 'asphalt', color: '#c8c5c0', scale: 5, order: 6, edge: 'carriageway' }),
    paint: surfaceMaterial({ textures: null, color: '#ffffff', order: 7, edge: 'paint', roughness: 0.65 }),
  };
  M.paint.vertexColors = true;
  const meshes = [];
  for (const [k, mb] of Object.entries(L)) {
    if (mb.empty) continue;
    const mesh = new THREE.Mesh(mb.build(), M[k]);
    mesh.receiveShadow = true;
    mesh.renderOrder = M[k].userData.order;
    mesh.name = `road-${k}`;
    mesh.matrixAutoUpdate = false;
    meshes.push(mesh);
  }

  if (!decks.empty) {
    const mesh = new THREE.Mesh(decks.build(), new THREE.MeshStandardMaterial({ color: '#a8a59e', roughness: 0.9 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'bridge-decks';
    mesh.matrixAutoUpdate = false;
    meshes.push(mesh);
  }

  // --- Street name plates ---
  if (atlas && plates.length) meshes.push(...buildPlates(plates, atlas));
  return { meshes, props };
}

/** Low-mounted UK name plates: white enamel plate on two black posts. */
function buildPlates(plates, atlas) {
  const face = new MeshBuilder(), posts = new MeshBuilder();
  const black = new THREE.Color('#1b1c1e');
  const H = 0.26;
  for (const p of plates) {
    const rect = atlas.streetPlate(p.name);
    if (!rect) continue;
    const W = rect.aspect * H;
    const [dx, dz] = p.dir; // plate plane runs along the named road
    const y0 = 0.62, y1 = y0 + H;
    const hw = W / 2;
    const a = [p.x - dx * hw, p.z - dz * hw], b = [p.x + dx * hw, p.z + dz * hw];
    const [nx, nz] = leftOf(p.dir);
    // two faces back-to-back, each reading left-to-right
    for (const s of [1, -1]) {
      const o = 0.012 * s;
      const L0 = s === 1 ? a : b, R0 = s === 1 ? b : a;
      face.quadToward([nx * s, 0, nz * s],
        [L0[0] + nx * o, y0, L0[1] + nz * o, rect.u1, rect.v0], [R0[0] + nx * o, y0, R0[1] + nz * o, rect.u0, rect.v0],
        [R0[0] + nx * o, y1, R0[1] + nz * o, rect.u0, rect.v1], [L0[0] + nx * o, y1, L0[1] + nz * o, rect.u1, rect.v1]);
    }
    for (const e of [a, b]) {
      const px = e[0], pz = e[1];
      const r = 0.035;
      const P = (ox, y, oz) => [px + ox, y, pz + oz];
      for (const [ox1, oz1, ox2, oz2, hx, hz] of [[-r, -r, r, -r, 0, -1], [r, -r, r, r, 1, 0], [r, r, -r, r, 0, 1], [-r, r, -r, -r, -1, 0]]) {
        posts.quadToward([hx, 0, hz], P(ox1, 0, oz1), P(ox2, 0, oz2), P(ox2, y1 + 0.03, oz2), P(ox1, y1 + 0.03, oz1), black);
      }
    }
  }
  const faceMesh = new THREE.Mesh(face.build(), atlas.useIn(new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.0 })));
  const postMesh = new THREE.Mesh(posts.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4 }));
  for (const m of [faceMesh, postMesh]) { m.castShadow = true; m.receiveShadow = true; m.name = 'street-name-plates'; }
  return [faceMesh, postMesh];
}
