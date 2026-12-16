/**
 * The paper round's rules: which houses, how long you get for the bonus, and what it pays (tested in
 * jobs.test.mjs; no three.js). Change the numbers in PAPER and the rest follows.
 */
export const PAPER = {
  papers: 8, // houses on a round
  perPaper: 20, // pence each, as it lands
  bonus: 90, // pence on top for the whole round in good time
  first: [35, 150], // m from the shop to the first house
  next: [14, 75], // m from one to the next
  away: 260, // m: never further from the shop than this
  reach: 11, // m from a front door that you can throw a paper to it
  bike: 80, // m: a shop only has a round if there's a pedal bike kept this near it
  pace: 5.5, // m/s: the bonus time is the way round at this speed (a pedal bike does 11.5 flat out)…
  each: 3, // …and this many seconds a house
};

const HOUSES = new Set(['house', 'semidetached_house', 'detached', 'terrace', 'residential', 'yes', 'bungalow']);

/**
 * Every front door, from the buildings' fronts (src/world/buildings.js): { x, z } is the doorstep,
 * { nx, nz } out from the house. ok(x, z): leaves out doors you couldn't get to.
 */
export function frontDoors(buildings, ok = () => true) {
  const out = [];
  for (const b of buildings) {
    const f = b.front;
    if (b.style !== 'house' || !HOUSES.has(b.kind) || !f?.doors?.length || b.override?.flats || b.area < 30) continue;
    for (const t of f.doors) {
      const k = t / f.len, x = f.ax + (f.bx - f.ax) * k + f.nx * 0.7, z = f.az + (f.bz - f.az) * k + f.nz * 0.7;
      if (ok(x, z, f.nx, f.nz)) out.push({ x, z, nx: f.nx, nz: f.nz });
    }
  }
  return out;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** A round from the shop: doors in an order that makes sense to ride, or null if there aren't enough near it. */
export function pickRound(doors, from, rand = Math.random, rules = PAPER) {
  const near = doors.filter((d) => dist(d, from) < rules.away);
  for (let tries = 0; tries < 60; tries++) {
    const starts = near.filter((d) => dist(d, from) >= rules.first[0] && dist(d, from) <= rules.first[1]);
    if (!starts.length) return null;
    const round = [starts[Math.floor(rand() * starts.length)]];
    while (round.length < rules.papers) {
      const last = round.at(-1);
      const next = near.filter((d) => dist(d, last) >= rules.next[0] && dist(d, last) <= rules.next[1] && round.every((r) => dist(r, d) >= rules.next[0]));
      if (!next.length) break;
      // (mostly the nearer ones, so it goes along a street instead of back and forth)
      next.sort((a, b) => dist(a, last) - dist(b, last));
      round.push(next[Math.floor(rand() ** 2 * Math.min(next.length, 8))]);
    }
    if (round.length === rules.papers) return round;
  }
  return null;
}

/** Seconds to do it in for the bonus. */
export function bonusTime(round, from, rules = PAPER) {
  let way = dist(from, round[0]);
  for (let i = 1; i < round.length; i++) way += dist(round[i], round[i - 1]);
  return Math.ceil(((way * 1.3) / rules.pace + round.length * rules.each) / 5) * 5; // (1.3: streets aren't straight lines)
}

/** The most a round pays. */
export const roundPay = (rules = PAPER) => rules.papers * rules.perPaper + rules.bonus;

/** The house you can throw to from (x, z): in reach and not from round the back. The nearest one, or null. */
export function inReach(left, x, z, rules = PAPER) {
  let best = null, bd = rules.reach;
  for (const d of left) {
    const r = Math.hypot(d.x - x, d.z - z);
    if (r < bd && (x - d.x) * d.nx + (z - d.z) * d.nz > -0.5) { bd = r; best = d; }
  }
  return best;
}
