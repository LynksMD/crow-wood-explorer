import { PAPER } from '../src/game/jobs/paperRules.js';
import { LEAFLETS } from '../src/game/jobs/leafletRules.js';
import { WASH } from '../src/game/jobs/carWashRules.js';
import { bonusTime } from '../src/game/jobs/doors.js';
import { VEHICLE_TYPES } from '../src/game/vehicleSim.js';
import { pedalIds } from '../src/game/bikes/types.js';
import { ROOM_EXIT_RANGE, MAP_LIMIT } from '../shared/protocol.js';
import config from '../location.config.json' with { type: 'json' };
import jobSpots from '../shared/jobSpots.json' with { type: 'json' };

/**
 * Wages the server saw earned (Room.onJob). Online, money is only what the server watched you earn, the
 * way a swing-jump record needs it to have seen you on a swing (server/fairplay.js witnessed). The jobs
 * (src/game/jobs) are the only way to earn it, so the lobby watches you do them:
 *
 *  - start: you took the job at the counter. You must be inside the right kind of place (a shop for the
 *    paper round and the car washing, a takeaway for leaflets: the server saw you go in), the job's from
 *    that door, and its stops (the doors or cars, in the order your game picked them) keep to the job's
 *    rules (src/game/jobs/*Rules.js: how many, how far from the door and from each other).
 *  - do: a paper thrown, a menu posted, a car washed (each stop's index). Paid there and then, the job's own
 *    pay for one, if the server saw you there: within reach of it (plus a little for the lag) in the last few
 *    position updates, on a push bike for papers or on foot for the others, and each stop once. And no sooner
 *    than you could have got there: from where it saw you at the last one (or coming out of the door), at a
 *    push bike's top speed or a sprint, plus a car's four sides of scrubbing.
 *  - done: the round's over. The bonus is paid if your game says you were quick, every stop was done, the
 *    server's own clock agrees (the bonus time from the same stops, less time spent indoors, with some slack
 *    for menus your game pauses for) and you didn't travel on the map meanwhile.
 *  - end: packed in. You keep what was paid.
 *
 * Nothing your game says about money counts: the amounts come from the rules, never from the message, so a
 * job can't pay more than it says, and can't be done faster than you can get round it. And only real stops
 * pay: the server has no map, but it has a list of every front door and parked car the game's jobs can use
 * (shared/jobSpots.json, written from the game by tools/perf/jobspots.mjs), so a round of made-up doors
 * bunched up where you could throw at them all from one spot earns nothing. A stop that isn't on it (the
 * map's changed since the list was made) just isn't paid, and nor is that round's bonus.
 */
export const JOBS = {
  paper: { rules: PAPER, count: PAPER.houses, per: PAPER.perPaper, bonus: PAPER.bonus, at: 'shop', reach: PAPER.reach, speed: 14, on: 'pedal', apart: true, work: 0, spots: 'doors' },
  leaflets: { rules: LEAFLETS, count: LEAFLETS.houses, per: LEAFLETS.perLeaflet, bonus: LEAFLETS.bonus, at: 'takeaway', reach: LEAFLETS.reach, speed: 11, on: 'foot', apart: true, work: 0, spots: 'doors' },
  // (a car's stop is its middle: you scrub it from a step off each side, and the biggest is a van)
  wash: { rules: WASH, count: WASH.cars, per: WASH.perCar, bonus: WASH.bonus, at: 'shop', reach: VEHICLE_TYPES.van.length / 2 + 0.55 + WASH.reach, speed: 11, on: 'foot', apart: false, work: 4 * WASH.scrub, spots: 'cars' },
};
// speed: m/s, the fastest anyone gets between stops (a push bike's 11.5 flat out; a sprint's 8.5, a fast character's ~10)

export const SLACK = {
  reach: 3, // m: where the server last saw you is a few frames behind your game
  lag: 0.5, // s: a message held up by the network makes the next stop look that much quicker
  trail: 2500, // ms of position updates a delivery is checked against
  work: 0.75, // of a car's scrubbing time, at least
  bonus: 1.25, // × the bonus time, plus…
  bonusAdd: 20, // …s: your game's clock stops while a menu's open, the server's doesn't
  every: 2000, // ms between starts
  life: 3600000, // ms: a job not finished in an hour is dropped
};

/** The push bikes' vehicle ids (location.config.json "bikes"): papers are thrown from one of these. */
export const PEDAL = pedalIds(config);

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** How near a stop must be to one on the list (m): the list is to the nearest 10 cm. */
export const SPOT_NEAR = 1;
const CELL = 8;

/** Front doors and parked cars ({ doors, cars }: flat [x, z, …] lists) as a lookup by place. */
export function spotIndex({ doors = [], cars = [] } = {}) {
  const grid = (flat) => {
    const g = new Map();
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const k = `${Math.floor(flat[i] / CELL)},${Math.floor(flat[i + 1] / CELL)}`;
      if (!g.has(k)) g.set(k, []);
      g.get(k).push({ x: flat[i], z: flat[i + 1] });
    }
    return g;
  };
  return { doors: grid(doors), cars: grid(cars) };
}

let SPOTS = spotIndex(jobSpots);
/** Swaps the list (tests: a made-up street). */
export function useSpots(spots) { SPOTS = spotIndex(spots); }

/** Is there a front door (`doors`) or a parked car (`cars`) at this stop? */
export function realSpot(kind, s) {
  const g = SPOTS[kind], cx = Math.floor(s.x / CELL), cz = Math.floor(s.z / CELL);
  for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
    for (const q of g.get(`${i},${j}`) || []) if (dist(q, s) <= SPOT_NEAR) return true;
  }
  return false;
}
const point = (v) => (Array.isArray(v) && v.length >= 2 && v.slice(0, 2).every((n) => Number.isFinite(n) && Math.abs(n) <= MAP_LIMIT) ? { x: v[0], z: v[1] } : null);
const TOL = 0.05; // m (positions come rounded to the centimetre)

/** Do these stops (in the order the game picked them) keep to the job's rules (doors.js pickRound, carWashRules.js pickCars)? */
export function fairRoute(stops, from, job) {
  const { rules, count, apart } = job;
  if (stops.length !== count) return false;
  const d0 = dist(stops[0], from);
  if (d0 < rules.first[0] - TOL || d0 > rules.first[1] + TOL) return false;
  for (let i = 0; i < stops.length; i++) {
    if (dist(stops[i], from) >= rules.away + TOL) return false;
    if (i) {
      const d = dist(stops[i], stops[i - 1]);
      if (d < rules.next[0] - TOL || d > rules.next[1] + TOL) return false;
    }
    for (let j = 0; j < i; j++) if (dist(stops[i], stops[j]) < (apart ? rules.next[0] - TOL : 1)) return false;
  }
  return true;
}

/**
 * A job taken at the counter, or null if it can't have been. `msg`: { k, from: [x, z], at: [[x, z], …] };
 * `space`: the building the server has them in ('shop:…'), `door`: where it saw them go in ([x, y, z]).
 */
export function startJob(msg, { space, door, now }) {
  const kind = typeof msg?.k === 'string' && Object.hasOwn(JOBS, msg.k) ? msg.k : null;
  const job = kind && JOBS[kind];
  if (!job || typeof space !== 'string' || space.split(':')[0] !== job.at || !door) return null;
  const from = point(msg.from);
  if (!from || Math.hypot(from.x - door[0], from.z - door[2]) > ROOM_EXIT_RANGE) return null;
  if (!Array.isArray(msg.at) || msg.at.length !== job.count) return null;
  const stops = msg.at.map(point);
  if (stops.some((s) => !s) || !fairRoute(stops, from, job)) return null;
  return {
    kind, from, stops, done: stops.map(() => false), real: stops.map((q) => realSpot(job.spots, q)), at: now,
    clock: job.on === 'pedal' ? null : now, // (the paper round's clock starts when you're on a bike, as in your game)
    last: { ...from, t: now }, trail: [], indoors: 0, inAt: now, travelled: false, paid: 0, // (inAt: still in the shop)
  };
}

/** Is a player, as the server last saw them, doing the job the right way (on a push bike, or on foot)? */
export function rightWay(kind, p) {
  return JOBS[kind].on === 'pedal' ? p.m === 'car' && PEDAL.has(p.v) && !p.seat : p.m === 'walk';
}

/** Each position update the server takes from them while they're on a job. */
export function seen(job, p, t) {
  const ok = rightWay(job.kind, p);
  if (ok && job.clock === null) { job.clock = t; job.indoors = 0; } // (time indoors before that wasn't on the clock either)
  job.trail.push({ t, x: p.p[0], z: p.p[2], ok });
  while (job.trail.length > 64 || (job.trail.length && t - job.trail[0].t > SLACK.trail)) job.trail.shift();
}

/**
 * They went in somewhere (true) or came out (false): the time inside doesn't count against the bonus. Coming
 * out of the shop with nothing done yet, the way to the first stop is timed from then (not from the counter).
 */
export function indoors(job, inside, t) {
  if (inside && job.inAt === null) job.inAt = t;
  if (!inside && job.inAt !== null) {
    job.indoors += t - job.inAt;
    job.inAt = null;
    if (!job.done.some(Boolean)) job.last = { ...job.from, t };
  }
  job.trail.length = 0;
}

/** Map travel: no bonus (once the clock's running, as in your game), and nowhere they were counts any more. */
export function travelled(job) {
  if (job.clock !== null) job.travelled = true;
  job.trail.length = 0;
}

/** A stop done (`i`, its index). Returns the pence it pays, or 0 if the server didn't see it done. */
export function deliver(job, i, t) {
  const rules = JOBS[job.kind];
  if (!Number.isInteger(i) || i < 0 || i >= job.stops.length || job.done[i] || !job.real[i] || t - job.at > SLACK.life) return 0;
  const stop = job.stops[i];
  // they were there, the right way, a moment ago (where: the closest the server saw them)
  let at = null;
  for (const e of job.trail) if (e.ok && t - e.t <= SLACK.trail && dist(e, stop) <= rules.reach + SLACK.reach && (!at || dist(e, stop) < dist(at, stop))) at = e;
  if (!at) return 0;
  // and they couldn't have got there quicker from where it saw them at the last one (or the door)
  if ((t - job.last.t) / 1000 < dist(job.last, at) / rules.speed - SLACK.lag + rules.work * SLACK.work) return 0;
  job.done[i] = true;
  job.last = { x: at.x, z: at.z, t };
  job.paid += rules.per;
  return rules.per;
}

/** The round's over (`quick`: their game says it was). Returns the bonus it pays, or 0. */
export function finish(job, quick, t) {
  const rules = JOBS[job.kind];
  if (!quick || job.travelled || job.clock === null || !job.done.every(Boolean) || t - job.at > SLACK.life) return 0;
  const inside = job.indoors + (job.inAt !== null ? t - job.inAt : 0);
  const took = (job.last.t - job.clock - inside) / 1000; // (to the last stop: the paper's flight and the like aren't on the clock)
  return took <= bonusTime(job.stops, job.from, rules.rules) * SLACK.bonus + SLACK.bonusAdd ? rules.bonus : 0;
}
