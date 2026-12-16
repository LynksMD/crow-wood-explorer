import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WASH, pickCars, washPay, washSpots } from './jobs/carWashRules.js';
import { bonusTime } from './jobs/doors.js';
import { MONEY_EARN_PER_MIN } from '../../server/fairplay.js';

const cars = [];
for (let x = -150; x <= 150; x += 12) cars.push({ x, z: 8, rot: 0 }, { x, z: -8, rot: Math.PI });
const shop = { x: 0, z: 0 };
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

test('you wash both sides, the front and the back, stood just clear of it', () => {
  for (const rot of [0, 1, 2.5, -2]) {
    const s = washSpots({ x: 5, z: 7, rot }, { length: 4, width: 1.8 });
    assert.equal(s.length, 4);
    const far = s.map((q) => Math.hypot(q.x - 5, q.z - 7));
    assert.ok(Math.abs(far[0] - 1.45) < 1e-9 && Math.abs(far[1] - 2.55) < 1e-9 && Math.abs(far[2] - 1.45) < 1e-9 && Math.abs(far[3] - 2.55) < 1e-9);
    for (const q of s) assert.ok(Math.abs((q.x - 5) * q.nz - (q.z - 7) * q.nx) < 1e-9, 'straight out from the car');
  }
});

test('a round is four different cars you can get round, close to each other', () => {
  for (let s = 1; s < 60; s++) {
    const r = pickCars(cars, shop, (c) => c.x % 24 !== 0, rng(s * 7919));
    assert.equal(new Set(r).size, WASH.cars);
    assert.ok(r.every((c) => c.x % 24 !== 0));
    for (let i = 1; i < r.length; i++) assert.ok(Math.hypot(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z) <= WASH.next[1]);
    const t = bonusTime(r, shop, WASH);
    assert.ok(t > WASH.cars * 4 * WASH.scrub + 20 && t < 300, `${t} s`);
    assert.ok(washPay() <= (MONEY_EARN_PER_MIN * t) / 60); // (no more than the server believes)
  }
  assert.equal(pickCars(cars, shop, () => false, rng(3)), null);
  assert.equal(pickCars(cars.slice(0, 2), shop, () => true, rng(3)), null);
});
