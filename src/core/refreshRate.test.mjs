import test from 'node:test';
import assert from 'node:assert/strict';
import { snapRate, estimateRate, RefreshTracker } from './refreshRate.js';

test('snaps to common display rates', () => {
  assert.equal(snapRate(59.94), 60);
  assert.equal(snapRate(119.2), 120);
  assert.equal(snapRate(143), 144);
  assert.equal(snapRate(0), 60);
  assert.equal(snapRate(NaN), 60);
});

test('estimate ignores late frames', () => {
  const iv = [8.33, 8.34, 16.7, 8.33, 25, 8.33, 8.32, 16.6, 8.33, 8.34];
  assert.equal(estimateRate(iv), 120);
  assert.equal(estimateRate([16.7, 16.6, 33.4, 16.7, 16.7, 50, 16.7]), 60);
  assert.equal(estimateRate([16.7, 16.7]), null); // too few
});

test('tracker raises the rate on a run of fast frames, never lowers it', () => {
  const t = new RefreshTracker(60);
  let got = null;
  for (let i = 0; i < 40 && !got; i++) got = t.sample(8.33);
  assert.equal(got, 120);
  for (let i = 0; i < 200; i++) assert.equal(t.sample(33), null);
  assert.equal(t.hz, 120);
});

test('tracker ignores scattered fast frames', () => {
  const t = new RefreshTracker(60);
  for (let i = 0; i < 300; i++) assert.equal(t.sample(i % 3 === 0 ? 8 : 30), null);
  assert.equal(t.hz, 60);
});

test('vsync jitter on a 60 Hz screen never raises the rate, even over a long session', () => {
  const t = new RefreshTracker(60);
  // early/late pairs around 16.7 ms, plus the odd dropped frame
  for (let i = 0; i < 200000; i++) {
    const ms = i % 97 === 0 ? 33.3 : i % 2 ? 16.7 - (i % 7) * 0.6 : 16.7 + (i % 7) * 0.6;
    assert.equal(t.sample(ms), null);
  }
  assert.equal(t.hz, 60);
});

test('tracker finds 144 Hz', () => {
  const t = new RefreshTracker(60);
  let got = null;
  for (let i = 0; i < 40 && !got; i++) got = t.sample(6.94 + (i % 3) * 0.05);
  assert.equal(got, 144);
});
