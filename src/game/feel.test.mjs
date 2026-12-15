import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decayTrauma, addTrauma, shakeAmount, wobble, decayPunch, zoomForPunch, strikeFeel, impactFeel, HitStop, TRAUMA_DECAY, Feel,
} from './feel.js';

test('trauma decays linearly in real time and reaches 0 within 1/decay seconds', () => {
  let t = 1;
  for (let i = 0; i < 60; i++) t = decayTrauma(t, 1 / 60);
  assert.ok(Math.abs(t - (1 - TRAUMA_DECAY)) < 1e-9 || t === 0);
  t = 1;
  let s = 0;
  while (t > 0 && s < 10) { t = decayTrauma(t, 1 / 60); s += 1 / 60; }
  assert.equal(t, 0);
  assert.ok(s <= 1 / TRAUMA_DECAY + 1 / 60 + 1e-9, `took ${s}s`);
  assert.equal(decayTrauma(0.5, -1), 0.5, 'negative dt does nothing');
});

test('trauma adds up and is capped at 1; shake is trauma squared', () => {
  assert.equal(addTrauma(0.7, 0.6), 1);
  assert.ok(Math.abs(addTrauma(0.2, 0.3) - 0.5) < 1e-12);
  assert.equal(addTrauma(0.4, -1), 0.4, 'negative amounts are ignored');
  assert.equal(shakeAmount(0.5), 0.25);
  assert.equal(shakeAmount(0), 0);
});

test('wobble is smooth and bounded', () => {
  let prev = wobble(0, 1);
  for (let t = 0; t < 20; t += 1 / 120) {
    const w = wobble(t, 1);
    assert.ok(Math.abs(w) <= 1);
    assert.ok(Math.abs(w - prev) < 0.05, 'no per-frame jumps');
    prev = w;
  }
});

test('FOV punch decays to exactly 0 and zoom widens the view', () => {
  let p = 3;
  for (let i = 0; i < 120; i++) p = decayPunch(p, 1 / 60);
  assert.equal(p, 0);
  assert.equal(zoomForPunch(58, 0), 1);
  const z = zoomForPunch(58, 3);
  assert.ok(z < 1 && z > 0.9, `zoom ${z}`);
  // same frustum as a camera with fov 61
  const r = Math.PI / 360;
  assert.ok(Math.abs(Math.tan(58 * r) / z - Math.tan(61 * r)) < 1e-12);
});

test('strike feel scales with strength; taps get no stop or punch', () => {
  const tap = strikeFeel(0.1), mid = strikeFeel(0.5), hard = strikeFeel(1);
  assert.equal(tap.stop, 0);
  assert.equal(tap.fov, 0);
  assert.ok(mid.trauma < hard.trauma && mid.stop < hard.stop && mid.fov < hard.fov);
  assert.ok(hard.stop <= 0.09, 'stop stays under ~90 ms');
  assert.ok(shakeAmount(hard.trauma) < 0.2, 'even the hardest strike is a small shake');
  assert.deepEqual(strikeFeel(5), strikeFeel(1), 'clamped');
});

test('impacts: frame hits stop the game, far ones do not move the camera', () => {
  const post = impactFeel('post', 14, 2);
  assert.ok(post.stop > 0 && post.trauma > 0);
  assert.equal(impactFeel('post', 14, 20).trauma, 0, 'no shake 20 m away');
  assert.ok(impactFeel('post', 14, 20).stop > 0, 'the freeze still sells the hit');
  assert.equal(impactFeel('ground', 3, 1).trauma, 0, 'a soft landing does nothing');
  assert.equal(impactFeel('ground', 20, 1).stop, 0, 'landings never stop the game');
});

test('overlapping hit-stops: the one that ends last wins, and they always end', () => {
  const h = new HitStop();
  h.start(0, 0.08);
  h.start(0.03, 0.04); // a second hit 30 ms later, shorter: doesn't cut the first one short
  assert.ok(h.active(0.075));
  assert.ok(!h.active(0.081));
  assert.equal(h.scale(0.2), 1, 'time scale is back to 1 after the longer stop');
  h.start(1, 10);
  assert.ok(!h.active(1.16), 'capped at 0.15 s');
  h.start(2, 0);
  assert.ok(!h.active(2), 'zero duration does nothing');
});

test('Feel in node: fire + applyCamera leave the camera at rest once trauma is spent', () => {
  const f = new Feel();
  const cam = {
    fov: 58, zoom: 1, moves: 0, proj: 0,
    translateX() { this.moves++; }, translateY() { this.moves++; }, rotateX() { this.moves++; }, rotateY() { this.moves++; }, rotateZ() { this.moves++; },
    updateProjectionMatrix() { this.proj++; },
  };
  f.fire({ trauma: 0.5, fov: 2 });
  f.applyCamera(cam); // first call: dt 0
  for (let i = 0; i < 40; i++) { f.last -= 0.05; f.applyCamera(cam); } // two seconds of 50 ms frames
  assert.equal(f.trauma, 0);
  assert.equal(f.punch, 0);
  assert.equal(cam.zoom, 1, 'zoom snaps back to exactly 1');
  const moves = cam.moves;
  f.applyCamera(cam);
  assert.equal(cam.moves, moves, 'at rest: no more camera writes');
});
