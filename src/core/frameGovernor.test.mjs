import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameGovernor } from './frameGovernor.js';

/** Runs `seconds` of frames at `ms` each; returns every decision made. */
function run(g, ms, seconds, decisions = []) {
  const n = Math.round((seconds * 1000) / (typeof ms === 'function' ? 16 : ms));
  for (let i = 0; i < n; i++) {
    const d = g.sample(typeof ms === 'function' ? ms(g.scale) : ms);
    if (d) decisions.push(d);
  }
  return decisions;
}

test('holds the top resolution while frames are fast', () => {
  const g = new FrameGovernor({ min: 1.25, max: 1.75 });
  assert.deepEqual(run(g, 16.7, 30), []);
  assert.equal(g.scale, 1.75);
});

test('single hitches never change the resolution', () => {
  const g = new FrameGovernor({ min: 1.25, max: 1.75 });
  let i = 0;
  const d = run(g, () => (++i % 40 === 0 ? 120 : 16.7), 30);
  assert.deepEqual(d, []);
});

test('steps down when slow, stops at the floor, then asks for a lower level', () => {
  const g = new FrameGovernor({ min: 1.25, max: 1.75 });
  const d = run(g, 45, 30);
  assert.equal(g.scale, 1.25);
  assert.ok(d.some((x) => x.level === -1), 'asks for a lower quality level');
  assert.ok(d.filter((x) => x.scale).every((x) => x.scale >= 1.25));
});

test('finds a stable scale without oscillating', () => {
  // frame time grows with pixel count: 1.75 → ~30 ms, 1.5 → ~22 ms, 1.375 → ~18.6 ms
  const cost = (s) => 9.8 * s * s;
  const g = new FrameGovernor({ min: 1, max: 1.75 });
  const d = run(g, cost, 600);
  const changes = d.filter((x) => x.scale);
  // a few steps to settle, then at most a rare probe upwards with exponential back-off
  assert.ok(changes.length <= 10, `too many changes: ${changes.map((x) => x.scale).join(' ')}`);
  assert.ok(g.scale <= 1.5 && g.scale >= 1.25, `settled at ${g.scale}`);
});

test('climbs back up when there is headroom again', () => {
  const g = new FrameGovernor({ min: 1, max: 1.75 });
  run(g, 40, 10); // heavy scene
  const low = g.scale;
  assert.ok(low < 1.75);
  run(g, 9, 60); // light scene, lots of headroom
  assert.equal(g.scale, 1.75);
});

test('new bounds reset to the new top resolution', () => {
  const g = new FrameGovernor({ min: 1.25, max: 1.75 });
  run(g, 40, 10);
  g.setBounds(1, 1.25);
  assert.equal(g.scale, 1.25);
});
