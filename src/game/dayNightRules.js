/**
 * Day and night rules (no three.js; tested by npm test): the park's clock, where the sun is, how
 * dark it is, what the park keeper's torch can see, how suspicious he gets, and how he finds his
 * way along the footpaths. The game side (light, keeper, van, gates) is DayNight.js.
 *
 * Directions use the game's facing convention: facing f looks along (-sin f, -cos f), so
 * Math.atan2(-dx, -dz) is the facing that looks along (dx, dz).
 */

import { CLOCK_SPEED, CLOCK_START, WEEK, PARK_HOURS, EPOCH_DAY } from '../../shared/protocol.js';

export { WEEK };
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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
  FILL: 0.3, // suspicion per second when just seen at the torch's edge…
  FILL_CLOSE: 1.2, // …plus this much more the clearer he sees you
  DRAIN: 0.22, // per second while he can't see you (in a chase too: out of his torch, he loses you as it empties)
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

/** True when segment a–b crosses segment c–d. */
export function segmentsCross(ax, az, bx, bz, cx, cz, dx, dz) {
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
export function sightBlocked(collision, ax, az, bx, bz, minH = NIGHT.SIGHT_MIN_H, bushes = null) {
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
  if (hit || !bushes) return hit;
  // bushes you can walk into (they have no collider): the tall ones still block his view
  for (const c of bushes) {
    if (c.h < minH * 0.9) continue;
    if (Math.hypot(c.x - ax, c.z - az) < c.r + 0.3 || Math.hypot(c.x - bx, c.z - bz) < c.r + 0.3) continue;
    const t = Math.max(0, Math.min(1, ((c.x - ax) * lx + (c.z - az) * lz) / l2));
    if (Math.hypot(ax + lx * t - c.x, az + lz * t - c.z) < c.r * 0.85) return true;
  }
  return false;
}

/** The bush you can hide in that (x, z) is inside, or null. */
export function bushAt(bushes, x, z) {
  if (!bushes) return null;
  for (const b of bushes) if (b.hide && Math.hypot(b.x - x, b.z - z) < b.r * 0.8) return b;
  return null;
}

/**
 * Hidden in a bush: he can't see you there unless he's right on top of you (NIGHT.NEAR), when he
 * hears the leaves.
 */
export function hiddenInBush(bushes, x, z, kx, kz, o = NIGHT) {
  return !!bushAt(bushes, x, z) && Math.hypot(kx - x, kz - z) > o.NEAR;
}

/* ------------------------------------------------------------------ the week */

/** Day of the week (0 Monday … 6 Sunday) at `week` minutes since Monday 00:00. */
export const dayOf = (week) => Math.floor((((week % WEEK) + WEEK) % WEEK) / 1440);

/** The day whose evening a moment belongs to: a night runs from one day's evening into the next morning. */
export const eveningOf = (week) => dayOf(week - 720);

/** "Fri 21:05" */
export const formatWeek = (week) => `${DAYS[dayOf(week)]} ${formatClock(((week % 1440) + 1440) % 1440)}`;

/** Minutes since Monday 00:00 for a real date's weekday at `minutes` after midnight (the clock starts on today). */
export const weekStart = (date, minutes) => ((date.getDay() + 6) % 7) * 1440 + minutes;

/**
 * Which park keeper locks up tonight: Yusuf on Friday nights, the usual keeper the rest of the
 * week. Everyone in a lobby shares the clock, so everyone gets the same keeper.
 */
export const KEEPER_FRIDAY = 4;
export const keeperFor = () => 1; // Yusuf, every night (KEEPER_FRIDAY: once just his shift)

/**
 * The two gates he starts his rounds from (by the road outside each), taking turns night by night:
 * he parks by tonight's, goes in through it, locks every other gate, and locks it last.
 */
export const KEEPER_STARTS = ['Bancroft Road', 'Barnes Road'];

/**
 * Evenings since the clock began, one more each night: the same in every game (week: the park's
 * clock, minutes since Monday 00:00; ms: real time, which says which week it is).
 */
export function nightNumber(week, ms) {
  const weeks = Math.round(((ms / 60000) * CLOCK_SPEED + EPOCH_DAY * 1440 - week) / WEEK);
  return weeks * 7 + eveningOf(week);
}

/**
 * His round of the gates (pts: [{ x, z }]): from gate `start`, on to the nearest gate he hasn't
 * done yet each time, and back to `start` to lock it last. Gate indexes, in order.
 */
export function gateRound(pts, start) {
  if (!pts.length) return [];
  const left = pts.map((_, i) => i).filter((i) => i !== start), out = [];
  let at = pts[start] || pts[0];
  while (left.length) {
    let k = 0;
    for (let j = 1; j < left.length; j++) if (Math.hypot(pts[left[j]].x - at.x, pts[left[j]].z - at.z) < Math.hypot(pts[left[k]].x - at.x, pts[left[k]].z - at.z)) k = j;
    at = pts[left[k]];
    out.push(left.splice(k, 1)[0]);
  }
  if (pts[start]) out.push(start);
  return out;
}

/**
 * The park keeper's shift (minutes after midnight): he locks every gate at 8 pm, clears the park,
 * and goes home at 9:15; the gates stay locked till 8 in the morning. (Not the light: the sky and
 * the lamps follow the sun, but the park keeps its hours.)
 */
export const SHIFT = { LOCK: PARK_HOURS.SHUT, LEAVE: 21 * 60 + 15, OPEN: PARK_HOURS.OPEN };
/** The park's gates are locked (8 pm till 8 am). */
export const parkShut = (m) => m >= SHIFT.LOCK || m < SHIFT.OPEN;
/** He's at the park (8 pm till 9:15). */
export const onShift = (m) => m >= SHIFT.LOCK && m < SHIFT.LEAVE;

/* ------------------------------------------------------------------ prayer */

/** The Kaaba in Mecca, which Muslims face to pray. */
export const KAABA = { lat: 21.4225, lon: 39.8262 };

/** Compass bearing (degrees clockwise from north) from lat/lon towards the Kaaba (the qibla). */
export function qiblaBearing(lat = CLOCK.LAT, lon = CLOCK.LON) {
  const p1 = lat * rad, p2 = KAABA.lat * rad, dl = (KAABA.lon - lon) * rad;
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

/**
 * The positions of the prayer, as bends of a simple cartoon body (src/characters/poses.js 'Pray'):
 * a body pitch (negative leans forward) about the hips, the body's offset to keep the hips (or the
 * knees) in place, the legs' and arms' swing and the arms' inward turn, and a turn of the head and
 * shoulders (for the closing salam).
 */
export const PRAYER_POSES = {
  stand: { a: 0, y: 0, z: 0, leg: 0, arm: 0.12, armZ: 0, turn: 0 }, // standing, arms by his sides
  takbir: { a: 0, y: 0, z: 0, leg: 0, arm: 2.75, armZ: -0.15, turn: 0 }, // "Allahu akbar": hands raised by the ears
  qiyam: { a: 0, y: 0, z: 0, leg: 0, arm: 1.1, armZ: 0.55, turn: 0 }, // standing, hands folded on the chest
  ruku: { a: -1.45, y: 0.703, z: 0.795, leg: 1.45, arm: 1.3, armZ: 0, turn: 0 }, // bowing, hands on the knees
  sujud: { a: -1.85, y: 0.641, z: 0.669, leg: 0.83, arm: 2.4, armZ: 0.15, turn: 0 }, // prostrating, forehead to the mat
  sit: { a: 0, y: -0.42, z: 0.2, leg: 1.08, arm: 0.55, armZ: 0.1, turn: 0 }, // kneeling, sitting back
  salamR: { a: 0, y: -0.42, z: 0.2, leg: 1.08, arm: 0.55, armZ: 0.1, turn: -0.55 }, // "peace be upon you", to the right…
  salamL: { a: 0, y: -0.42, z: 0.2, leg: 1.08, arm: 0.55, armZ: 0.1, turn: 0.55 }, // …and to the left
};

/**
 * The night prayer (Isha: four units, rak'ahs), in game seconds: lay the mat, then for each unit
 * stand and recite, bow, stand, prostrate, sit, prostrate; sit to recite after the second and the
 * last; the salam to each side; roll the mat up. About a minute and a half.
 */
export function prayerTimeline() {
  const out = [['lay', 'stand', 2.5], ['takbir', 'takbir', 1.4]];
  for (let r = 1; r <= 4; r++) {
    out.push(['qiyam', 'qiyam', r <= 2 ? 8 : 5], ['ruku', 'ruku', 3], ['rise', 'stand', 1.6],
      ['sujud', 'sujud', 3], ['sit', 'sit', 1.6], ['sujud', 'sujud', 3]);
    if (r === 2 || r === 4) out.push(['tashahhud', 'sit', 6]);
  }
  out.push(['salam', 'salamR', 1.8], ['salam', 'salamL', 1.8], ['sit', 'sit', 0.8], ['roll', 'stand', 2.5]);
  let t = 0;
  return out.map(([stage, pose, hold]) => { const s = { stage, pose, hold, t0: t }; t += hold; return s; });
}
const TIMELINE = prayerTimeline();
export const PRAYER_TIME = TIMELINE.at(-1).t0 + TIMELINE.at(-1).hold;

/**
 * Where he is in his prayers `t` seconds in: the stage, the body's pose (easing from the last
 * one over the first 0.8 s of each), how far his mat is unrolled (0…1), and whether he's done.
 */
export function prayerAt(t) {
  if (t >= PRAYER_TIME) return { stage: 'done', pose: PRAYER_POSES.stand, mat: 0, done: true };
  let i = 0;
  while (i < TIMELINE.length - 1 && TIMELINE[i + 1].t0 <= t) i++;
  const cur = TIMELINE[i], prev = TIMELINE[Math.max(0, i - 1)];
  const into = Math.max(0, t - cur.t0), k = smooth(into / Math.min(0.8, cur.hold));
  const A = PRAYER_POSES[prev.pose], B = PRAYER_POSES[cur.pose], pose = {};
  for (const key of Object.keys(B)) pose[key] = A[key] + (B[key] - A[key]) * (i === 0 ? 1 : k);
  const mat = cur.stage === 'lay' ? smooth(into / cur.hold) : cur.stage === 'roll' ? 1 - smooth(into / cur.hold) : 1;
  return { stage: cur.stage, pose, mat, done: false };
}

/* ------------------------------------------------------------------ the van on the road */

/** The path moved `off` metres to the left of travel (UK: drive on the left). */
export function offsetPath(pts, off) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    out.push([pts[i][0] + dz * off, pts[i][1] - dx * off]);
  }
  return out;
}

/** Distances along a path: [0, d1, d1 + d2, …]. */
export function pathLengths(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}

/** The point `s` metres along a path (cum from pathLengths) and the direction it runs there. */
export function pointAlong(pts, cum, s) {
  const total = cum.at(-1);
  s = Math.max(0, Math.min(total, s));
  let i = 1;
  while (i < pts.length - 1 && cum[i] < s) i++;
  const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
  const len = cum[i] - cum[i - 1] || 1, t = (s - cum[i - 1]) / len;
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx: (bx - ax) / len, dz: (bz - az) / len };
}

/** How fast the van goes (m/s) with `left` metres to go: up to town speed, braking gently to a stop. */
export const vanSpeed = (left, top = 8, brake = 2.2) => Math.min(top, Math.max(1.2, Math.sqrt(2 * brake * Math.max(0, left))));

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
 * each way's shape. Null if b can't be reached. blocked(lane): true for a lane not to use.
 */
export function route(a, b, blocked = null) {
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
      if (blocked && blocked(lane)) continue;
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

/**
 * Caught by the park keeper: a showdown, the two of you, fists and feet (src/game/Showdown.js; your
 * kicks and punches are src/game/Brawl.js). He's tougher than you and blocks some of what comes at
 * him from in front, so stand and trade with him and you lose: step back out of his swings (he
 * winds up first, TELL) and hit him while he's off balance.
 */
export const SHOWDOWN = {
  ME: 100, // your health
  HIM: 200, // his
  HIT: { punch: 8, kick: 14 }, // what yours do to him
  HURT: { punch: 15, kick: 22 }, // what his do to you
  BLOCKED: 2, // a blocked hit still stings
  BLOCK: 0.5, // chance he blocks a hit from in front, when he isn't swinging or rocked
  TELL: 0.38, // s he winds up before a swing (on top of the strike's own windup)
  GAP: [0.5, 1.1], // s between his swings
  REACH: 1.45, // m: his swings land on you this close…
  CONE: 0.8, // …and this far either side of where he's facing (radians)
  STEP: 3.2, // m/s: he closes in on you
  RING: 7, // m: you can't get further than this from where it started
  STUN: 0.7, // s he's rocked after a hit that would floor someone
  STEADY: 2.2, // s after that before he can be rocked again (so you can't just keep him reeling)
  INTRO: 2.6, // s of cutscene before it starts (his close-up, then the camera round behind you, then FIGHT!)
};

/** Does his swing land on you: d metres away, `off` radians off where he's facing? */
export const swingLands = (d, off, S = SHOWDOWN) => d <= S.REACH && Math.abs(off) <= S.CONE;

/** What your hit does to him: blocked (a little) or the full hit. */
export const hitOnHim = (kind, blocked, S = SHOWDOWN) => (blocked ? S.BLOCKED : S.HIT[kind] || 0);
