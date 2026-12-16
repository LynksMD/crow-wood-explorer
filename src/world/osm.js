/**
 * Turns raw OpenStreetMap elements into game-ready features in local metres.
 *
 * Output shape (all coordinates are [x, z] pairs in metres):
 *   buildings: { rings: [outer, ...holes], kind, levels, height, name }
 *   areas:     { rings, kind, name, area }
 *   roads:     { points, kind, width, name, surface, layer }
 *   barriers:  { points, kind }
 *   trees:     { x, z }
 *   pois:      { x, z, kind, name, tags }
 *   labels:    { x, z, name, kind }
 */
import { speciesFromTags } from './trees/species.js';

const AREA_KINDS = {
  landuse: {
    residential: 'residential', grass: 'grass', meadow: 'grass', village_green: 'grass',
    recreation_ground: 'park', forest: 'wood', cemetery: 'cemetery', allotments: 'allotments',
    commercial: 'commercial', retail: 'commercial', industrial: 'industrial', construction: 'construction',
    military: 'industrial', farmland: 'farmland', railway: 'industrial', brownfield: 'construction',
  },
  leisure: {
    park: 'park', garden: 'grass', pitch: 'pitch', playground: 'playground', common: 'grass',
    nature_reserve: 'grass', golf_course: 'grass', sports_centre: 'commercial', track: 'pitch',
  },
  natural: {
    wood: 'wood', scrub: 'scrub', grassland: 'grass', heath: 'scrub', water: 'water',
    wetland: 'scrub', sand: 'sand', beach: 'sand', bare_rock: 'construction',
  },
  amenity: {
    parking: 'parking', school: 'school', college: 'school', hospital: 'school', grave_yard: 'cemetery',
  },
};

const ROAD_STYLE = {
  motorway: { width: 12, kind: 'major' },
  trunk: { width: 10, kind: 'major' },
  trunk_link: { width: 7, kind: 'major' },
  primary: { width: 9, kind: 'major' },
  primary_link: { width: 7, kind: 'major' },
  secondary: { width: 8.5, kind: 'major' },
  secondary_link: { width: 6.5, kind: 'major' },
  tertiary: { width: 7.5, kind: 'major' },
  tertiary_link: { width: 6, kind: 'major' },
  unclassified: { width: 6.5, kind: 'minor' },
  residential: { width: 6, kind: 'minor' },
  living_street: { width: 5, kind: 'minor' },
  service: { width: 3.6, kind: 'service' },
  pedestrian: { width: 4, kind: 'path' },
  track: { width: 3, kind: 'track' },
  cycleway: { width: 2.6, kind: 'path' },
  footway: { width: 2.4, kind: 'path' },
  path: { width: 2.3, kind: 'path' },
  bridleway: { width: 2.5, kind: 'track' },
  steps: { width: 2, kind: 'path' },
};

const UNPAVED = new Set(['unpaved', 'dirt', 'gravel', 'ground', 'grass', 'earth', 'mud', 'fine_gravel', 'compacted', 'woodchips', 'sand']);

function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  }
  return a / 2;
}

function closeRing(points) {
  const r = points.slice();
  const a = r[0], b = r[r.length - 1];
  if (a[0] === b[0] && a[1] === b[1]) r.pop();
  return r;
}

/** Joins way segments (arrays of node ids) into closed rings. */
function assembleRings(wayNodeLists) {
  const pool = wayNodeLists.filter((w) => w.length >= 2).map((w) => w.slice());
  const rings = [];
  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (ring[0] !== ring[ring.length - 1] && guard++ < 1000) {
      const end = ring[ring.length - 1];
      const idx = pool.findIndex((w) => w[0] === end || w[w.length - 1] === end);
      if (idx === -1) break;
      const next = pool.splice(idx, 1)[0];
      if (next[0] !== end) next.reverse();
      ring = ring.concat(next.slice(1));
    }
    if (ring[0] === ring[ring.length - 1] && ring.length >= 4) rings.push(ring);
  }
  return rings;
}

function classifyArea(tags) {
  for (const key of Object.keys(AREA_KINDS)) {
    const kind = tags[key] && AREA_KINDS[key][tags[key]];
    if (kind) return kind;
  }
  if (tags.highway && tags.area === 'yes') return 'plaza';
  if (tags.waterway === 'riverbank' || tags.water) return 'water';
  return null;
}

function buildingHeight(tags, footprintArea) {
  const h = parseFloat(tags.height);
  const levels = parseFloat(tags['building:levels']);
  const roofLevels = parseFloat(tags['roof:levels']) || 0;
  if (Number.isFinite(h) && h > 0) return { height: h, levels: Math.max(1, Math.round(h / 3)) };
  if (Number.isFinite(levels) && levels > 0) return { height: (levels + roofLevels * 0.5) * 2.9, levels };
  const type = tags.building;
  if (['garage', 'garages', 'shed', 'carport', 'hut', 'roof', 'kiosk'].includes(type) || footprintArea < 22) {
    return { height: 2.6, levels: 1, small: true };
  }
  if (['house', 'semidetached_house', 'detached', 'terrace', 'bungalow'].includes(type)) {
    return { height: type === 'bungalow' ? 3 : 5.4, levels: type === 'bungalow' ? 1 : 2 };
  }
  if (['apartments', 'school', 'hospital', 'office', 'hotel', 'civic', 'public'].includes(type)) {
    return { height: 9, levels: 3 };
  }
  if (['warehouse', 'industrial', 'retail', 'commercial', 'supermarket'].includes(type)) {
    return { height: 7, levels: 1, flat: true };
  }
  if (['church', 'chapel'].includes(type)) return { height: 10, levels: 2 };
  // building=yes: guess from footprint. Small/medium footprints in UK suburbs are houses.
  if (footprintArea < 160) return { height: 5.4, levels: 2 };
  if (footprintArea < 600) return { height: 5.8, levels: 2 }; // terraces / semis: pitched roof if rectangular
  return { height: 7.5, levels: 2, flat: true };
}

export function parseOSM(raw, projection) {
  const nodes = new Map();
  const ways = new Map();
  const out = { buildings: [], areas: [], roads: [], barriers: [], trees: [], pois: [], labels: [], rails: [], crossings: [], shops: [], turningCircles: [], calming: [] };

  for (const e of raw.elements) {
    if (e.type === 'node') {
      const prev = nodes.get(e.id);
      const p = projection.toLocal(e.lat, e.lon);
      nodes.set(e.id, { x: p.x, z: p.z, tags: e.tags || prev?.tags });
    } else if (e.type === 'way') {
      // `out skel` may repeat a way without tags; keep the tagged version.
      if (!ways.has(e.id) || e.tags) ways.set(e.id, e);
    }
  }

  const pts = (ids) => ids.map((id) => nodes.get(id)).filter(Boolean).map((n) => [n.x, n.z]);
  const knownIds = (ids) => ids.filter((id) => nodes.has(id));

  function addPolygon(tags, rings, id) {
    if (!rings.length || rings[0].length < 3) return;
    const outerArea = Math.abs(ringArea(rings[0]));
    if (tags.building || tags['building:part']) {
      if (tags.building === 'no' || tags.location === 'underground') return;
      const h = buildingHeight(tags, outerArea);
      out.buildings.push({ id, rings, kind: tags.building || 'yes', name: tags.name, area: outerArea, ...h, tags });
      if (tags.name && (tags.shop || tags.amenity || tags.office)) {
        let cx = 0, cz = 0;
        for (const [px, pz] of rings[0]) { cx += px; cz += pz; }
        out.shops.push({ x: cx / rings[0].length, z: cz / rings[0].length, name: tags.name, type: tags.amenity || tags.shop || tags.office });
      }
      if (tags.name) addLabel(rings[0], tags.name, 'building');
      return;
    }
    const kind = classifyArea(tags);
    if (kind) {
      out.areas.push({ id, rings, kind, name: tags.name, area: outerArea, sport: tags.sport, tags });
      if (tags.name) addLabel(rings[0], tags.name, kind);
    }
  }

  function addLabel(ring, name, kind) {
    let x = 0, z = 0;
    for (const [px, pz] of ring) { x += px; z += pz; }
    out.labels.push({ x: x / ring.length, z: z / ring.length, name, kind });
  }

  // Multipolygon relations
  for (const e of raw.elements) {
    if (e.type !== 'relation' || !e.tags || e.tags.type !== 'multipolygon') continue;
    const outerLists = [], innerLists = [];
    for (const m of e.members || []) {
      if (m.type !== 'way') continue;
      const w = ways.get(m.ref);
      if (!w) continue;
      (m.role === 'inner' ? innerLists : outerLists).push(w.nodes);
    }
    const outers = assembleRings(outerLists).map((r) => closeRing(pts(r)));
    const inners = assembleRings(innerLists).map((r) => closeRing(pts(r)));
    for (const outer of outers) {
      // Assign each hole to this outer if its first point lies inside.
      const holes = inners.filter((h) => h.length && pointInRing(h[0][0], h[0][1], outer));
      addPolygon(e.tags, [outer, ...holes], `r${e.id}`);
    }
  }

  for (const w of ways.values()) {
    const tags = w.tags;
    if (!tags || !w.nodes) continue;
    const points = pts(w.nodes);
    if (points.length < 2) continue;
    const closed = w.nodes[0] === w.nodes[w.nodes.length - 1] && points.length >= 4;

    if (tags.highway && ROAD_STYLE[tags.highway] && !(closed && tags.area === 'yes')) {
      if (tags.tunnel && tags.tunnel !== 'no') continue;
      const style = ROAD_STYLE[tags.highway];
      const lanes = parseFloat(tags.lanes);
      const width = parseFloat(tags.width) || (Number.isFinite(lanes) && style.kind !== 'path' ? lanes * 3.2 : style.width);
      let kind = style.kind;
      if ((kind === 'path' || kind === 'track') && UNPAVED.has(tags.surface)) kind = 'dirt';
      if (kind === 'path' && !tags.surface && tags.highway === 'path') kind = 'dirt';
      out.roads.push({
        id: w.id, points, nodeIds: knownIds(w.nodes), kind, highway: tags.highway, width, name: tags.name, ref: tags.ref,
        surface: tags.surface, bridge: tags.bridge && tags.bridge !== 'no',
        sidewalk: tags.sidewalk || tags['sidewalk:both'] || null, oneway: tags.oneway === 'yes',
        lanes: Number.isFinite(lanes) ? lanes : null, layer: parseInt(tags.layer || '0', 10) || 0,
      });
      continue;
    }
    if (tags.railway === 'rail' || tags.railway === 'light_rail') {
      if (!tags.tunnel) out.rails.push({ points });
      continue;
    }
    if (tags.barrier && ['fence', 'wall', 'hedge', 'retaining_wall', 'guard_rail', 'railing'].includes(tags.barrier)) {
      out.barriers.push({ id: w.id, points, h: parseFloat(tags.height) || null, kind: tags.barrier === 'retaining_wall' ? 'wall' : tags.barrier === 'railing' || tags.barrier === 'guard_rail' ? 'fence' : tags.barrier });
      // a hedge/fence can also enclose an area: fall through only if it has area tags
      if (!classifyArea(tags) && !tags.building) continue;
    }
    if (tags.natural === 'tree_row') {
      scatterAlongLine(points, 7, out.trees);
      continue;
    }
    if (closed) addPolygon(tags, [closeRing(points)], `w${w.id}`);
  }

  for (const [nodeId, n] of nodes) {
    const t = n.tags;
    if (!t) continue;
    if (t.highway === 'crossing' || t.highway === 'traffic_signals') {
      const type = t.highway === 'traffic_signals' ? 'signals'
        : t.crossing === 'traffic_signals' ? 'signals'
        : t.crossing_ref === 'zebra' || t.crossing === 'zebra' ? 'zebra'
        : t.crossing === 'marked' ? 'marked' : null;
      if (type) out.crossings.push({ nodeId, x: n.x, z: n.z, type, isJunctionSignal: t.highway === 'traffic_signals' });
    }
    if (t.natural === 'tree') out.trees.push({ x: n.x, z: n.z, species: speciesFromTags(t) }); // genus/species/leaf_type → archetype
    if (t.highway === 'turning_circle' || t.highway === 'turning_loop') out.turningCircles.push({ nodeId, x: n.x, z: n.z });
    // speed humps and raised tables (drawn and made drivable over in roads.js)
    if (['bump', 'hump', 'table'].includes(t.traffic_calming)) out.calming.push({ nodeId, x: n.x, z: n.z, type: t.traffic_calming === 'table' ? 'table' : 'hump' });
    let kind = null;
    if (t.highway === 'street_lamp') kind = 'lamp';
    else if (t.amenity === 'bench' || t.leisure === 'picnic_table') kind = 'bench';
    else if (t.amenity === 'waste_basket' || t.amenity === 'recycling') kind = 'bin';
    else if (t.highway === 'bus_stop') kind = 'bus_stop';
    else if (t.amenity === 'post_box') kind = 'post_box';
    else if (t.amenity === 'telephone') kind = 'phone_box';
    else if (t.barrier === 'bollard') kind = 'bollard';
    else if (t.tourism === 'information' && t.information === 'board') kind = 'info_board';
    if (kind) out.pois.push({ x: n.x, z: n.z, kind, name: t.name, tags: t });
    // Named businesses: used for shop / pub fascia signs on their building.
    if (t.name && (t.shop || t.craft || t.office || ['pub', 'cafe', 'restaurant', 'fast_food', 'pharmacy', 'post_office', 'dentist', 'doctors', 'bank', 'social_club', 'bar'].includes(t.amenity))) {
      out.shops.push({ x: n.x, z: n.z, name: t.name, type: t.amenity || t.shop || t.office || t.craft });
    }
    if (t.name && (t.amenity || t.leisure || t.tourism || t.historic || t.shop) && t.highway !== 'bus_stop') {
      out.labels.push({ x: n.x, z: n.z, name: t.name, kind: t.amenity || t.leisure || 'poi' });
    }
  }

  // Draw big areas first so smaller ones (pitches, playgrounds) sit on top.
  out.areas.sort((a, b) => b.area - a.area);
  dedupeLabels(out.labels);
  return out;
}

function dedupeLabels(labels) {
  const seen = new Map();
  for (let i = labels.length - 1; i >= 0; i--) {
    const l = labels[i];
    const prev = seen.get(l.name);
    if (prev && Math.hypot(prev.x - l.x, prev.z - l.z) < 150) labels.splice(i, 1);
    else seen.set(l.name, l);
  }
}

function scatterAlongLine(points, spacing, outArr) {
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, z1] = points[i], [x2, z2] = points[i + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    const n = Math.max(1, Math.round(len / spacing));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      outArr.push({ x: x1 + (x2 - x1) * t, z: z1 + (z2 - z1) * t });
    }
  }
}

// Per-ring index, built on first use: the bounding box (most tests fall outside it) and, for big
// rings, the edges sorted into horizontal bands so a test only crosses the edges at its z. The
// result is exactly the plain crossing test's; the full test over a park outline costs hundreds
// of steps per point and dominated world building.
const ringIndex = new WeakMap();
const BAND_MIN = 32; // rings with fewer points just use the box + the plain loop
function indexRing(ring) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [px, pz] of ring) {
    if (px < minX) minX = px; if (px > maxX) maxX = px;
    if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
  }
  const idx = { minX, maxX, minZ, maxZ, n: ring.length, bands: null, bandH: 0 };
  if (ring.length >= BAND_MIN && maxZ > minZ) {
    const count = Math.min(256, Math.ceil(ring.length / 4));
    idx.bandH = (maxZ - minZ) / count;
    idx.bands = Array.from({ length: count }, () => []);
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const z0 = Math.min(ring[i][1], ring[j][1]), z1 = Math.max(ring[i][1], ring[j][1]);
      const b0 = Math.max(0, Math.floor((z0 - minZ) / idx.bandH)), b1 = Math.min(count - 1, Math.floor((z1 - minZ) / idx.bandH));
      for (let b = b0; b <= b1; b++) idx.bands[b].push(i, j);
    }
  }
  ringIndex.set(ring, idx);
  return idx;
}

export function pointInRing(x, z, ring) {
  if (ring.length > 8) {
    let idx = ringIndex.get(ring);
    if (!idx || idx.n !== ring.length) idx = indexRing(ring);
    if (x < idx.minX || x > idx.maxX || z < idx.minZ || z > idx.maxZ) return false;
    if (idx.bands) {
      const edges = idx.bands[Math.min(idx.bands.length - 1, Math.floor((z - idx.minZ) / idx.bandH))];
      let inside = false;
      for (let k = 0; k < edges.length; k += 2) {
        const [xi, zi] = ring[edges[k]], [xj, zj] = ring[edges[k + 1]];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      return inside;
    }
  }
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * (x, z) => is the point inside any of these areas ({ rings })? Same answer as
 * areas.some((a) => pointInPolygon(x, z, a.rings)), but each point only tests the areas
 * whose bounding box overlaps its grid cell.
 */
export function areaTest(areas, cell = 32) {
  const grid = new Map();
  for (const a of areas) {
    const idx = indexRing(a.rings[0]);
    for (let i = Math.floor(idx.minX / cell); i <= Math.floor(idx.maxX / cell); i++) {
      for (let j = Math.floor(idx.minZ / cell); j <= Math.floor(idx.maxZ / cell); j++) {
        const k = i * 100003 + j;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(a);
      }
    }
  }
  return (x, z) => {
    const list = grid.get(Math.floor(x / cell) * 100003 + Math.floor(z / cell));
    return !!list && list.some((a) => pointInPolygon(x, z, a.rings));
  };
}

export function pointInPolygon(x, z, rings) {
  if (!pointInRing(x, z, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) if (pointInRing(x, z, rings[i])) return false;
  return true;
}

export { ringArea };
