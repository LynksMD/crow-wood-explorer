/**
 * What's underfoot and what you'd hear around a point, from the map data (no three.js, no Web
 * Audio, so it's unit-tested in surfaces.test.mjs).
 *
 *   surfaceAt(world, x, z, above)  'grass' | 'hard' | 'gravel' | 'wood' | 'soft' | 'water'
 *   zoneAt(world, x, z)            { woods, street, traffic, open } each 0..1
 *
 * `world` needs `features` ({ areas, trees }), `roadIndex` (nearest()) — the game's World.
 */
import { pointInPolygon } from '../world/osm.js';

const GRAVEL = new Set(['gravel', 'fine_gravel', 'compacted', 'unpaved', 'sand', 'pebblestone']);
const EARTH = new Set(['dirt', 'ground', 'earth', 'mud', 'grass', 'woodchips']);
const WOODEN = new Set(['wood', 'boardwalk']);
const AREA_SURFACE = {
  wood: 'soft', scrub: 'soft', sand: 'gravel', water: 'water',
  parking: 'hard', plaza: 'hard', commercial: 'hard', industrial: 'hard', construction: 'gravel',
  playground: 'hard', // rubber safety matting and paving: a dull tap
};
const VEHICULAR = new Set(['major', 'minor', 'service']);

/** The smallest mapped area containing (x, z), or null. */
export function areaAt(world, x, z, filter = null) {
  let best = null;
  for (const a of world.features.areas) {
    if (filter && !filter(a)) continue;
    if (best && a.area >= best.area) continue;
    if (pointInPolygon(x, z, a.rings)) best = a;
  }
  return best;
}

/**
 * The footstep surface at (x, z). `above` is how far the feet are above the ground there:
 * standing on something (a platform, a bench, the see-saw) sounds like wood.
 */
export function surfaceAt(world, x, z, above = 0) {
  if (above > 0.25) return 'wood';
  // cached per metre square: a step looks it up for every walker
  const c = cache(world), k = `${Math.round(x)},${Math.round(z)}`;
  let s = c.surfaces.get(k);
  if (!s) {
    if (c.surfaces.size > 20000) c.surfaces.clear();
    s = groundSurface(world, Math.round(x), Math.round(z));
    c.surfaces.set(k, s);
  }
  return s;
}

function groundSurface(world, x, z) {
  const near = world.roadIndex?.nearest(x, z, 3);
  if (near && near.distance <= 0.3) {
    const r = near.road, s = r.surface;
    if (s && WOODEN.has(s)) return 'wood';
    if (r.kind === 'dirt' || r.kind === 'track' || (s && (GRAVEL.has(s) || EARTH.has(s)))) {
      if (s && EARTH.has(s)) return inWild(world, x, z) ? 'soft' : 'gravel';
      return 'gravel';
    }
    return 'hard';
  }
  if (world.hardMask?.test(x, z)) return 'hard'; // paving the ground painter knows about (estate, plazas)
  const area = areaAt(world, x, z, (a) => a.kind !== 'park' && a.kind !== 'residential');
  return (area && AREA_SURFACE[area.kind]) || 'grass';
}

function inWild(world, x, z) {
  return !!areaAt(world, x, z, (a) => a.kind === 'wood' || a.kind === 'scrub');
}

/* ------------------------------------------------------------------ zones (ambience) */

const CELL = 12; // zone values are worked out per 12 m cell and cached
const zoneCache = new WeakMap(); // world → { trees: Map, cells: Map }

function cache(world) {
  let c = zoneCache.get(world);
  if (!c) {
    const trees = new Map(); // tree count per 10 m cell
    for (const t of world.features.trees || []) {
      const k = `${Math.floor(t.x / 10)},${Math.floor(t.z / 10)}`;
      trees.set(k, (trees.get(k) || 0) + 1);
    }
    c = { trees, cells: new Map(), surfaces: new Map() };
    zoneCache.set(world, c);
  }
  return c;
}

/** Trees within about `r` metres of (x, z). */
export function treesNear(world, x, z, r = 25) {
  const { trees } = cache(world);
  let n = 0;
  const cr = Math.ceil(r / 10), cx = Math.floor(x / 10), cz = Math.floor(z / 10);
  for (let i = -cr; i <= cr; i++) {
    for (let j = -cr; j <= cr; j++) {
      // whole cells within the radius (measured centre to centre)
      if ((i * i + j * j) * 100 > r * r + 100) continue;
      n += trees.get(`${cx + i},${cz + j}`) || 0;
    }
  }
  return n;
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * How much (x, z) is in the woods, by a street and near traffic, and how open it is:
 *   woods    in a mapped wood, or among a lot of trees
 *   traffic  how loud the roads would be (busy roads carry further than estate streets)
 *   street   on or right beside a road (the estate, the main road)
 *   open     neither: the open park, where you hear the wind
 */
export function zoneAt(world, x, z) {
  const { cells } = cache(world);
  const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  let v = cells.get(k);
  if (v) return v;
  const cx = (Math.floor(x / CELL) + 0.5) * CELL, cz = (Math.floor(z / CELL) + 0.5) * CELL;
  const wood = inWild(world, cx, cz) ? 1 : 0;
  const woods = Math.max(wood * 0.85, clamp01((treesNear(world, cx, cz, 25) - 6) / 30));
  const major = world.roadIndex?.nearest(cx, cz, 160, (r) => r.kind === 'major');
  const minor = world.roadIndex?.nearest(cx, cz, 60, (r) => VEHICULAR.has(r.kind) && r.kind !== 'major');
  const traffic = clamp01(Math.max(
    major ? 1 - major.distance / 160 : 0,
    minor ? 0.45 * (1 - minor.distance / 60) : 0,
  ));
  const street = clamp01(Math.max(
    major ? 1 - major.distance / 40 : 0,
    minor ? 1 - minor.distance / 25 : 0,
  ));
  const open = clamp01(1 - Math.max(woods, street));
  v = { woods, street, traffic, open };
  cells.set(k, v);
  return v;
}
