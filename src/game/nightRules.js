/**
 * Night lock-up rules (no three.js; tested by npm test): how dark it is, what the park keeper's
 * torch can see, how suspicious he gets, and how he finds his way along the footpaths.
 * The game side (keeper, van, gates, light) is NightWatch.js.
 *
 * Directions use the game's facing convention: facing f looks along (-sin f, -cos f), so
 * Math.atan2(-dx, -dz) is the facing that looks along (dx, dz).
 */

export const NIGHT = {
  DUSK: 20, // s for the light to go
  DAWN: 12, // s for it to come back
  LENGTH: 180, // s from the last gate being locked to morning
  WALK: 1.6, // m/s: the keeper on his rounds
  BRISK: 2.8, // m/s: off to lock the gates
  RUN: 6.0, // m/s: chasing (your walk is 4.2, your sprint 8.5 while your stamina lasts)
  TORCH_RANGE: 22, // m the torch reaches
  TORCH_HALF_ANGLE: 0.42, // rad (~24°) either side of where it points
  NEAR: 2.2, // m: this close he notices you whatever way he faces
  HEAR_RUN: 9, // m: sprinting this close, he hears you and comes to look
  CATCH: 1.1, // m: a hand on your shoulder
  LOSE_AFTER: 5, // s out of his sight in a chase before he gives up
  FILL: 0.3, // suspicion per second when just seen at the torch's edge…
  FILL_CLOSE: 1.2, // …plus this much more the clearer he sees you
  DRAIN: 0.22, // per second while he can't see you
  SIGHT_MIN_H: 1.5, // m: walls, hedges and fences at least this tall hide you
};

const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** How dark it is (0 day … 1 night) `t` seconds into a phase: 'day' | 'dusk' | 'night' | 'dawn'. */
export function darkness(phase, t) {
  if (phase === 'dusk') return smooth(t / NIGHT.DUSK);
  if (phase === 'night') return 1;
  if (phase === 'dawn') return 1 - smooth(t / NIGHT.DAWN);
  return 0;
}

/** The facing that looks from a to b. */
export const facingTo = (ax, az, bx, bz) => Math.atan2(-(bx - ax), -(bz - az));

/** Smallest signed difference between two angles (radians). */
export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * How clearly the keeper sees a target (0 not at all … 1 plainly).
 * keeper: { x, z, torch } (torch = facing of the beam); target: { x, z }.
 * blocked(ax, az, bx, bz): true when something solid is in the way.
 */
export function sightOf(keeper, target, blocked = () => false, o = NIGHT) {
  const d = Math.hypot(target.x - keeper.x, target.z - keeper.z);
  if (d < o.NEAR) return 1; // right next to him
  if (d > o.TORCH_RANGE) return 0;
  const off = Math.abs(angleDiff(facingTo(keeper.x, keeper.z, target.x, target.z), keeper.torch));
  if (off > o.TORCH_HALF_ANGLE) return 0;
  if (blocked(keeper.x, keeper.z, target.x, target.z)) return 0;
  // clearer near the middle of the beam and close up
  const centre = 1 - 0.5 * (off / o.TORCH_HALF_ANGLE);
  const near = 1 - 0.75 * (d / o.TORCH_RANGE);
  return Math.max(0.15, Math.min(1, centre * near));
}

/** Suspicion (0…1) after dt seconds of seeing a target this clearly (0 = not seen). */
export function stepSuspicion(s, seen, dt, o = NIGHT) {
  const next = seen > 0 ? s + (o.FILL + o.FILL_CLOSE * seen) * dt : s - o.DRAIN * dt;
  return Math.max(0, Math.min(1, next));
}

function segmentsCross(ax, az, bx, bz, cx, cz, dx, dz) {
  const d1 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d2 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  const d3 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d4 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/**
 * True when something on the collision map hides b from a: a building wall, a wall, hedge or
 * fence at least minH tall, or a thick tree trunk. (Low railings and posts don't hide you.)
 * collision: a CollisionWorld (src/world/collision.js).
 */
export function sightBlocked(collision, ax, az, bx, bz, minH = NIGHT.SIGHT_MIN_H) {
  const mx = (ax + bx) / 2, mz = (az + bz) / 2, pad = Math.hypot(bx - ax, bz - az) / 2 + 1;
  let hit = false;
  collision.eachSegment(mx, mz, pad, (s) => {
    if (hit || s.h < minH || (s.y0 || 0) > 1.2) return;
    if (segmentsCross(ax, az, bx, bz, s.ax, s.az, s.bx, s.bz)) hit = true;
  });
  if (hit) return true;
  const lx = bx - ax, lz = bz - az, l2 = lx * lx + lz * lz || 1e-9;
  collision.eachCircle(mx, mz, pad, (c) => {
    if (hit || c.height === undefined || c.height < minH || c.r < 0.2) return; // (moving circles have no height)
    if (Math.hypot(c.x - ax, c.z - az) < c.r + 0.3 || Math.hypot(c.x - bx, c.z - bz) < c.r + 0.3) return; // leaning on it
    const t = Math.max(0, Math.min(1, ((c.x - ax) * lx + (c.z - az) * lz) / l2));
    if (Math.hypot(ax + lx * t - c.x, az + lz * t - c.z) < c.r) hit = true;
  });
  return hit;
}

/** The graph node (src/game/life/network.js) nearest (x, z), optionally only those passing filter(node). */
export function nearestNode(net, x, z, filter = null) {
  let best = null, bd = Infinity;
  for (const n of net.nodes.values()) {
    if (!n.out.length || (filter && !filter(n))) continue;
    const d = Math.hypot(n.x - x, n.z - z);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

/**
 * Shortest walk along the graph from node a to node b (A*), as a list of [x, z] points following
 * each way's shape. Null if b can't be reached.
 */
export function route(a, b) {
  if (!a || !b) return null;
  if (a === b) return [[a.x, a.z]];
  const h = (n) => Math.hypot(n.x - b.x, n.z - b.z);
  const g = new Map([[a, 0]]), via = new Map(), open = new Set([a]), f = new Map([[a, h(a)]]);
  while (open.size) {
    let cur = null, cf = Infinity;
    for (const n of open) { const v = f.get(n); if (v < cf) { cf = v; cur = n; } }
    if (cur === b) break;
    open.delete(cur);
    for (const lane of cur.out) {
      const next = lane.to, cost = g.get(cur) + lane.len;
      if (cost < (g.get(next) ?? Infinity)) {
        g.set(next, cost);
        via.set(next, lane);
        f.set(next, cost + h(next));
        open.add(next);
      }
    }
  }
  if (!via.has(b)) return null;
  const lanes = [];
  for (let n = b; n !== a; n = via.get(n).from) lanes.push(via.get(n));
  lanes.reverse();
  const pts = [[a.x, a.z]];
  for (const lane of lanes) {
    const p = lane.dir > 0 ? lane.edge.pts : [...lane.edge.pts].reverse();
    for (let i = 1; i < p.length; i++) pts.push([p[i][0], p[i][1]]);
  }
  return pts;
}
