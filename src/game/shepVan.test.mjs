import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildShepVan, VAN } from './shepVan/model.js';
import { buildTent, TENT } from './shepVan/tent.js';
import { kerbSpot, tentSpots, toLocal, toWorld } from './shepVan/spots.js';
import { SHEP_VAN_TYPE } from './shepVan/ShepVan.js';
import { CollisionWorld } from '../world/collision.js';

const box = (o) => new THREE.Box3().setFromObject(o);

test("Shep's van is 4.9 m long, fits its physics type and sits on the ground", () => {
  const v = buildShepVan();
  v.bag.removeFromParent(); // (the tent bag hangs out of the open boot)
  const b = box(v.object);
  const T = SHEP_VAN_TYPE;
  const body = box(v.object.getObjectByName('shep-van-paint'));
  assert.ok(Math.abs(body.max.z - body.min.z - T.length) < 0.1, `body length ${body.max.z - body.min.z}`);
  assert.ok(b.max.z - b.min.z < T.length + 0.2, `length with bumpers and badge ${b.max.z - b.min.z}`);
  assert.ok(b.max.x - b.min.x <= T.width + 0.45, `width with mirrors ${b.max.x - b.min.x}`); // (mirrors stick out)
  assert.ok(b.min.y > 0.15 && b.min.y < 0.3, `body clears the ground: ${b.min.y}`);
  assert.ok(b.max.y > 1.9 && b.max.y < 2.1, `roof rails ${b.max.y}`);
  // front is -z: the grille and headlights are further forward than the tailgate goes back
  assert.ok(b.min.z < -2.4 && b.max.z > 2.4 && b.max.z - b.min.z < 5.05, `${b.min.z} … ${b.max.z}`);
  // wheels: four, on the axles, touching the ground
  assert.equal(v.wheels.length, 4);
  assert.deepEqual(v.wheelPos.map((p) => p[2]), [VAN.frontAxle, VAN.frontAxle, VAN.rearAxle, VAN.rearAxle].map((z) => z * VAN.k));
  for (const p of v.wheelPos) assert.equal(p[1], VAN.wheelR);
  assert.ok(Math.abs(v.wheelPos[2][2] - v.wheelPos[0][2] - T.wheelbase) < 0.01, 'wheelbase matches the physics');
  assert.equal(T.length, 4.9);
  assert.ok(T.circles[0] + T.radius <= T.length / 2 + 0.05, 'collision circles inside the body');
  v.dispose();
});

test('the van is a handful of draw calls, and every mesh has normals', () => {
  const v = buildShepVan();
  let meshes = 0, tris = 0;
  v.object.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    assert.ok(o.geometry.attributes.normal, o.name);
    const n = o.geometry.attributes.position.count;
    for (let i = 0; i < Math.min(n, 300); i++) assert.ok(Number.isFinite(o.geometry.attributes.normal.getX(i)), o.name);
    tris += (o.geometry.index ? o.geometry.index.count : n) / 3;
  });
  assert.ok(meshes <= 24, `${meshes} meshes`);
  assert.ok(tris < 40000, `${tris} triangles`);
});

test('the tailgate lifts up and back, and the tent bag only shows with it up', () => {
  const v = buildShepVan();
  const closed = box(v.tailgate.pivot.children[0]);
  v.tailgate.open(1);
  v.object.updateMatrixWorld(true);
  const open = box(v.tailgate.pivot.children[0]);
  assert.ok(open.min.y > closed.min.y + 0.5, 'the bottom edge swings up');
  assert.ok(open.max.z > closed.max.z + 0.3, 'and out behind the van');
  assert.equal(v.bag.visible, false);
});

test('the tent: about 2.6 m wide, 3.9 m long, 1.9 m high, door at the front', () => {
  const g = buildTent();
  const fly = g.children.find((o) => o.name === 'shep-tent-fly');
  const b = box(fly);
  assert.ok(Math.abs(b.max.x - b.min.x - TENT.half * 2) < 0.05, `${b.max.x - b.min.x}`);
  assert.ok(Math.abs(b.min.z - TENT.front) < 0.01 && Math.abs(b.max.z - TENT.back) < 0.01);
  assert.ok(b.max.y > 1.8 && b.max.y < 2.0, `${b.max.y}`);
  assert.ok(b.min.y >= -0.001);
  g.userData.dispose();
});

test('toLocal and toWorld are inverses, with forward = -z', () => {
  const yaw = 0.7, px = 12, pz = -4;
  const [wx, wz] = toWorld(0.5, -2, px, pz, yaw);
  const l = toLocal(wx, wz, px, pz, yaw);
  assert.ok(Math.abs(l.x - 0.5) < 1e-9 && Math.abs(l.z + 2) < 1e-9);
  // forward (model -z) is (-sin yaw, -cos yaw), like the vehicles
  const [fx, fz] = toWorld(0, -1, 0, 0, yaw);
  assert.ok(Math.abs(fx + Math.sin(yaw)) < 1e-9 && Math.abs(fz + Math.cos(yaw)) < 1e-9);
});

test('kerbSpot parks on the player\'s side of the road, kerb on the van\'s left (UK)', () => {
  const road = { points: [[0, 0], [100, 0]], width: 7 }; // runs along +x
  // player north of the road (z < 0)
  const s = kerbSpot(road, 40, -8, CollisionWorld.closest, () => true);
  assert.ok(s.z < 0 && Math.abs(s.z + 2.35) < 1e-9, `kerb offset ${s.z}`);
  // its left side faces the kerb (further from the road's middle than the van is)
  const [lx, lz] = toWorld(-1, 0, s.x, s.z, s.yaw);
  assert.ok(Math.abs(lz) > Math.abs(s.z), 'left side towards the kerb');
  // the other side of the road
  const t = kerbSpot(road, 40, 8, CollisionWorld.closest, () => true);
  assert.ok(t.z > 0);
  const [, lz2] = toWorld(-1, 0, t.x, t.z, t.yaw);
  assert.ok(Math.abs(lz2) > Math.abs(t.z));
  // and it walks along the road to find room
  let tries = 0;
  const u = kerbSpot(road, 40, -8, CollisionWorld.closest, () => ++tries > 3);
  assert.ok(u && Math.abs(u.x - 40) > 1);
  assert.equal(kerbSpot(road, 40, -8, CollisionWorld.closest, () => false), null);
});

test('tentSpots: beside the van on its left first, and every footprint point is clear of the van', () => {
  const van = { x: 10, z: 20, yaw: 1.1 };
  const spots = tentSpots(van, VAN, TENT);
  assert.ok(spots.length >= 3);
  const first = toLocal(spots[0].x, spots[0].z, van.x, van.z, van.yaw);
  assert.ok(first.x < -2.5, 'left of the van');
  for (const s of spots) {
    for (const [x, z] of s.points) {
      const l = toLocal(x, z, van.x, van.z, van.yaw);
      const inside = Math.abs(l.x) < VAN.width / 2 + 0.1 && Math.abs(l.z) < VAN.length / 2 + 0.1;
      assert.ok(!inside, 'no part of the tent inside the van');
    }
  }
});
