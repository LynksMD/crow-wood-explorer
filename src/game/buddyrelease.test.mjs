// Lano being let go by the playground kit when a Once Bounce match starts (Buddy.release), and the
// locked match camera easing back from a sprint (FollowCamera.updateView).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Buddy } from './playground/Buddy.js';
import { Football } from './Football.js';
import { FollowCamera } from '../player/FollowCamera.js';

/** Lano mid-push on a swing (posed, controlled by the buddy), and a kit whose football is `fb`. */
function lanoPushing(fb) {
  const object = new THREE.Object3D();
  object.rotation.set(0.2, 1.3, 0.1); // a pose turns the root: the "stuck yaw"
  const npc = { name: 'Lano', pose: 'Push', controlled: true, object, character: { posed: true, object } };
  const buddy = new Buddy({ football: fb, hud: { say() {} } }, npc);
  buddy.state = 'follow';
  return { buddy, npc };
}
// the real Football.plays(), on a stand-in match
const football = (npc, { online = false } = {}) => ({ m: {}, link: online ? {} : null, opponent: npc, inMatch: true, plays: Football.prototype.plays });

test('a match on this machine: Lano is let go out of his pose, and stays the match\'s to move', () => {
  const { buddy, npc } = lanoPushing(null);
  buddy.kit.football = football(npc);
  buddy.release();
  assert.equal(npc.pose, null, 'no Push carried round the court');
  assert.equal(npc.character.posed, false);
  assert.deepEqual(npc.object.rotation.toArray().slice(0, 3), [0, 0, 0], 'root turned back upright');
  assert.equal(npc.controlled, true, 'the match is moving him');
  assert.equal(buddy.state, 'free');
});

test('an online match (not his to play): Lano goes back to wandering instead of standing frozen', () => {
  const { buddy, npc } = lanoPushing(null);
  buddy.kit.football = football(npc, { online: true });
  buddy.release();
  assert.equal(npc.pose, null);
  assert.equal(npc.controlled, false);
});

test('released with no match at all (the kit told to stop): free again', () => {
  const { buddy, npc } = lanoPushing(null);
  buddy.release();
  assert.equal(npc.controlled, false);
  assert.equal(npc.pose, null);
});

test('the locked match view eases the FOV back after a sprint, and lets a knock die away', () => {
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 500);
  const follow = new FollowCamera(cam, { collision: null });
  cam.fov = 64; // sprinting into the cage: +4°
  follow.shake = 1;
  follow.setView({ yaw: 0, pitch: 0.6, distance: 20, focus: (out) => out.set(0, 0, 0) });
  const input = { consume: () => ({ dx: 0, dy: 0, zoom: 0 }), keyOrbit: 0, move: { x: 0, y: 0 } };
  const player = { position: new THREE.Vector3(), facing: 0, speed: 0, character: null };
  for (let i = 0; i < 180; i++) follow.update(1 / 60, player, input);
  assert.ok(Math.abs(cam.fov - 60) < 0.1, `fov ${cam.fov.toFixed(2)}, want 60`);
  assert.ok(follow.shake < 0.01, `shake ${follow.shake}`);
});
