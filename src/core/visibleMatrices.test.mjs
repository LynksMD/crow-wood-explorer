import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { updateVisibleMatrices } from './visibleMatrices.js';

const translation = (m) => [m.elements[12], m.elements[13], m.elements[14]];

/** A one-bone skinned mesh under a group, like a character under the player. */
function character() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(12).fill(0), 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const bone = new THREE.Bone();
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  mesh.add(bone);
  mesh.bind(new THREE.Skeleton([bone]));
  const group = new THREE.Group();
  group.add(mesh);
  return { group, mesh };
}

test('matches three.js for a plain hierarchy', () => {
  const scene = new THREE.Scene();
  const a = new THREE.Group(), b = new THREE.Object3D();
  a.position.set(3, 1, -2);
  b.position.set(0, 2, 0);
  a.add(b);
  scene.add(a);
  updateVisibleMatrices(scene);
  assert.deepEqual(translation(b.matrixWorld), [3, 3, -2]);
});

test('a skinned mesh that moves gets its bindMatrixInverse updated (issue 98)', () => {
  const scene = new THREE.Scene();
  const { group, mesh } = character();
  scene.add(group);
  updateVisibleMatrices(scene);
  group.position.set(69.7, 0, -27.8); // the spawn: drawn at twice this when the inverse went stale
  updateVisibleMatrices(scene);
  assert.deepEqual(translation(mesh.matrixWorld), [69.7, 0, -27.8]);
  const inv = translation(mesh.bindMatrixInverse);
  assert.ok(Math.abs(inv[0] + 69.7) < 1e-9 && Math.abs(inv[2] - 27.8) < 1e-9, `bindMatrixInverse ${inv}`);
  // where the bone actually puts a vertex: bindMatrixInverse · bone · bindMatrix · v, then the model matrix
  mesh.skeleton.update();
  const v = new THREE.Vector3(0, 0, 0);
  mesh.applyBoneTransform(0, v);
  v.applyMatrix4(mesh.matrixWorld);
  assert.ok(v.distanceTo(new THREE.Vector3(69.7, 0, -27.8)) < 1e-6, `vertex at ${v.toArray()}`);
});

test('a camera in the scene keeps its matrixWorldInverse', () => {
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera();
  scene.add(cam);
  cam.position.set(5, 0, 0);
  updateVisibleMatrices(scene);
  assert.deepEqual(translation(cam.matrixWorldInverse), [-5, 0, 0]);
});

test('hidden subtrees are skipped and catch up when shown', () => {
  const scene = new THREE.Scene();
  const parent = new THREE.Group(), child = new THREE.Object3D();
  parent.add(child);
  scene.add(parent);
  updateVisibleMatrices(scene);
  child.visible = false;
  parent.position.set(4, 0, 0);
  updateVisibleMatrices(scene);
  assert.deepEqual(translation(child.matrixWorld), [0, 0, 0]);
  child.visible = true;
  updateVisibleMatrices(scene);
  assert.deepEqual(translation(child.matrixWorld), [4, 0, 0]);
});
