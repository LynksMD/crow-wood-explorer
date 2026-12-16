import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAPER, roundPay } from './jobs/paperRules.js';
import { bonusTime, frontDoors, inReach, pickRound } from './jobs/doors.js';
import { STOCK } from './interiors/stock.js';

// a street of 3-home terraces either side of a road along x, the shop at the origin
const terrace = (x, side) => ({
  style: 'house', kind: 'terrace', area: 120, rings: [],
  front: side > 0 ? { ax: x, az: 10, bx: x + 18, bz: 10, len: 18, nx: 0, nz: -1, doors: [3, 9, 15] } : { ax: x + 18, az: -10, bx: x, bz: -10, len: 18, nx: 0, nz: 1, doors: [3, 9, 15] },
});
const street = [];
for (let x = -220; x < 220; x += 22) street.push(terrace(x, 1), terrace(x, -1));
const doors = frontDoors(street);
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

test('doors are on the fronts of houses, a step out from the wall; nothing else has a letterbox', () => {
  assert.equal(doors.length, street.length * 3);
  assert.deepEqual(frontDoors([terrace(0, 1)])[0], { x: 3, z: 9.3, nx: 0, nz: -1 });
  assert.equal(frontDoors([{ ...terrace(0, 1), style: 'shop' }, { ...terrace(0, 1), kind: 'garage' }, { ...terrace(0, 1), override: { flats: true } }]).length, 0);
  assert.equal(frontDoors(street, () => false).length, 0);
});

test('a round is the right number of different houses, near the shop and each other', () => {
  for (let s = 1; s < 60; s++) {
    const r = pickRound(doors, { x: 0, z: 0 }, PAPER, rng(s * 7919));
    assert.equal(r.length, PAPER.houses);
    assert.equal(new Set(r).size, r.length);
    for (let i = 0; i < r.length; i++) {
      assert.ok(Math.hypot(r[i].x, r[i].z) < PAPER.away);
      if (i) assert.ok(Math.hypot(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z) <= PAPER.next[1]);
    }
    const t = bonusTime(r, { x: 0, z: 0 }, PAPER);
    assert.ok(t >= 45 && t < 300, `${t} s`);
  }
  assert.equal(pickRound(doors.slice(0, 4), { x: -200, z: 0 }, PAPER, rng(5)), null, 'not enough houses');
  assert.equal(pickRound([], { x: 0, z: 0 }, PAPER), null);
});

test('you can throw from the street or the path, not from too far off or round the back', () => {
  const [d] = frontDoors([terrace(0, 1)]);
  assert.equal(inReach([d], 3, 0, PAPER.reach), d);
  assert.equal(inReach([d], 3, d.z - PAPER.reach - 1, PAPER.reach), null);
  assert.equal(inReach([d], 3, 16, PAPER.reach), null);
  assert.equal(inReach([], 3, 0, PAPER.reach), null);
});

test('a round buys a few things, not the whole shop', () => {
  const prices = Object.values(STOCK.shop).flatMap((s) => s.items).filter((i) => !i.over18).map((i) => i.price);
  assert.ok(roundPay() >= Math.max(...prices.filter((p) => p < 250)) && roundPay() <= 400, `${roundPay()}p`);
});
