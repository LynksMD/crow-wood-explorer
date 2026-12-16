/**
 * Washing cars: which cars, where you stand to wash them, how long you get for the bonus, and what it
 * pays (tested in carwash.test.mjs; no three.js). Change the numbers in WASH and the rest follows.
 */
export const WASH = {
  cars: 4, // on a round
  perCar: 60, // pence each, once it's done all round
  bonus: 80, // pence on top for the lot in good time
  first: [15, 130], // m from the shop to the first car
  next: [6, 60], // m from one to the next
  away: 200, // m: never further from the shop than this
  reach: 1.3, // m from where you stand to wash a side
  notice: 8, // m: going by this close on wheels, you're told it's on foot only
  scrub: 1.2, // s a side takes
  pace: 3.4, // m/s: the bonus time is the way round at this speed (a jog)…
  each: 18, // …and this many seconds a car
};

/** The most a round pays. */
export const washPay = (rules = WASH) => rules.cars * rules.perCar + rules.bonus;

/** Where you stand to wash a parked car { x, z, rot }: its two sides, its front and its back. */
export function washSpots(car, { length, width }) {
  const fx = -Math.sin(car.rot), fz = -Math.cos(car.rot), rx = -fz, rz = fx;
  const at = (a, b) => ({ x: car.x + fx * a + rx * b, z: car.z + fz * a + rz * b, nx: Math.sign(a) * fx + Math.sign(b) * rx, nz: Math.sign(a) * fz + Math.sign(b) * rz });
  const l = length / 2 + 0.55, w = width / 2 + 0.55;
  return [at(0, w), at(l, 0), at(0, -w), at(-l, 0)];
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Cars to wash from this shop, nearest-ish first, or null if there aren't enough. ok(car): can you get round it? */
export function pickCars(cars, from, ok = () => true, rand = Math.random, rules = WASH) {
  const near = cars.filter((c) => dist(c, from) < rules.away);
  const tried = new Map(); // (checking a car's the slow bit: once each, and only if it's picked)
  const good = (c) => { if (!tried.has(c)) tried.set(c, ok(c)); return tried.get(c); };
  const pick = (list, n) => {
    while (list.length) {
      const i = Math.floor(rand() * Math.min(list.length, n)), [c] = list.splice(i, 1);
      if (good(c)) return c;
    }
    return null;
  };
  for (let tries = 0; tries < 12; tries++) {
    const one = pick(near.filter((c) => dist(c, from) >= rules.first[0] && dist(c, from) <= rules.first[1]), Infinity);
    if (!one) return null;
    const round = [one];
    while (round.length < rules.cars) {
      const last = round.at(-1);
      const c = pick(near.filter((d) => !round.includes(d) && dist(d, last) >= rules.next[0] && dist(d, last) <= rules.next[1]).sort((a, b) => dist(a, last) - dist(b, last)), 5);
      if (!c) break;
      round.push(c);
    }
    if (round.length === rules.cars) return round;
  }
  return null;
}
