/**
 * Botanical tree structure and its detail tiers (env-vegetation → plant-structure.md and
 * vegetation-lod.md; growth method ported from threejs-procedural-vegetation's structured ash).
 *
 * growTree(): trunk → limbs → branches → twigs, grown from a queue. Each branch is a polyline
 * of sections that wanders by a seeded gnarliness (stronger on thin wood), bends towards the
 * light and droops under its own weight. Children start at stratified slots along the parent
 * with shuffled azimuth slots, sunk inside the parent so the wood is continuous, with radius
 * from the parent's radius at that point (roughly a pipe model). Non-final branches can also
 * continue from their tip (the ash method's terminal continuation). Leaf cards are sprigs
 * attached at the outer part of every final-level branch, the last one at its tip.
 *
 * buildTier(): one detail tier of that same tree, as a vertex pool plus corner lists for the
 * wood and the leaves. Farther tiers drop the finest branch level, use fewer ring sides and
 * sections, and keep a deterministic subset of the leaf cards, enlarged about their centres so
 * total leaf area and the crown envelope hold (no proxy, no ball).
 *
 * Every vertex carries what the wind shader needs (trees/render.js):
 *   limbW   0 at the trunk, rising to 1 along each limb; carried rigidly by its sub-branches
 *   branchW 0 on trunk and limbs, rising along branches (0.7) and twigs (+0.3)
 *   leafW   0 at a card's attachment, 1 at its tip
 *   pack    limb number + a per-branch / per-card random in [0, 1) (phases and LOD dithering)
 */
import { SPECIES } from './species.js';

export function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const perp = (d) => norm(Math.abs(d[1]) < 0.9 ? cross(d, [0, 1, 0]) : cross(d, [1, 0, 0]));
/** v rotated about unit axis k by angle a (Rodrigues). */
const rot = (v, k, a) => {
  const c = Math.cos(a), s = Math.sin(a), kv = dot(k, v);
  const kxv = cross(k, v);
  return [v[0] * c + kxv[0] * s + k[0] * kv * (1 - c), v[1] * c + kxv[1] * s + k[1] * kv * (1 - c), v[2] * c + kxv[2] * s + k[2] * kv * (1 - c)];
};
const DEG = Math.PI / 180;

function shuffled(n, R) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Point, radius, direction and frame at a fraction `t` along a branch. */
function sample(b, t) {
  const f = Math.min(Math.max(t, 0), 1) * (b.pts.length - 1);
  const i = Math.min(Math.floor(f), b.pts.length - 2), u = f - i;
  return {
    p: lerp(b.pts[i], b.pts[i + 1], u),
    r: b.radii[i] + (b.radii[i + 1] - b.radii[i]) * u,
    d: b.dirs[i],
    n: b.frames[i],
    limbW: b.wL[0] + (b.wL[1] - b.wL[0]) * t,
    branchW: b.wB[0] + (b.wB[1] - b.wB[0]) * t,
  };
}

/** Grows one individual of a species. `seed` makes it deterministic. */
export function growTree(sp, seed = 1) {
  if (typeof sp === 'string') sp = SPECIES[sp];
  const R = rng(seed * 7919 + 13);
  const L = sp.levels;
  const vary = 0.9 + 0.2 * R(); // this individual's vigour
  const branches = [];
  let limbs = 0;
  const lean = norm([(R() - 0.5) * 0.09, 1, (R() - 0.5) * 0.09]);
  const queue = [{
    level: 0, start: [0, -0.35, 0], dir: lean, length: (sp.trunk.length + 0.35) * (0.94 + 0.12 * R()), radius: sp.trunk.radius * (0.9 + 0.2 * R()),
    parent: null, along: 0, cont: false, limb: 0, wL: [0, 0], wB: [0, 0], frame: perp(lean),
  }];

  while (queue.length) {
    const job = queue.shift();
    const lvl = job.level;
    const N = Math.max(1, sp.sections[lvl]);
    const final = lvl === L;
    const taper = lvl === 0 ? sp.trunk.taper ?? 0.7 : final ? 0.88 : 0.7;
    const pts = [job.start], radii = [], dirs = [], frames = [];
    let d = job.dir, n = norm(sub(job.frame, mul(d, dot(job.frame, d))));
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      radii.push(Math.max(0.004, job.radius * (1 - taper * t)));
      if (i === N) { dirs.push(d); frames.push(n); break; }
      dirs.push(d); frames.push(n);
      pts.push(add(pts[i], mul(d, job.length / N)));
      // wander: stronger on thin wood (ash method: gnarliness × max(1, 1/√r))
      const g = sp.gnarl[lvl] * Math.min(2.5, Math.max(1, Math.sqrt(0.08 / Math.max(radii[i], 0.005))));
      const ax = rot(perp(d), d, R() * Math.PI * 2);
      d = rot(d, ax, (R() - 0.5) * 2 * g);
      // phototropism up, droop under weight (more towards the tip)
      d = norm(add(d, [0, sp.up[lvl] - sp.droop[lvl] * (t + 1 / N), 0]));
      if (lvl === 0) d = norm(add(d, [0, 0.04, 0])); // trunks stay near upright
      n = norm(sub(n, mul(d, dot(n, d)))); // parallel transport
    }
    const b = { id: branches.length, level: lvl, pts, radii, dirs, frames, parent: job.parent, along: job.along, cont: job.cont, limb: job.limb, wL: job.wL, wB: job.wB, rnd: R(), length: job.length };
    branches.push(b);
    if (final) continue;

    const cl = lvl + 1;
    const weights = (s0, along) => {
      // wind weights of a child: limbs rise 0→1, sub-branches carry their limb's weight rigidly
      const at = sample(b, along);
      if (cl === 1) return { wL: [0, 1], wB: [0, 0] };
      if (cl === 2) return { wL: [at.limbW, at.limbW], wB: [0, 0.7] };
      return { wL: [at.limbW, at.limbW], wB: [at.branchW, at.branchW + 0.3] };
    };
    const count = Math.max(1, Math.round(sp.children[lvl] * (0.85 + 0.3 * R())));
    const st = sp.start[cl];
    const offset = R(), slots = shuffled(count, R);
    for (let k = 0; k < count; k++) {
      const along = Math.min(0.98, st + (k + R()) * ((1 - st) / count));
      const at = sample(b, along);
      const az = Math.PI * 2 * (offset + (slots[k] + (R() - 0.5) * 0.8) / count);
      const axis = rot(at.n, at.d, az);
      const ang = sp.angle[cl] * DEG * (0.8 + 0.4 * R()) * (1 - 0.25 * along);
      const cdir = norm(rot(at.d, axis, ang));
      const u = (along - st) / Math.max(1e-3, 1 - st);
      const shape = lvl === 0 ? sp.shape : sp.shape * 0.5;
      const lenF = sp.bulge && lvl === 0 ? 1 - shape * Math.abs(2 * u - 1) ** 1.5 : 1 - shape * u;
      const clen = sp.length[cl] * vary * Math.max(0.12, lenF) * (0.8 + 0.4 * R());
      const cr = Math.min(at.r * 0.85, Math.max(0.005, sp.radius[cl] * at.r * (0.9 + 0.2 * R())));
      const w = weights(0, along);
      queue.push({
        level: cl, start: sub(at.p, mul(cdir, at.r * 0.6)), dir: cdir, length: clen, radius: cr, parent: b, along, cont: false,
        limb: cl === 1 ? ++limbs : b.limb, wL: w.wL, wB: w.wB, frame: perp(cdir),
      });
    }
    if (sp.cont[lvl]) {
      // terminal continuation: the branch carries on from its tip as the next level
      const w = weights(0, 1);
      const tip = b.pts[b.pts.length - 1], td = b.dirs[b.dirs.length - 1];
      queue.push({
        level: cl, start: sub(tip, mul(td, 0.02)), dir: td, length: sp.length[cl] * vary * (0.85 + 0.3 * R()) * (lvl === 0 ? 1 : 1 - sp.shape * 0.5),
        radius: b.radii[b.radii.length - 1], parent: b, along: 1, cont: true, limb: cl === 1 ? ++limbs : b.limb, wL: w.wL, wB: w.wB, frame: b.frames[b.frames.length - 1],
      });
    }
  }

  // surface roots: start inside the flare, run outward and dive into the ground
  const roots = [];
  const tr = branches[0].radii[0];
  for (let k = 0; k < (sp.trunk.roots || 0); k++) {
    const a = (k / sp.trunk.roots) * Math.PI * 2 + R() * 0.6, c = Math.cos(a), s = Math.sin(a);
    const reach = tr * (3.5 + 2 * R());
    const pts = [], radii = [], dirs = [], frames = [];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      pts.push([c * (tr * 0.2 + t * reach), 0.12 - t * 0.32 - t * t * 0.2, s * (tr * 0.2 + t * reach)]);
      radii.push(tr * 0.42 * (1 - t * 0.75));
    }
    for (let i = 0; i <= 4; i++) { const dd = norm(sub(pts[Math.min(4, i + 1)], pts[Math.max(0, i - 1)])); dirs.push(dd); frames.push(perp(dd)); }
    roots.push({ id: -1, level: 0, root: true, pts, radii, dirs, frames, limb: 0, wL: [0, 0], wB: [0, 0], rnd: R() });
  }

  // leaf cards (sprigs) on the outer part of each final-level branch, the last at the tip
  const cards = [];
  const leaf = sp.leaf;
  for (const b of branches) {
    if (b.level !== L) continue;
    const n = leaf.perTwig;
    for (let k = 0; k < n; k++) {
      const along = n === 1 ? 1 : 0.4 + 0.6 * ((k + 1) / n);
      const at = sample(b, along);
      const out = norm(rot(at.n, at.d, k * 2.39996 + R() * 0.7)); // phyllotaxis around the twig
      let dir = leaf.flat ? norm(add(mul(at.d, 0.9), mul(out, 0.35))) : norm(add(add(mul(at.d, 0.55), mul(out, 0.75)), [0, leaf.up, 0]));
      let side = cross(dir, [0, 1, 0]);
      side = Math.hypot(...side) < 0.2 ? norm(cross(dir, [1, 0, 0])) : norm(side);
      side = rot(side, dir, (R() - 0.5) * (leaf.flat ? 0.4 : 1.0));
      let nrm = norm(cross(side, dir));
      if (nrm[1] < 0) { side = mul(side, -1); nrm = mul(nrm, -1); }
      const size = 0.85 + 0.3 * R();
      cards.push({ base: add(at.p, mul(out, at.r * 0.8)), dir, side, normal: nrm, len: leaf.len * size, wid: leaf.wid * size, rnd: R(), limb: b.limb, limbW: at.limbW, branchW: at.branchW, twig: b.id, along });
    }
  }
  // crown ellipsoid (for the leaves' soft volumetric normals)
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const c of cards) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], c.base[i]); hi[i] = Math.max(hi[i], c.base[i]); }
  const crown = { c: mul(add(lo, hi), 0.5), r: [0, 1, 2].map((i) => Math.max(0.4, (hi[i] - lo[i]) / 2)) };
  return { sp, branches, roots, cards, crown, limbs };
}

/**
 * A deterministic subset of `want` cards that holds the crown envelope: the outermost card in
 * each of 14 directions first (so the silhouette's extremes stay), then the rest favouring the
 * outer shell (interior cards are hidden at a distance anyway).
 */
function keepCards(tree, want) {
  const { c, r } = tree.crown;
  const scored = tree.cards.map((cd) => {
    const e = [(cd.base[0] - c[0]) / r[0], (cd.base[1] - c[1]) / r[1], (cd.base[2] - c[2]) / r[2]];
    return { cd, e, pri: cd.rnd - 0.45 * Math.min(1, Math.hypot(...e)) };
  });
  const picked = new Set();
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [-0.6, 0.6]) dirs.push(norm([x, y, z]));
  const pickMax = (f) => {
    let best = null, bv = -Infinity;
    for (const s of scored) { const v = f(s); if (v > bv) { bv = v; best = s; } }
    if (best && picked.size < want) picked.add(best);
  };
  // the cards that set the silhouette's lowest point, top and widest reach, then 14 directions
  const tipY = (cd) => cd.base[1] + cd.dir[1] * cd.len;
  pickMax((s) => -Math.min(s.cd.base[1], tipY(s.cd)));
  pickMax((s) => Math.max(s.cd.base[1], tipY(s.cd)));
  pickMax((s) => Math.hypot(s.cd.base[0] + s.cd.dir[0] * s.cd.len, s.cd.base[2] + s.cd.dir[2] * s.cd.len));
  for (const d of dirs) pickMax((s) => dot(s.e, d));
  for (const s of [...scored].sort((a, b) => a.pri - b.pri)) { if (picked.size >= want) break; picked.add(s); }
  return [...picked].map((s) => s.cd);
}

/**
 * Detail tiers: near (full), mid (trunk, thickest limbs and branches, a fifth of the cards),
 * far (trunk and two limbs, 8–16 big cards). Kept lean: every corner is a vertex-shader run.
 */
export const TIERS = [
  { name: 'near', drop: 0, step: 1, single: 3, keep: 1, hex: true, roots: true },
  { name: 'mid', maxLevel: 1, maxLimbs: 6, step: 2, single: 1, keep: 0.16, hex: false, roots: false },
  { name: 'far', maxLevel: 0, step: 1, single: 0, keep: 0.1, minCards: 6, maxCards: 10, hex: false, roots: false },
];
const HEX = [[-0.12, 0], [0.12, 0], [0.5, 0.28], [0.5, 1], [-0.5, 1], [-0.5, 0.28]];
const HEX_TRIS = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5];
const QUAD = [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]];
const QUAD_TRIS = [0, 1, 2, 0, 2, 3];
export const FLOATS = 12; // per vertex: pos.xyz u | normal.xyz v | limbW branchW leafW pack

/**
 * One tier of a grown tree. `cellUV(cell, u, v)` maps card-local (u, v) into the leaf atlas.
 * Returns { verts: Float32Array, wood: number[], leaves: number[], centreY, radius, height }.
 */
export function buildTier(tree, tierIndex, cellUV) {
  const sp = tree.sp, T = TIERS[tierIndex];
  const maxLevel = T.maxLevel ?? Math.max(1, sp.levels - T.drop);
  const verts = [], wood = [], leaves = [];
  let nv = 0;
  const vert = (p, nrm, u, v, limbW, branchW, leafW, pack) => {
    verts.push(p[0], p[1], p[2], u, nrm[0], nrm[1], nrm[2], v, limbW, branchW, leafW, pack);
    return nv++;
  };

  const sidesFor = (lvl) => {
    const s = sp.segments[lvl];
    if (tierIndex === 0) return lvl >= 2 ? Math.min(s, 3) : s;
    if (tierIndex === 1) return lvl === 0 ? 5 : 3;
    return lvl === 0 ? 4 : 3;
  };
  const tube = (b) => {
    const N = b.pts.length - 1;
    const idx = [];
    const step = b.level >= T.single ? N : T.step; // the finest levels kept go in as single straight segments
    for (let i = 0; i <= N; i += step) idx.push(i);
    if (idx[idx.length - 1] !== N) idx.push(N);
    const seg = sidesFor(b.level);
    const r0 = b.radii[0];
    const wraps = Math.max(1, Math.round((2 * Math.PI * r0) / 0.55));
    const vScale = wraps / (2 * Math.PI * Math.max(r0, 0.01)); // square bark texels on every branch
    const trunk = b.level === 0 && !b.root;
    let sAcc = 0;
    const rings = [];
    idx.forEach((i, j) => {
      if (j > 0) for (let q = idx[j - 1]; q < i; q++) sAcc += Math.hypot(...sub(b.pts[q + 1], b.pts[q]));
      const c = b.pts[i], d = b.dirs[i], n = b.frames[i], bn = cross(d, n);
      let r = b.radii[i];
      if (trunk) r *= 1 + sp.trunk.flare * Math.exp(-(c[1] + 0.35) * 2.6); // root flare
      const t = i / N;
      const wl = b.wL[0] + (b.wL[1] - b.wL[0]) * t, wb = b.wB[0] + (b.wB[1] - b.wB[0]) * t;
      const ring = [];
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        const radial = add(mul(n, Math.cos(a)), mul(bn, Math.sin(a)));
        ring.push(vert(add(c, mul(radial, r)), radial, (k / seg) * wraps, sAcc * vScale, wl, wb, 0, b.limb + b.rnd * 0.999));
      }
      rings.push(ring);
    });
    for (let j = 0; j + 1 < rings.length; j++) {
      for (let k = 0; k < seg; k++) {
        const a = rings[j][k], bq = rings[j][k + 1], c = rings[j + 1][k], dq = rings[j + 1][k + 1];
        wood.push(a, bq, c, bq, dq, c);
      }
    }
  };
  // lower tiers keep only the thickest limbs / branches (the rest are a pixel wide at that range
  // and hide in the crown)
  const skip = new Set();
  for (const [lvl, max] of [[1, T.maxLimbs], [2, T.maxBranches]]) {
    if (!max) continue;
    const list = tree.branches.filter((b) => b.level === lvl).sort((a, b) => b.radii[0] - a.radii[0]);
    for (const b of list.slice(max)) skip.add(b);
  }
  for (const b of tree.branches) if (b.level <= maxLevel && !skip.has(b)) tube(b);
  if (T.roots) for (const r of tree.roots) tube(r);

  // leaf cards: a deterministic subset, enlarged about their centres so leaf area is conserved
  const all = tree.cards;
  let kept = all;
  if (T.keep < 1) {
    let want = Math.min(T.maxCards || Infinity, Math.max(T.minCards || 1, Math.ceil(all.length * T.keep)));
    // small or narrow crowns need more, smaller cards to keep their area inside their reach
    let reach = 0, size = 0;
    for (const cd of all) { reach = Math.max(reach, Math.hypot(cd.base[0], cd.base[2])); size = Math.max(size, cd.len, cd.wid); }
    const sMax = Math.max(1, (1.4 * reach) / size);
    want = Math.max(want, Math.min(Math.round((T.maxCards || want) * 1.6), Math.ceil(all.length / (sMax * sMax))));
    kept = keepCards(tree, Math.min(all.length, want));
  }
  const scale = Math.sqrt(all.length / Math.max(1, kept.length));
  const shape = T.hex ? HEX : QUAD, tris = T.hex ? HEX_TRIS : QUAD_TRIS;
  const { c: cc, r: cr } = tree.crown;
  let crownLow = Infinity;
  let crownReach = 0;
  for (const cd of all) {
    crownLow = Math.min(crownLow, cd.base[1], cd.base[1] + cd.dir[1] * cd.len);
    const tip = add(cd.base, mul(cd.dir, cd.len));
    crownReach = Math.max(crownReach, Math.hypot(cd.base[0], cd.base[2]), Math.hypot(tip[0], tip[2]));
  }
  const cell = sp.leaf.cell;
  for (const cd of kept) {
    const L = cd.len * scale, W = cd.wid * scale;
    let origin = cd.base;
    if (scale !== 1) {
      // enlarge about the card's centre, pulled in towards the crown centre by half the growth so
      // its outer edge stays on the crown envelope instead of growing past it
      let centre = add(cd.base, mul(cd.dir, cd.len * 0.5));
      // inward along the crown ellipsoid's normal (not just towards its centre), so tall narrow
      // crowns such as the poplar's are pulled in sideways rather than downwards
      const o = sub(centre, cc), inward = norm([o[0] / (cr[0] * cr[0]), o[1] / (cr[1] * cr[1]), o[2] / (cr[2] * cr[2])]);
      centre = sub(centre, mul(inward, (L - cd.len) * 0.5));
      origin = sub(centre, mul(cd.dir, L * 0.5));
      // and never below the lowest leaf of the full crown (the crown's skirt stays where it was)
      const low = Math.min(origin[1], origin[1] + cd.dir[1] * L) - Math.abs(cd.side[1]) * W * 0.5;
      if (low < crownLow) origin = [origin[0], origin[1] + crownLow - low, origin[2]];
      // nor wider than the full crown's reach: slide it in towards the trunk by any overshoot
      let reach = 0;
      for (const [x, y] of QUAD) { const q = add(add(origin, mul(cd.side, x * W)), mul(cd.dir, y * L)); reach = Math.max(reach, Math.hypot(q[0], q[2])); }
      if (reach > crownReach) {
        const c = add(origin, mul(cd.dir, L * 0.5)), h = Math.hypot(c[0], c[2]) || 1, k = (reach - crownReach) / h;
        origin = [origin[0] - c[0] * k, origin[1], origin[2] - c[2] * k];
      }
    }
    const ids = shape.map(([x, y]) => {
      const p = add(add(origin, mul(cd.side, x * W)), mul(cd.dir, y * L));
      // soft volumetric normal: card orientation blended with the crown ellipsoid's outward direction
      const e = norm([(p[0] - cc[0]) / cr[0], (p[1] - cc[1]) / cr[1], (p[2] - cc[2]) / cr[2]]);
      const nn = norm(add(add(mul(cd.normal, 0.4), mul(e, 0.75)), [0, 0.2, 0]));
      const [u, v] = cellUV(cell, x + 0.5, y);
      return vert(p, nn, u, v, cd.limbW, cd.branchW, y, cd.limb + cd.rnd * 0.999);
    });
    for (const t of tris) leaves.push(ids[t]);
  }

  // bounds about the trunk axis (for the GPU per-instance culling)
  let maxY = 0, minY = 0;
  for (let i = 1; i < verts.length; i += FLOATS) { maxY = Math.max(maxY, verts[i]); minY = Math.min(minY, verts[i]); }
  const centreY = (maxY + minY) / 2;
  let radius = 0;
  for (let i = 0; i < verts.length; i += FLOATS) radius = Math.max(radius, Math.hypot(verts[i], verts[i + 1] - centreY, verts[i + 2]));
  return { verts: new Float32Array(verts), wood, leaves, centreY, radius, height: maxY, cards: kept.length, cardScale: scale };
}
