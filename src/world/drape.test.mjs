import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { drapeObject, DRAPE_LIFT } from './drape.js';
import { MeshBuilder, addBox } from './geometryUtils.js';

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

test('drape: a piece marked inside a rigid one keeps its own heights (the pavilion terrace)', () => {
  const ground = (x) => 0.05 * x; // rises 0.5 m over 10 m to the east
  const mb = new MeshBuilder();
  const outer = mb.mark();
  addBox(mb, 0, 0, 0, 2, 3, 2); // the building at x = 0, level with the ground there (its feet reach down)
  const inner = mb.mark();
  addBox(mb, 10, 0, 0, 1, 0.3, 1); // a step 10 m away, following the ground
  mb.rigid(inner, 10, 0, { at: (x) => ground(x), feet: true });
  mb.rigid(outer, 0, 0);
  const m = new THREE.Mesh(mb.build(), new THREE.MeshBasicMaterial());
  drapeObject(m, terrainOf(ground));
  const p = m.geometry.attributes.position;
  let stepLow = Infinity, buildingLow = Infinity;
  for (let i = 0; i < p.count; i++) {
    if (p.getX(i) > 5) stepLow = Math.min(stepLow, p.getY(i));
    else buildingLow = Math.min(buildingLow, p.getY(i));
  }
  assert.ok(Math.abs(stepLow - ground(10)) < 0.03, `the step's foot is at ${stepLow.toFixed(2)}, the ground ${ground(10)}`);
  assert.ok(Math.abs(buildingLow - ground(-1)) < 1e-6, `the building's low corner reaches the ground (${buildingLow.toFixed(3)})`);
});

// every vertex that lies on another triangle's edge (a T-junction left by splitting one side of
// an edge and not the other) sits exactly on that edge: no crack shows the ground through the road
const worstCrack = (m) => {
  const p = m.geometry.attributes.position, ix = m.geometry.index;
  const n = ix ? ix.count : p.count, at = (k) => (ix ? ix.getX(k) : k);
  const V = (i) => [p.getX(i), p.getY(i), p.getZ(i)];
  const edges = [];
  for (let t = 0; t < n; t += 3) for (let e = 0; e < 3; e++) edges.push([V(at(t + e)), V(at(t + ((e + 1) % 3)))]);
  let worst = 0;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = V(i);
    for (const [A, B] of edges) {
      const dx = B[0] - A[0], dz = B[2] - A[2], l2 = dx * dx + dz * dz;
      if (l2 < 1e-8) continue;
      const s = ((x - A[0]) * dx + (z - A[2]) * dz) / l2;
      if (s < 1e-4 || s > 1 - 1e-4) continue;
      if (Math.abs((x - A[0]) * dz - (z - A[2]) * dx) / Math.sqrt(l2) > 1e-4) continue; // not on this edge
      worst = Math.max(worst, Math.abs(y - (A[1] + (B[1] - A[1]) * s)));
    }
  }
  return worst;
};

test('drape: splitting one side of an edge leaves no crack along it', () => {
  // rolling ground with a few small hollows: some triangles split, their neighbours don't
  const ground = (x, z) => 0.3 * Math.sin(x * 0.21) + 0.12 * Math.sin(x * 0.9 + z * 0.7) - 0.09 * Math.exp(-(((x - 7) / 1.5) ** 2) - (((z - 1) / 1.5) ** 2));
  const m = new THREE.Mesh(new THREE.PlaneGeometry(40, 12, 5, 3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  drapeObject(m, terrainOf(ground));
  const crack = worstCrack(m);
  assert.ok(crack < 1e-4, `a ${(crack * 100).toFixed(1)} cm crack where a split triangle meets an unsplit one`);
});
