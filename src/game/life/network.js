/**
 * Road and footpath graphs for ambient traffic and pedestrians, built from the OSM road list
 * (World.features.roads). No three.js or DOM, so it runs (and is tested) in Node.
 *
 * Every way is split where it meets another way (shared OSM node ids) into undirected edges.
 * Each edge gives one or two "lanes" (directed half-edges: a → b, and b → a unless the way is one
 * way), so an agent only ever follows a lane: distance s along it, plus a lateral offset (positive =
 * left of travel, the side UK traffic drives on).
 *
 *   node:  { id, x, z, out: [lane], edges: [edge], rank, radius }
 *   edge:  { id, road, pts: [[x, z]], cum: [m], len, a: node, b: node, lanes: [lane] }
 *   lane:  { edge, dir: 1 | -1, from: node, to: node, len, rank, reverse: lane | null }
 */

export const RANK = { major: 3, minor: 2, service: 1, path: 0, dirt: 0, track: 0 };

export class Network {
  /**
   * roads: World.features.roads; include(road) picks the ways in this graph;
   * bounds: { minX, maxX, minZ, maxZ } (edges wholly outside it plus `margin` are dropped);
   * oneway: false ignores one-way tags (pedestrians walk either way).
   */
  constructor(roads, { include = () => true, bounds = null, margin = 60, oneway = true, cell = 40 } = {}) {
    this.nodes = new Map();
    this.edges = [];
    this.lanes = [];
    this.cell = cell;
    this.grid = new Map(); // "cx,cz" → lanes passing through the cell
    const list = roads.filter((r) => r.points.length >= 2 && r.nodeIds && r.nodeIds.length === r.points.length && include(r));

    // a node is a graph vertex where a way ends or where two ways (or one way twice) share it
    const uses = new Map();
    for (const r of list) for (const id of r.nodeIds) uses.set(id, (uses.get(id) || 0) + 1);
    const vertex = (r, i) => i === 0 || i === r.points.length - 1 || uses.get(r.nodeIds[i]) > 1;
    const nodeAt = (id, [x, z]) => {
      let n = this.nodes.get(id);
      if (!n) { n = { id, x, z, out: [], edges: [], rank: 0, radius: 0 }; this.nodes.set(id, n); }
      return n;
    };
    const inside = (pts) => !bounds || pts.some(([x, z]) => x > bounds.minX - margin && x < bounds.maxX + margin && z > bounds.minZ - margin && z < bounds.maxZ + margin);

    for (const r of list) {
      let start = 0;
      for (let i = 1; i < r.points.length; i++) {
        if (!vertex(r, i)) continue;
        const pts = r.points.slice(start, i + 1);
        const a = r.nodeIds[start], b = r.nodeIds[i];
        start = i;
        if (a === b || !inside(pts)) continue;
        const cum = [0];
        for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
        const len = cum[cum.length - 1];
        if (len < 0.5) continue;
        const edge = { id: this.edges.length, road: r, pts, cum, len, a: nodeAt(a, pts[0]), b: nodeAt(b, pts[pts.length - 1]), lanes: [] };
        this.edges.push(edge);
        edge.a.edges.push(edge);
        edge.b.edges.push(edge);
        const rank = RANK[r.kind] ?? 0;
        const fwd = { edge, dir: 1, from: edge.a, to: edge.b, len, rank, reverse: null };
        edge.lanes.push(fwd);
        if (!(oneway && r.oneway)) {
          const back = { edge, dir: -1, from: edge.b, to: edge.a, len, rank, reverse: fwd };
          fwd.reverse = back;
          edge.lanes.push(back);
        }
      }
    }
    for (const e of this.edges) for (const l of e.lanes) { l.from.out.push(l); this.lanes.push(l); }
    for (const n of this.nodes.values()) {
      let w = 0;
      for (const e of n.edges) { n.rank = Math.max(n.rank, RANK[e.road.kind] ?? 0); w = Math.max(w, e.road.width); }
      // a junction's box: where lanes cross (only meaningful with 3+ ways meeting)
      n.radius = n.edges.length >= 3 ? w / 2 + 2.5 : 0;
    }
    // spatial grid of lanes, for spawning near the player
    for (const l of this.lanes) {
      const seen = new Set();
      for (const [x, z] of l.edge.pts) {
        const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        if (!this.grid.has(k)) this.grid.set(k, []);
        this.grid.get(k).push(l);
      }
    }
  }

  /** Lanes with a point between rMin and rMax metres from (x, z). */
  lanesAround(x, z, rMin, rMax) {
    const out = [], c = this.cell, n = Math.ceil(rMax / c);
    const cx0 = Math.floor(x / c), cz0 = Math.floor(z / c);
    const seen = new Set();
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        const list = this.grid.get(`${cx0 + i},${cz0 + j}`);
        if (!list) continue;
        for (const l of list) {
          if (seen.has(l)) continue;
          seen.add(l);
          // nearest vertex of the way (good enough: ways are split at every junction)
          let d = Infinity;
          for (const p of l.edge.pts) d = Math.min(d, Math.hypot(p[0] - x, p[1] - z));
          if (d >= rMin && d <= rMax) out.push(l);
        }
      }
    }
    return out;
  }

  /**
   * Which lane to take at the end of `lane`: weighted by `weight(next, lane)` (≤ 0 = never);
   * a U-turn only if there's nothing else. Returns null at a dead end with no way back.
   */
  next(lane, rand, weight = () => 1) {
    const opts = [];
    let total = 0;
    for (const l of lane.to.out) {
      if (l.edge === lane.edge) continue;
      const w = weight(l, lane);
      if (w > 0) { opts.push(l, w); total += w; }
    }
    if (!total) return lane.reverse;
    let r = rand() * total;
    for (let i = 0; i < opts.length; i += 2) { r -= opts[i + 1]; if (r <= 0) return opts[i]; }
    return opts[opts.length - 2];
  }
}

/**
 * Where you are at distance s along a lane, offset sideways by `lateral` (+ = left of travel).
 * Writes { x, z, dx, dz } (dx, dz: unit direction of travel) into out and returns it.
 */
export function laneAt(lane, s, lateral = 0, out = { x: 0, z: 0, dx: 0, dz: -1 }) {
  const e = lane.edge, pts = e.pts, cum = e.cum;
  const d = Math.max(0, Math.min(e.len, lane.dir > 0 ? s : e.len - s));
  // binary search for the segment holding d
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi];
  const segLen = cum[hi] - cum[lo] || 1e-9;
  const t = (d - cum[lo]) / segLen;
  let dx = (b[0] - a[0]) / segLen, dz = (b[1] - a[1]) / segLen;
  if (lane.dir < 0) { dx = -dx; dz = -dz; }
  out.x = a[0] + (b[0] - a[0]) * t + dz * lateral;
  out.z = a[1] + (b[1] - a[1]) * t - dx * lateral;
  out.dx = dx;
  out.dz = dz;
  return out;
}

/** Nodes reachable from `start` along lanes (a set), for spawning only where agents can keep going. */
export function reachable(start) {
  const seen = new Set([start]), stack = [start];
  while (stack.length) {
    const n = stack.pop();
    for (const l of n.out) if (!seen.has(l.to)) { seen.add(l.to); stack.push(l.to); }
  }
  return seen;
}

/** Small seeded random (mulberry32), so a test run is repeatable. */
export function seeded(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
