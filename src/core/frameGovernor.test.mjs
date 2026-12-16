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
  // frame time grows with pixel count: 1.75 → ~23 ms, 1.625 → ~19.8 ms, 1.5 → ~16.9 ms
  const cost = (s) => 7.5 * s * s;
  const g = new FrameGovernor({ min: 1, max: 1.75 });
  const d = run(g, cost, 600);
  const changes = d.filter((x) => x.scale);
  // a few steps to settle, then rare probes upwards (at 60 fps it can't see headroom) with
  // exponential back-off: 30, 60, 120, 240 s
  assert.ok(changes.length <= 12, `too many changes: ${changes.map((x) => x.scale).join(' ')}`);
  assert.ok(g.scale <= 1.5 && g.scale >= 1.375, `settled at ${g.scale}`);
});

test('vsync: a window of mixed 16.7 / 33.3 ms frames counts as slow', () => {
  // median 16.7 ms but only ~45 fps: every third frame missed the refresh
  const g = new FrameGovernor({ min: 1, max: 1.75 });
  let i = 0;
  run(g, () => (++i % 3 === 0 ? 33.3 : 16.7), 10);
  assert.ok(g.scale < 1.75, `still at ${g.scale}`);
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

test('56 fps is not good enough: steps down until frames are on time', () => {
  // a real window that misses 60 by a little delivers steady ~18 ms intervals, not 16.7/33.3
  const g = new FrameGovernor({ min: 0.6, max: 1.75 });
  const cost = (s) => (s > 1.6 ? 17.9 : 16.7);
  run(g, cost, 30);
  assert.ok(g.scale <= 1.625 && g.scale >= 1.5, `stepped down to ${g.scale}`);
});

test('a true 60 with rAF timing jitter holds the top resolution', () => {
  const g = new FrameGovernor({ min: 0.6, max: 1.75 });
  let i = 0;
  const d = run(g, () => [15.2, 18.1, 16.4, 16.98][i++ % 4], 60); // mean 16.67
  assert.deepEqual(d, []);
  assert.equal(g.scale, 1.75);
});

test('a jump in the view (hold) is not judged: its transient slow frames change nothing', () => {
  const g = new FrameGovernor({ min: 1.05, max: 1.75 });
  run(g, 16.7, 10); // settled at the top
  g.hold();
  // ~3 s of slow frames while the new area streams in, then back to normal
  const d = run(g, 21, 2.9);
  run(g, 16.7, 10, d);
  assert.deepEqual(d, []);
  assert.equal(g.scale, 1.75);
});

test('a slowdown that outlasts the hold is still caught', () => {
  const g = new FrameGovernor({ min: 1.05, max: 1.75 });
  run(g, 16.7, 10);
  g.hold();
  const d = run(g, 21, 8);
  assert.ok(d.length > 0 && g.scale < 1.75, JSON.stringify(d));
});

test('a 120 fps target finds the scale that holds 120, without oscillating', () => {
  // GPU-bound: frame time grows with pixel count; 1.0 → 14 ms, 0.75 → 7.9 ms
  const cost = (s) => 14 * s * s;
  const g = new FrameGovernor({ min: 0.5, max: 1, targetMs: 1000 / 120 });
  const d = run(g, cost, 600);
  assert.ok(cost(g.scale) <= (1000 / 120) * 1.04, `settled at ${g.scale} (${cost(g.scale).toFixed(1)} ms)`);
  assert.ok(g.scale >= 0.625, `not lower than needed: ${g.scale}`);
  assert.ok(d.filter((x) => x.scale).length < 14, `few changes: ${d.length}`);
});

test('setTarget: switching 60 → 120 Hz steps down from a scale that only held 60', () => {
  const cost = (s) => 14 * s * s;
  const g = new FrameGovernor({ min: 0.5, max: 1 });
  run(g, cost, 60);
  assert.equal(g.scale, 1); // 14 ms holds 60
  g.setTarget(1000 / 120);
  run(g, cost, 120);
  assert.ok(g.scale < 1 && cost(g.scale) <= (1000 / 120) * 1.04, `scale ${g.scale}`);
});
