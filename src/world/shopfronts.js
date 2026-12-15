import * as THREE from 'three';
import { MeshBuilder, addBox, mulberry32 } from './geometryUtils.js';
import { lathe } from './props.js';

/**
 * Shops and pubs you can walk into (Phase 5a), seen from the street:
 *  - which mapped businesses have an inside (interiorKind) and where their door is (collectEntrances);
 *  - the close-up detail round those doors (buildShopfronts): door surrounds and leaves, steps,
 *    window sills and stall risers, A-boards, and for pubs a hanging sign, lanterns, hanging baskets
 *    and picnic benches out front.
 *
 * The wall shader (buildingShader.js) already paints the glazing, riser and door flat on the wall;
 * this adds the parts that stand proud of it, which is what makes a shopfront read up close.
 * Lettering only appears where it's in the map data or was legible in Street View.
 */

const PUB = new Set(['pub', 'bar', 'social_club']);
const TAKEAWAY = new Set(['fast_food', 'restaurant', 'cafe']);
const SHOP = new Set(['convenience', 'supermarket', 'alcohol', 'off_licence', 'newsagent', 'general', 'kiosk', 'variety_store', 'greengrocer', 'bakery', 'butcher', 'post_office']);
export const INTERIOR_KINDS = ['shop', 'takeaway', 'pub', 'house'];
export const GENERIC_NAME = { shop: 'the corner shop', takeaway: 'the chippy', pub: 'the pub', house: 'the house' };

/** The kind of inside a mapped business gets: 'pub' | 'takeaway' | 'shop' | null (stays shut). */
export function interiorKind(type) {
  if (PUB.has(type)) return 'pub';
  if (TAKEAWAY.has(type)) return 'takeaway';
  if (SHOP.has(type)) return 'shop';
  return null;
}

/**
 * Adds the doors of one building that lead somewhere. A shop parade lists its enterable units in
 * location.config.json ("units": [{ from, to, enter: "shop" | "takeaway" | "pub", name? }]); a
 * single building can be opened up with "enter" (and "name") on its override, e.g. a friend's
 * house ({ "enter": "house", "name": "A friend's house" }); any other building uses its mapped
 * business and the door the wall shader draws.
 */
export function collectEntrances(out, b, front, shops, ov, style) {
  const { ax, az, bx, bz, len, doors } = front;
  const dx = (bx - ax) / len, dz = (bz - az) / len;
  const nx = -dz, nz = dx;
  const base = { buildingId: b.id, style, ax, az, dx, dz, nx, nz, wallLen: len, H: b.H || 3, parade: !!ov.canopy };
  const at = (t) => ({ x: ax + dx * t, z: az + dz * t });
  if (ov.units) {
    ov.units.forEach((u, i) => {
      if (!u.enter && !u.shut) return;
      const t0 = Math.max(0, u.from), t1 = Math.min(len, u.to);
      if (t1 - t0 < 1.2) return;
      const t = u.door ?? (t0 + t1) / 2;
      const kind = INTERIOR_KINDS.includes(u.enter) ? u.enter : null;
      out.push({
        ...base, ...at(t), t, from: t0, to: t1, kind, shut: !!u.shut || !kind, shutter: !!u.shutter,
        id: kind ? `${kind}:${b.id}-${i}` : null, name: u.name || u.text || (kind ? GENERIC_NAME[kind] : 'this unit'), named: !!(u.name || u.text),
      });
    });
    return;
  }
  if (INTERIOR_KINDS.includes(ov.enter) && doors?.length) {
    // the front door nearest the middle (one house: its only door), or, when the override names
    // a "home" point, the door of the house it sits in (one half of a semi mapped as one outline)
    const h = b.homeAt;
    const key = h ? (d) => { const p = at(d); return Math.hypot(p.x - h.x, p.z - h.z); } : (d) => Math.abs(d - len / 2);
    let t = doors[0];
    for (const d of doors) if (key(d) < key(t)) t = d;
    const bayW = len / Math.max(1, front.bays);
    out.push({
      ...base, ...at(t), t, from: Math.max(0, t - bayW / 2), to: Math.min(len, t + bayW / 2),
      kind: ov.enter, shut: false, id: `${ov.enter}:${b.id}`, name: ov.name || GENERIC_NAME[ov.enter], named: !!ov.name, number: ov.number || null,
    });
    return;
  }
  const s = shops.find((x) => interiorKind(x.type));
  if (!s || !doors?.length) return;
  const kind = interiorKind(s.type);
  // the door nearest the middle of the front (a terrace pub has one per house in the shader)
  let t = doors[0];
  for (const d of doors) if (Math.abs(d - len / 2) < Math.abs(t - len / 2)) t = d;
  const bayW = len / Math.max(1, front.bays);
  out.push({
    ...base, ...at(t), t, from: style === 'shop' ? 0 : Math.max(0, t - bayW / 2), to: style === 'shop' ? len : Math.min(len, t + bayW / 2),
    kind, shut: false, id: `${kind}:${b.id}`, name: s.name, named: true, type: s.type,
  });
}

const C = (hex) => new THREE.Color(hex);

/**
 * Builds the close-up shopfront detail for every entrance.
 * @returns {{ meshes: THREE.Mesh[], colliders: {x,z,r,h}[] }}
 */
export function buildShopfronts(entrances, { atlas, collision, roadIndex }) {
  const mb = new MeshBuilder();
  const signs = new MeshBuilder();
  const colliders = [];
  const alu = C('#2a2d30'), aluLight = C('#9aa0a4'), glass = C('#1b2329'), stone = C('#a8a397'), sill = C('#c9c4b8');
  const brass = C('#b58d3e'), black = C('#16171a'), warm = C('#ffd28f');
  const free = (x, z, r) => !roadIndex.isNear(x, z, r + 0.6) && collision.isFree(x, z, r);

  for (const e of entrances) {
    const rnd = mulberry32(hash(e.id || `${e.buildingId}:${e.t}`));
    const rot = Math.atan2(-e.dz, e.dx);
    // a box centred on (t along the wall, `out` metres proud of it), bottom at y
    const box = (t, out, y, w, h, d, col) => addBox(mb, e.ax + e.dx * t + e.nx * out, y, e.az + e.dz * t + e.nz * out, w, h, d, rot, col);
    const pub = e.kind === 'pub';

    if (e.kind === 'house') {
      houseDoor(box, e, signs, atlas);
      continue;
    }

    // ---- door: surround, leaf, step ----
    const frame = pub ? C(['#1d3a2a', '#4a1820', '#1c2438', '#2a2420'][Math.floor(rnd() * 4)]) : alu;
    box(e.t - 0.62, 0.06, 0, 0.12, 2.32, 0.14, frame);
    box(e.t + 0.62, 0.06, 0, 0.12, 2.32, 0.14, frame);
    box(e.t, 0.06, 2.22, 1.36, 0.14, 0.14, frame);
    if (e.shut) {
      // a unit that's shut: its shutter down (when Street View showed one) or a plain dark door
      if (!e.shutter) box(e.t, 0.03, 0, 1.1, 2.2, 0.05, C('#3b3d40'));
    } else if (pub) {
      const wood = C(['#3f2414', '#2e1c12', '#55301a'][Math.floor(rnd() * 3)]);
      box(e.t, 0.03, 0, 1.12, 2.2, 0.05, wood);
      for (const y of [0.25, 1.25]) for (const s of [-0.26, 0.26]) box(e.t + s, 0.055, y, 0.36, 0.78, 0.02, wood.clone().multiplyScalar(0.8)); // raised panels
      box(e.t - 0.42, 0.07, 1.0, 0.05, 0.16, 0.05, brass); // handle
      box(e.t, 0.06, 1.95, 1.0, 0.18, 0.02, warm.clone().multiplyScalar(0.6)); // fanlight
    } else {
      box(e.t, 0.03, 0, 1.12, 2.2, 0.04, alu);
      box(e.t, 0.05, 0.12, 0.96, 1.96, 0.02, glass); // glazed leaf
      box(e.t, 0.08, 1.0, 0.7, 0.04, 0.05, aluLight); // push bar
      box(e.t - 0.48, 0.065, 0.02, 0.06, 2.16, 0.05, alu);
      box(e.t + 0.48, 0.065, 0.02, 0.06, 2.16, 0.05, alu);
    }
    box(e.t, 0.24, 0, 1.5, 0.06, 0.46, stone); // door step

    // ---- shopfront either side of the door: sill over the stall riser, slim mullions, a transom ----
    if (!pub && !e.shut) {
      const riser = e.parade ? C(['#2b2d30', '#4a4f55', '#5b4248'][Math.floor(rnd() * 3)]) : black;
      for (const [a, b] of [[e.from + 0.15, e.t - 0.72], [e.t + 0.72, e.to - 0.15]]) {
        const w = b - a;
        if (w < 0.4) continue;
        const m = (a + b) / 2;
        box(m, 0.05, 0, w, 0.46, 0.1, riser);
        box(m, 0.1, 0.46, w + 0.04, 0.05, 0.16, sill);
        box(m, 0.06, 2.3, w, 0.08, 0.08, alu);
        box(a + 0.04, 0.06, 0.46, 0.07, 2.2, 0.08, alu);
        box(b - 0.04, 0.06, 0.46, 0.07, 2.2, 0.08, alu);
        const panes = Math.max(1, Math.round(w / 1.6));
        for (let k = 1; k < panes; k++) box(a + (w * k) / panes, 0.06, 0.5, 0.05, 1.8, 0.06, alu);
      }
      // an A-board on the pavement, if there's room
      const t = e.t + (rnd() < 0.5 ? -1.4 : 1.4), out = e.parade ? 1.2 : 1.1;
      const px = e.ax + e.dx * t + e.nx * out, pz = e.az + e.dz * t + e.nz * out;
      if (t > 0.4 && t < e.wallLen - 0.4 && free(px, pz, 0.35)) {
        aBoard(mb, px, pz, rot, e.kind === 'takeaway' ? C('#b3261e') : C('#20262b'));
        colliders.push({ x: px, z: pz, r: 0.33, h: 0.9 });
      }
      if (e.kind === 'takeaway') box(e.t + (e.t + 1.6 < e.to ? 1.2 : -1.2), 0.07, 1.65, 0.55, 0.2, 0.03, C('#ff3b30')); // "open" light in the window
    }

    // ---- pubs: hanging sign, lanterns, hanging baskets, picnic benches ----
    if (pub) {
      const top = Math.max(2.9, Math.min(e.H - 0.5, 3.4));
      const side = e.t + 1.6 < e.wallLen - 0.3 ? 1.6 : -1.6;
      const st = e.t + side;
      // bracket: a wall plate and an arm with a scroll
      box(st, 0.03, top - 0.35, 0.12, 0.5, 0.06, black);
      box(st, 0.5, top, 0.05, 0.05, 1.0, black);
      box(st, 0.62, top - 0.18, 0.04, 0.32, 0.04, black);
      const bw = 0.85, bh = 0.62, cx = e.ax + e.dx * st + e.nx * 0.62, cz = e.az + e.dz * st + e.nz * 0.62;
      const y0 = top - 0.12 - bh;
      addBox(mb, cx, y0 - 0.04, cz, 0.06, bh + 0.08, bw + 0.08, rot, black); // board frame (thin along the wall)
      for (const s of [-0.2, 0.2]) addBox(mb, cx + e.nx * s, y0 + bh, cz + e.nz * s, 0.02, 0.12, 0.02, rot, black); // chains
      const rect = e.named && atlas ? atlas.fascia(e.name, pubColour(e.name), '#ead7a0') : null;
      if (rect) {
        // both faces, each facing along the street
        for (const s of [1, -1]) {
          const fx = cx + e.dx * s * 0.035, fz = cz + e.dz * s * 0.035;
          let w = bw, h = w / rect.aspect;
          if (h > bh) { h = bh; w = h * rect.aspect; }
          const yc = y0 + bh / 2, hw = w / 2;
          // the sign reads left-to-right from either side
          const ox = e.nx * hw * s, oz = e.nz * hw * s;
          signs.quadToward([e.dx * s, 0, e.dz * s],
            [fx - ox, yc - h / 2, fz - oz, rect.u0, rect.v0], [fx + ox, yc - h / 2, fz + oz, rect.u1, rect.v0],
            [fx + ox, yc + h / 2, fz + oz, rect.u1, rect.v1], [fx - ox, yc + h / 2, fz - oz, rect.u0, rect.v1]);
        }
      }
      // carriage lanterns either side of the door
      for (const s of [-0.95, 0.95]) {
        box(e.t + s, 0.1, 2.18, 0.05, 0.22, 0.14, black);
        box(e.t + s, 0.2, 2.25, 0.18, 0.28, 0.18, warm);
        box(e.t + s, 0.2, 2.52, 0.22, 0.05, 0.22, black);
      }
      // hanging baskets
      for (const s of [-2.3, 2.3]) {
        const t = e.t + s;
        if (t < 0.5 || t > e.wallLen - 0.5) continue;
        const px = e.ax + e.dx * t + e.nx * 0.45, pz = e.az + e.dz * t + e.nz * 0.45;
        box(t, 0.25, 2.75, 0.04, 0.04, 0.5, black);
        lathe(mb, [[0.02, 2.1], [0.2, 2.18], [0.27, 2.32], [0.26, 2.46], [0.12, 2.56], [0.0, 2.58]], C('#3d6b2c'), { x: px, z: pz, seg: 10 });
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2, r = 0.22 + rnd() * 0.06, y = 2.22 + rnd() * 0.3;
          addBox(mb, px + Math.cos(a) * r, y, pz + Math.sin(a) * r, 0.07, 0.07, 0.07, a, C(['#d8334a', '#f2f2f2', '#9b4dca', '#f6b73c'][k % 4]));
        }
      }
      // picnic benches on the forecourt
      for (const s of [-2.6, 2.6]) {
        const t = e.t + s, out = 2.6;
        const px = e.ax + e.dx * t + e.nx * out, pz = e.az + e.dz * t + e.nz * out;
        const a1x = px + e.dx * 0.55, a1z = pz + e.dz * 0.55, a2x = px - e.dx * 0.55, a2z = pz - e.dz * 0.55;
        if (!free(a1x, a1z, 0.75) || !free(a2x, a2z, 0.75)) continue;
        picnicBench(mb, px, pz, rot);
        colliders.push({ x: a1x, z: a1z, r: 0.62, h: 0.8 }, { x: a2x, z: a2z, r: 0.62, h: 0.8 });
      }
    }
  }

  const meshes = [];
  if (!mb.empty) meshes.push(Object.assign(new THREE.Mesh(mb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 })), { name: 'shopfronts' }));
  if (!signs.empty && atlas) meshes.push(Object.assign(new THREE.Mesh(signs.build(), atlas.useIn(new THREE.MeshStandardMaterial({ roughness: 0.45 }))), { name: 'shopfront-signs' }));
  for (const m of meshes) {
    m.castShadow = m.name === 'shopfronts';
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
  }
  return { meshes, colliders };
}

/**
 * A house front door you can go in by: a white uPVC frame, a composite door with a glazed top
 * panel and brass furniture, the house number on a plaque beside it, a step and a doormat.
 * `box(t, out, y, w, h, d, col)` places a box along the wall (see buildShopfronts).
 */
function houseDoor(box, e, signs, atlas) {
  const upvc = C('#eceae4'), leaf = C('#27384a'), glass = C('#cfdbe2'), brass = C('#c9a24e'), stone = C('#a8a397');
  box(e.t - 0.55, 0.05, 0, 0.1, 2.15, 0.12, upvc);
  box(e.t + 0.55, 0.05, 0, 0.1, 2.15, 0.12, upvc);
  box(e.t, 0.05, 2.08, 1.2, 0.1, 0.12, upvc);
  box(e.t, 0.03, 0, 1.0, 2.08, 0.05, leaf);
  box(e.t, 0.06, 1.45, 0.5, 0.45, 0.02, glass); // glazed top panel
  for (const y of [0.25, 0.8]) box(e.t, 0.057, y, 0.62, 0.4, 0.015, leaf.clone().multiplyScalar(0.8)); // panels
  box(e.t - 0.38, 0.08, 1.0, 0.04, 0.22, 0.05, brass); // handle
  box(e.t, 0.065, 1.02, 0.3, 0.06, 0.02, brass); // letterbox
  box(e.t, 0.065, 1.78, 0.08, 0.1, 0.03, brass); // knocker
  box(e.t, 0.22, 0, 1.3, 0.08, 0.42, stone); // step
  box(e.t, 0.52, 0.08, 0.8, 0.012, 0.42, C('#3d3328')); // doormat
  const num = e.number ? String(e.number) : null;
  if (num) {
    const t = e.t + 0.82, w = 0.24, h = 0.16;
    box(t, 0.03, 1.55, w + 0.02, h + 0.02, 0.025, C('#1c1d20'));
    const rect = atlas?.fascia(num, '#1c1d20', '#e8d7a2');
    if (rect) {
      const ox = e.ax + e.dx * t + e.nx * 0.047, oz = e.az + e.dz * t + e.nz * 0.047;
      let ww = w, hh = ww / rect.aspect;
      if (hh > h) { hh = h; ww = hh * rect.aspect; }
      const y = 1.56 + (h - hh) / 2, hw = ww / 2;
      signs.quadToward([e.nx, 0, e.nz],
        [ox - e.dx * hw, y, oz - e.dz * hw, rect.u0, rect.v0], [ox + e.dx * hw, y, oz + e.dz * hw, rect.u1, rect.v0],
        [ox + e.dx * hw, y + hh, oz + e.dz * hw, rect.u1, rect.v1], [ox - e.dx * hw, y + hh, oz - e.dz * hw, rect.u0, rect.v1]);
    }
  }
}

function aBoard(mb, x, z, rot, face) {
  const c = Math.cos(rot), s = Math.sin(rot);
  const frame = C('#e9e4d8');
  // two leaning boards meeting at the top: local z is out from the wall (they face along it)
  for (const k of [-1, 1]) {
    const P = (lx, ly, lz) => [x + lx * c + lz * s, ly, z - lx * s + lz * c];
    const a = P(-0.3, 0, k * 0.24), b = P(0.3, 0, k * 0.24), cc = P(0.3, 0.92, k * 0.02), d = P(-0.3, 0.92, k * 0.02);
    const hint = [k * s, 0.25, k * c];
    mb.quadToward(hint, a, b, cc, d, frame);
    const inset = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t);
    const fa = inset(inset(a, b, 0.08), d, 0.08), fb = inset(inset(b, a, 0.08), cc, 0.08), fc = inset(inset(cc, d, 0.08), b, 0.08), fd = inset(inset(d, cc, 0.08), a, 0.08);
    const off = (p) => [p[0] + k * s * 0.01, p[1] + 0.003, p[2] + k * c * 0.01];
    mb.quadToward(hint, off(fa), off(fb), off(fc), off(fd), face);
  }
}

function picnicBench(mb, x, z, rot) {
  const wood = C('#8a6a48'), dark = C('#6b5036');
  const c = Math.cos(rot), s = Math.sin(rot);
  const at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  const B = (lx, y, lz, w, h, d, col) => { const [px, pz] = at(lx, lz); addBox(mb, px, y, pz, w, h, d, rot, col); };
  B(0, 0.7, 0, 1.8, 0.05, 0.72, wood); // table top
  for (const k of [-1, 1]) B(0, 0.42, k * 0.62, 1.8, 0.045, 0.28, wood); // seats
  for (const lx of [-0.7, 0.7]) {
    for (const k of [-1, 1]) B(lx, 0, k * 0.42, 0.07, 0.7, 0.07, dark); // legs
    B(lx, 0.36, 0, 0.06, 0.06, 1.5, dark); // seat rail
  }
}

function pubColour(name) {
  const cols = ['#1f3b2c', '#4a1820', '#1c2438'];
  return cols[hash(name) % cols.length];
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
