import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Npc } from './Npc.js';
import { CollisionWorld } from '../world/collision.js';

const make = () => {
  const object = new THREE.Object3D();
  const character = { object, update() {}, def: { name: 'Test', height: 1.75 } };
  const world = { collision: new CollisionWorld(), heightAt: () => 0 };
  const projection = { toLocal: () => ({ x: 0, z: 0 }) };
  return new Npc({ def: { name: 'Test', lat: 0, lon: 0 }, character, world, projection });
};

test('a character hit by a car goes over backwards, is thrown along, lies there, then gets up', () => {
  const n = make();
  let up = 0;
  n.onUp = () => up++;
  assert.equal(n.knockDown(8, 0), true);
  assert.equal(n.knockDown(8, 0), false, 'already down');
  const dt = 1 / 60, cam = new THREE.PerspectiveCamera();
  let flattest = 0;
  for (let t = 0; t < 1.5; t += dt) { n.update(dt, cam, { position: new THREE.Vector3(50, 0, 50) }); flattest = Math.max(flattest, n.object.rotation.x); }
  assert.ok(flattest > 1.3, `flat on their back (${flattest.toFixed(2)} rad)`);
  assert.ok(n.object.position.x > 0.3, `thrown the way the car was going (${n.object.position.x.toFixed(2)} m)`);
  assert.ok(n.down, 'still down after 1.5 s');
  for (let t = 0; t < 2.5; t += dt) n.update(dt, cam, { position: new THREE.Vector3(50, 0, 50) });
  assert.equal(n.down, null, 'back up');
  assert.equal(up, 1);
  assert.ok(Math.abs(n.object.rotation.x) < 1e-6, 'standing straight again');
});
