import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEAFLETS, leafletPay } from './jobs/leafletRules.js';
import { bonusTime, inReach, pickRound } from './jobs/doors.js';
import { MONEY_EARN_PER_MIN } from '../../server/fairplay.js';

// front doors every 6 m down both sides of a street, the chippy at the origin
const doors = [];
for (let x = -150; x <= 150; x += 6) doors.push({ x, z: 9, nx: 0, nz: -1 }, { x, z: -9, nx: 0, nz: 1 });
const chippy = { x: 0, z: 0 };
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

test('a round of leaflets is a dozen different doors, each a short walk from the last', () => {
  for (let s = 1; s < 60; s++) {
    const r = pickRound(doors, chippy, LEAFLETS, rng(s * 7919));
    assert.equal(new Set(r).size, LEAFLETS.houses);
    for (let i = 1; i < r.length; i++) assert.ok(Math.hypot(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z) <= LEAFLETS.next[1]);
    // the bonus is there to be had, and the wages aren't more than the server believes (server/fairplay.js)
    const t = bonusTime(r, chippy, LEAFLETS);
    assert.ok(t >= 60 && t < 420, `${t} s`);
    assert.ok(leafletPay() <= (MONEY_EARN_PER_MIN * t) / 60);
  }
});

test('you post it at the door, not from the pavement', () => {
  const [d] = doors;
  assert.equal(inReach([d], d.x, d.z - 1, LEAFLETS.reach), d);
  assert.equal(inReach([d], d.x, d.z - 5, LEAFLETS.reach), null);
});
