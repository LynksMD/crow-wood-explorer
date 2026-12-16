import { SPECIES } from './trees/species.js';

/**
 * Real heights from the Environment Agency's open LiDAR (public/data/lidar.json, made by
 * tools/lidar/extract.py; see docs/lidar.md):
 *  - buildings: the measured roof height of each OSM building, so bungalows, two-storey semis,
 *    three-storey flats and flat-roofed garages come out as they really are instead of guessed
 *    from the footprint;
 *  - trees: every tree crown the survey found, so the trees in gardens, verges and the park
 *    stand where the real ones do, at their real height (the random scatter is only kept in
 *    mapped woods and scrub).
 * The file is optional: without it the world is built as before.
 */

/** Started at page load (World.js is imported by main.js) so it downloads beside the map. */
export const lidarReady = typeof window === 'undefined' || typeof fetch === 'undefined'
  ? Promise.resolve(null)
  : fetch(`${import.meta.env?.BASE_URL ?? '/'}data/lidar.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);

/** Storeys for a measured roof height (metres above the ground). */
export function floorsFromRidge(ridge, flat) {
  if (flat) return Math.max(1, Math.round((ridge - 0.4) / 3));
  // pitched: a bungalow's ridge is about 5 m, a two-storey house's 7–8.5, three storeys 10–11
  if (ridge < 6.3) return 1;
  if (ridge < 9.6) return 2;
  if (ridge < 12.5) return 3;
  return Math.max(3, Math.round((ridge - 3) / 3));
}

/**
 * Puts the measured heights on parsed OSM buildings (b.lidar = { ridge, median, flat, gable }) and
 * corrects their storeys and roof type. gable is true for houses whose roof the survey shows is
 * clearly gabled (buildings.js then never hips it); for the rest the roof shape stays a guess. Buildings with a height or levels in OSM, or levels set
 * by hand in location.config.json, keep those.
 * @returns the number of buildings changed
 */
export function applyLidarHeights(buildings, data) {
  const table = data?.buildings;
  if (!table) return 0;
  let n = 0;
  for (const b of buildings) {
    const row = table[b.id];
    if (!row) continue;
    const [top, median, flat, gable] = row;
    if (!(top > 1) || !(median > 1.5)) continue; // mostly open ground: demolished, or not really there
    // a tower, chimney or spire well above the rest: the main roof is the one to build
    const ridge = top - median > 6 ? median + 3 : top;
    const t = b.tags || {};
    const manual = b.override?.levels || t.height || t['building:levels'];
    b.lidar = { ridge, median, flat: !!flat, gable: gable === 1 };
    n++;
    if (manual) continue;
    // a low hut/garage mapped as building=yes (but not a house the mapper said was a house)
    if (ridge < 3.4 && b.area < 60 && !['house', 'bungalow', 'semidetached_house', 'detached', 'terrace'].includes(b.kind)) {
      b.small = true;
      b.levels = 1;
      b.height = Math.max(2.1, ridge);
      continue;
    }
    b.levels = floorsFromRidge(ridge, flat);
    b.height = ridge;
    b.flat = !!flat;
    b.small = false;
  }
  return n;
}

/**
 * The wall height and roof pitch for a pitched roof whose ridge should land at the measured
 * height. W is the roof's span (the short side of the footprint's rectangle), H the wall height
 * from the storeys. Returns { H, pitch } (pitch in radians), or null to keep the defaults.
 */
export function fitPitchedRoof(ridge, H, W, minH) {
  if (!(ridge > 0) || !(W > 0)) return null;
  // the 1 m grid averages the ridge line with the slopes either side: about 0.25 m low
  ridge += 0.25;
  const half = W / 2;
  // walls may come down a little (low-eaved 1950s houses) but not below a sensible storey height
  const h = Math.max(minH, Math.min(H, ridge - 1.2));
  const rise = Math.min(6, Math.max(1.1, ridge - h));
  const pitch = Math.min(52, Math.max(17, (Math.atan(rise / half) * 180) / Math.PI));
  return { H: h, pitch: (pitch * Math.PI) / 180 };
}

/** Small garden and roadside trees: hawthorn-sized and young trees rather than shrunk giants. */
const SMALL = { garden: ['young', 'hawthorn', 'conifer', 'birch'], street: ['young', 'young', 'birch', 'hawthorn'], park: ['young', 'hawthorn', 'birch', 'young'] };
const TALL = { garden: ['sycamore', 'birch', 'conifer', 'ash', 'sycamore'], street: ['lime', 'sycamore', 'ash', 'lime', 'chestnut'], park: ['sycamore', 'oak', 'lime', 'ash', 'chestnut', 'sycamore'] };

/**
 * A species and scale for a tree the LiDAR found: its height picks a fitting species for the
 * setting, then the scale brings that species' model to the measured height.
 * @param r a random number in [0, 1)
 */
export function lidarTree(setting, height, r, pick) {
  let species;
  if (height < 6) species = SMALL[setting]?.[Math.floor(r * 4)] ?? 'young';
  else if (height < 9 && r < 0.4) species = setting === 'garden' ? 'conifer' : 'young';
  else if (height > 16) species = setting === 'park' && r < 0.25 ? 'poplar' : r < 0.5 ? 'ash' : 'sycamore';
  else species = (TALL[setting] || TALL.park)[Math.floor(r * (TALL[setting] || TALL.park).length)] ?? pick(setting, r);
  const nominal = SPECIES[species]?.height || 10;
  const scale = Math.min(1.7, Math.max(0.4, height / nominal));
  return { species, scale };
}
