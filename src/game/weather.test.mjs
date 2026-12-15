import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShowers, rainAt, overcastAt, stepWetness, seedFrom, SHOWER } from '../world/weatherState.js';

test('showers are seeded, sorted, apart, and start after a dry spell', () => {
  const a = makeShowers(seedFrom('2026-12-14')), b = makeShowers(seedFrom('2026-12-14')), c = makeShowers(seedFrom('2026-12-15'));
  assert.deepEqual(a, b, 'same seed, same weather');
  assert.notDeepEqual(a, c);
  assert.ok(a[0].start >= SHOWER.firstDry[0]);
  for (let i = 0; i < a.length; i++) {
    assert.ok(a[i].end > a[i].start);
    assert.ok(a[i].peak >= SHOWER.peak[0] && a[i].peak <= SHOWER.peak[1]);
    if (i) assert.ok(a[i].start - a[i - 1].end >= SHOWER.dry[0], 'a dry spell between showers');
  }
  assert.ok(a.length > 20, 'four hours of weather');
});

test('rain ramps in and out smoothly, and is 0 between showers', () => {
  const sh = [{ start: 100, end: 200, peak: 1 }, { start: 400, end: 460, peak: 0.5 }];
  assert.equal(rainAt(sh, 50), 0);
  assert.equal(rainAt(sh, 100), 0);
  assert.equal(rainAt(sh, 250), 0);
  assert.ok(rainAt(sh, 150) > 0.5);
  assert.ok(rainAt(sh, 430) <= 0.5);
  let prev = 0;
  for (let t = 90; t < 210; t += 1 / 30) {
    const r = rainAt(sh, t);
    assert.ok(r >= 0 && r <= 1);
    assert.ok(Math.abs(r - prev) < 0.01, `no jumps at ${t.toFixed(2)}`);
    prev = r;
  }
});

test('cloud builds before the rain and clears after it', () => {
  const sh = [{ start: 100, end: 200, peak: 1 }];
  assert.equal(overcastAt(sh, 10), 0);
  assert.ok(overcastAt(sh, 80) > 0 && rainAt(sh, 80) === 0, 'cloud first');
  assert.ok(overcastAt(sh, 150) > 0.9);
  assert.ok(overcastAt(sh, 230) > 0 && rainAt(sh, 230) === 0, 'lingers');
  assert.equal(overcastAt(sh, 200 + SHOWER.cloudLag + 1), 0);
});

test('wetness soaks in quickly and dries slowly', () => {
  let w = 0, t = 0;
  while (w < 1 && t < 600) { w = stepWetness(w, 1, 1 / 30); t += 1 / 30; }
  assert.ok(t < 40, `soaked in ${t.toFixed(1)} s`);
  let d = 0;
  while (w > 0 && d < 1000) { w = stepWetness(w, 0, 1 / 30); d += 1 / 30; }
  assert.ok(d > 180 && d < 300, `dried in ${d.toFixed(0)} s`);
  assert.equal(stepWetness(0, 0, 10), 0);
  assert.equal(stepWetness(1, 1, 10), 1);
});
