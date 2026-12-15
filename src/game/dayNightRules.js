/**
 * Day and night rules (no three.js; tested by npm test): the park's clock, where the sun is, how
 * dark it is, what the park keeper's torch can see, how suspicious he gets, and how he finds his
 * way along the footpaths. The game side (light, keeper, van, gates) is DayNight.js.
 *
 * Directions use the game's facing convention: facing f looks along (-sin f, -cos f), so
 * Math.atan2(-dx, -dz) is the facing that looks along (dx, dz).
 */

import { CLOCK_SPEED, CLOCK_START } from '../../shared/protocol.js';

export const CLOCK = {
  SPEED: CLOCK_SPEED, // game seconds per real second: an hour goes by every 10 minutes
  START: CLOCK_START, // minutes after midnight when you arrive (the late-afternoon look the park was built with)
  // the sky follows the real sun over Widnes on a late-spring day: sunset about 9 pm, light by 5 am
  SEASON: { month: 5, day: 20 },
  UTC_OFFSET: 60, // minutes (British Summer Time)
  LAT: 53.378, LON: -2.714,
  CLOSE_DARK: 0.6, // how dark it is when the keeper comes to lock up…
  OPEN_DARK: 0.35, // …and when he unlocks in the morning
};

export const NIGHT = {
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

const rad = Math.PI / 180;

/** Minutes after midnight (0…1440) on the park's clock, `realSeconds` after it started at `start`. */
export function clockAt(realSeconds, start = CLOCK.START, speed = CLOCK.SPEED) {
  return (((start + (realSeconds * speed) / 60) % 1440) + 1440) % 1440;
}

/** "21:05" */
export function formatClock(minutes) {
  const m = Math.floor(minutes) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Where the sun is (degrees) at a UTC instant over lat/lon: elevation above the horizon and
 * azimuth clockwise from north. The usual low-precision solar formulas (good to about a degree).
 */
export function sunPosition(utcMs, lat = CLOCK.LAT, lon = CLOCK.LON) {
  const d = utcMs / 86400000 - 10957.5; // days since 2000-01-01 12:00 UTC
  const L = (280.46 + 0.9856474 * d) * rad, g = (357.528 + 0.9856003 * d) * rad;
  const lambda = L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 0.0000004 * d) * rad;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * d) * 15 * rad;
  const H = gmst + lon * rad - ra, phi = lat * rad;
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  return { elevation: el / rad, azimuth: ((az / rad) + 360) % 360 };
}

/** The sun over the park at a time on its clock (the season and place are fixed: CLOCK). */
export function sunAtClock(minutes, c = CLOCK) {
  const utc = Date.UTC(2026, c.SEASON.month - 1, c.SEASON.day, 0, 0, 0) + (minutes - c.UTC_OFFSET) * 60000;
  return sunPosition(utc, c.LAT, c.LON);
}

/** How dark it is (0 day … 1 night) with the sun at this elevation: dusk runs through civil twilight. */
export function darknessAt(elevation) {
  return 1 - smooth((elevation + 7) / 11); // fully dark 7° below the horizon, full day 4° above
}

/**
 * Minutes on from `from` until the clock first reaches a time where test(darkness, evening) holds
 * (evening: after midday), searching a day ahead a minute at a time. -1 if never.
 */
export function minutesUntil(from, test) {
  for (let m = 1; m <= 1440; m++) {
    const t = (from + m) % 1440;
    if (test(darknessAt(sunAtClock(t).elevation), t >= 720)) return m;
  }
  return -1;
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
