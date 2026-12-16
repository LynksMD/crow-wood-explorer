import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { floorsFromRidge, applyLidarHeights, fitPitchedRoof, lidarTree } from './lidar.js';
import { SPECIES } from './trees/species.js';

test('storeys from the measured ridge', () => {
  assert.equal(floorsFromRidge(5.2, false), 1); // bungalow
  assert.equal(floorsFromRidge(7.6, false), 2); // semi
  assert.equal(floorsFromRidge(10.4, false), 3); // flats
  assert.equal(floorsFromRidge(3.1, true), 1); // flat-roofed garage block
  assert.equal(floorsFromRidge(9.2, true), 3);
});

test('applyLidarHeights corrects guessed buildings and leaves hand-set ones', () => {
  const data = { buildings: { w1: [5.1, 4.2, 0], w2: [2.6, 2.5, 1], w3: [10.5, 9, 0], w4: [7.5, 6, 0, 1], w5: [2.5, 2.4, 1], w7: [15.2, 6.3, 0], w8: [12, 0.2, 0] } };
  const b = [
    { id: 'w1', kind: 'yes', area: 90, levels: 2, height: 5.4, tags: { building: 'yes' } },
    { id: 'w2', kind: 'yes', area: 18, levels: 2, height: 5.4, tags: { building: 'yes' } },
    { id: 'w3', kind: 'yes', area: 300, levels: 2, height: 5.8, tags: { building: 'yes' } },
    { id: 'w4', kind: 'yes', area: 300, levels: 3, height: 8.7, override: { levels: 3 }, tags: {} },
    { id: 'w5', kind: 'house', area: 40, levels: 2, height: 5.4, tags: { building: 'house' } },
    { id: 'w6', kind: 'yes', area: 80, levels: 2, height: 5.4, tags: {} },
    { id: 'w7', kind: 'church', area: 400, levels: 2, height: 10, tags: {} },
    { id: 'w8', kind: 'yes', area: 80, levels: 2, height: 5.4, tags: {} },
  ];
  assert.equal(applyLidarHeights(b, data), 6);
  assert.equal(b[6].lidar.ridge, 9.3); // the tower ignored: the nave's roof
  assert.equal(b[7].lidar, undefined); // open ground: left as guessed
  assert.equal(b[0].levels, 1); // a bungalow
  assert.equal(b[1].small, true); // a garage
  assert.equal(b[2].levels, 3);
  assert.equal(b[3].levels, 3); // hand-set: kept
  assert.ok(b[3].lidar);
  assert.equal(b[3].lidar.gable, true); // the survey shows a gabled roof
  assert.equal(b[0].lidar.gable, false);
  assert.equal(b[4].small, false); // tagged as a house: never shrunk to a garage
  assert.equal(b[4].flat, true);
  assert.equal(b[5].lidar, undefined); // no measurement
  assert.equal(applyLidarHeights(b, null), 0);
});

test('fitPitchedRoof lands the ridge on the measured height', () => {
  const f = fitPitchedRoof(7.6, 5.65, 7.5, 5.1);
  const ridge = f.H + Math.tan(f.pitch) * 3.75;
  assert.ok(Math.abs(ridge - 7.85) < 0.05, `ridge ${ridge}`);
  // a low ridge brings the eaves down, but not below the storey minimum
  const g = fitPitchedRoof(6.4, 5.65, 7.5, 5.1);
  assert.ok(g.H >= 5.1 && g.H < 5.65);
  assert.equal(fitPitchedRoof(0, 5, 7, 4), null);
});

test('lidarTree scales the chosen species to the measured height', () => {
  for (const setting of ['garden', 'street', 'park']) {
    for (const h of [3.5, 5, 8, 12, 18]) {
      for (const r of [0, 0.3, 0.6, 0.99]) {
        const t = lidarTree(setting, h, r, () => 'oak');
        assert.ok(SPECIES[t.species], `${setting} ${h} ${r} → ${t.species}`);
        assert.ok(t.scale >= 0.4 && t.scale <= 1.7);
      }
    }
  }
});

test('the bundled lidar.json is well formed', () => {
  const d = JSON.parse(readFileSync(new URL('../../public/data/lidar.json', import.meta.url), 'utf8'));
  assert.ok(Object.keys(d.buildings).length > 1500);
  assert.ok(d.trees.length > 1000);
  for (const [id, row] of Object.entries(d.buildings)) {
    assert.match(id, /^[wr]\d+$/);
    assert.ok(row.length === 3 || (row.length === 4 && row[3] === 1 && row[2] === 0), `${id} ${row}`);
  }
  // clearly gabled houses: a few dozen to a couple of hundred (most roofs stay a guess)
  const gables = Object.values(d.buildings).filter((r) => r[3] === 1).length;
  assert.ok(gables > 40 && gables < 300, `${gables} gables`);
  for (const t of d.trees) {
    assert.ok(Math.abs(t[0] - 53.3776) < 0.02 && Math.abs(t[1] + 2.715) < 0.02);
    assert.ok(t[2] >= 3 && t[2] < 45 && t[3] > 0);
  }
});
