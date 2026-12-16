import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ConfettiFx } from './confettiFx.js';

const world = { heightAt: () => 0 };
const goal = { x: 0, z: 0, dx: 1, dz: 0, nx: 0, nz: 1, half: 1.5, height: 2 };

test('goal confetti pops up over the goal, falls onto the pitch side and is gone in a few seconds', () => {
  const scene = new THREE.Scene();
  const fx = new ConfettiFx(scene, world);
  assert.equal(fx.mesh.visible, false, 'nothing drawn when idle');
  fx.goal(goal);
  fx.update(1 / 60);
  assert.equal(fx.mesh.visible, true);
  assert.ok(fx.mesh.count > 30 && fx.mesh.count <= 120);
  let top = 0;
  for (let t = 0; t < 0.6; t += 1 / 60) { fx.update(1 / 60); for (const q of fx.parts) top = Math.max(top, q.p.y); }
  assert.ok(top > 2.4 && top < 4, `rises a little above the crossbar (${top.toFixed(2)} m)`);
  for (let t = 0; t < 1.2; t += 1 / 60) fx.update(1 / 60);
  // still in the air or settling, in front of the goal (pitch side), not behind it
  const zs = fx.parts.map((q) => q.p.z);
  assert.ok(zs.reduce((a, b) => a + b, 0) / zs.length > 0, 'drifts out over the pitch');
  for (let t = 0; t < 4; t += 1 / 60) fx.update(1 / 60);
  assert.equal(fx.parts.length, 0);
  assert.equal(fx.mesh.visible, false, 'hidden again once it has all gone');
  assert.equal(fx.free.length, 120, 'every piece back in the pool');
});

test('a second goal straight after reuses the pool without growing', () => {
  const fx = new ConfettiFx(new THREE.Scene(), world);
  for (let i = 0; i < 4; i++) { fx.goal(goal); fx.update(0.1); }
  assert.ok(fx.parts.length <= 120);
  assert.equal(fx.parts.length + fx.free.length, 120);
});
