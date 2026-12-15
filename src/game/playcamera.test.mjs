// The follow camera on play equipment: hanging from the monkey bars with the camera behind you
// along the bars, it used to snap in to 0.6 m (inside your head), stopped by the equipment's own
// collision (a 0.35 m circle under the middle of the bars, the uprights at the ends).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CollisionWorld } from '../world/collision.js';
import { FollowCamera } from '../player/FollowCamera.js';

/** Monkey bars along x at the origin, as park.js builds them: the centre circle and four uprights. */
function bars({ see = true } = {}) {
  const col = new CollisionWorld();
  col.addCircle(0, 0, 0.35, 3).see = see;
  for (const x of [-2.05, 2.05]) for (const z of [-0.6, 0.6]) col.addCircle(x, z, 0.1, 2.0);
  return col;
}

/** Hang at x, going along the bars (dir ±1) for 3 s with the camera behind: where does it end up? */
function hang(col, x, dir) {
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 500);
  const follow = new FollowCamera(cam, { collision: col });
  const facing = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
  const player = {
    position: new THREE.Vector3(x, 0.1, 0), facing, speed: 1, velocity: new THREE.Vector3(dir * 0.95, 0, 0),
    character: { opacity: 1, setOpacity(o) { this.opacity = o; } },
  };
  follow.yaw = follow.goalYaw = facing;
  const input = { consume: () => ({ dx: 0, dy: 0, zoom: 0 }), keyOrbit: 0, move: { x: 0, y: 1 } };
  for (let i = 0; i < 180; i++) follow.update(1 / 60, player, input);
  return { dist: follow.currentDistance, head: cam.position.distanceTo(new THREE.Vector3(x, 1.7, 0)), opacity: player.character.opacity };
}

test('hanging anywhere along the monkey bars, the camera stays well back from you', () => {
  const col = bars();
  for (const x of [-1.6, -0.8, 0, 0.8, 1.6]) for (const dir of [1, -1]) {
    const r = hang(col, x, dir);
    assert.ok(r.dist > 5, `x=${x} dir=${dir}: camera pulled in to ${r.dist.toFixed(2)} m`);
    assert.equal(r.opacity, 1, 'and you stay fully visible');
  }
});

test('(the regression: with the centre circle blocking the camera, it would end up in your head)', () => {
  const col = bars({ see: false });
  const r = hang(col, 0.8, 1); // past the middle, the camera's line back crosses the centre circle
  assert.ok(r.dist < 1.5, `expected the old snap-in, got ${r.dist.toFixed(2)} m`);
});

test('a real obstacle (a tree trunk) still pulls the camera in, and you fade when it is that close', () => {
  const col = new CollisionWorld();
  col.addCircle(2.2, 0, 0.4, 6); // behind you
  const r = hang(col, 0, -1);
  assert.ok(r.dist < 2, `camera should pull in, got ${r.dist.toFixed(2)} m`);
  if (r.dist < 1.6) assert.ok(r.opacity < 1, 'faded when right up close');
});
