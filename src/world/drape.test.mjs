import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { drapeObject, DRAPE_LIFT } from './drape.js';

// a 40 m × 4 m strip along x, as a road quad would be built (flat, y = 0)
const strip = () => new THREE.Mesh(new THREE.PlaneGeometry(40, 4, 1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
const terrainOf = (ground) => ({ grid: {}, ground });
const tris = (m) => (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;

test('drape: a quad on level or evenly sloping ground stays one quad', () => {
  for (const ground of [() => 0, (x, z) => 0.1 * x + 0.05 * z + 3]) {
    const m = strip();
    drapeObject(m, terrainOf(ground));
    assert.equal(tris(m), 2);
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) assert.ok(Math.abs(p.getY(i) - ground(p.getX(i), p.getZ(i)) - DRAPE_LIFT) < 1e-6);
  }
});

test('drape: a quad over a crest is split until no part of it is under the ground', () => {
  const ground = (x) => 2.5 * Math.exp(-((x / 6) ** 2)); // a 2.5 m mound in the middle of the road
  const m = strip();
  drapeObject(m, terrainOf(ground));
  assert.ok(tris(m) > 2 && tris(m) < 400, `${tris(m)} triangles`);
  // walk along the road: the draped surface (linear across each triangle) is never below the ground
  const ray = new THREE.Raycaster();
  m.geometry.computeBoundingSphere();
  let worst = Infinity;
  for (let x = -19.5; x <= 19.5; x += 0.25) {
    for (const z of [-1.5, 0, 1.5]) {
      ray.set(new THREE.Vector3(x, 10, z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(m, false)[0];
      assert.ok(hit, `no surface at ${x}, ${z}`);
      worst = Math.min(worst, hit.point.y - ground(x));
    }
  }
  assert.ok(worst > 0, `the road dips ${(-worst * 100).toFixed(1)} cm into the ground`);
});
