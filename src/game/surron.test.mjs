// The detailed Sur-Ron (src/game/bikes/surron.js) on the real GLB, and where the Sur-Rons are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SURRON_SCHEMES, useSurronScene, buildSurron, surronReady } from './bikes/surron.js';
import { buildBike } from './bikes/model.js';
import { BIKE_TYPES, FIT } from './bikes/types.js';
import config from '../../location.config.json' with { type: 'json' };

const buf = fs.readFileSync(new URL('../../public/models/surron.glb', import.meta.url));
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
useSurronScene(gltf.scene);

const T = BIKE_TYPES.surron;
const box = (o) => { o.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o, true); };

test('every scheme colours every role the model uses', () => {
  const roles = new Set();
  gltf.scene.traverse((o) => { if (o.isMesh) roles.add(o.material.name); });
  const schemed = ['frame', 'panel', 'livA', 'livB', 'livC', 'anod', 'hub', 'rim', 'fork', 'spring', 'caliper', 'swing', 'stripe', 'spoke'];
  for (const r of schemed) assert.ok(roles.has(r), `the model uses ${r}`);
  for (const [name, s] of Object.entries(SURRON_SCHEMES)) {
    for (const r of schemed) assert.match(s[r] || '', /^#[0-9a-f]{6}$/i, `${name}.${r}`);
  }
});

test('the bike is the Light Bee X size, on its tyres, facing -z', () => {
  assert.ok(surronReady());
  const bike = buildSurron('crowy');
  const b = box(bike.object);
  assert.ok(Math.abs(b.min.y) < 0.006, `tyres on the ground (${b.min.y.toFixed(3)})`);
  const len = b.max.z - b.min.z;
  assert.ok(len > 1.8 && len < 1.95, `length ${len.toFixed(2)} m`);
  assert.ok(b.max.y > 1.02 && b.max.y < 1.12, `bars ${b.max.y.toFixed(2)} m up`);
  assert.ok(b.max.x - b.min.x > 0.76 && b.max.x - b.min.x < 0.86, `bars ${(b.max.x - b.min.x).toFixed(2)} m wide`);
  // both wheels round their axles, the front one under the fork whatever the steering
  for (const angle of [0, 0.5, -0.5]) {
    bike.set(angle, 1.3, 0);
    const wheels = []; bike.object.traverse((o) => { if (o.name === 'bike-wheel') wheels.push(o); });
    assert.equal(wheels.length, 2);
    const front = box(wheels[0]), rear = box(wheels[1]);
    assert.ok(Math.abs(front.min.y) < 0.006 && Math.abs(rear.min.y) < 0.006, 'both wheels touch down');
    const fc = front.getCenter(new THREE.Vector3()), rc = rear.getCenter(new THREE.Vector3());
    assert.ok(Math.abs(rc.z - T.wheelbase / 2) < 0.01, `back axle at ${rc.z.toFixed(3)}`);
    assert.ok(Math.abs(Math.hypot(fc.x, fc.z) - T.wheelbase / 2) < 0.03, `front axle ${fc.z.toFixed(3)} (steer ${angle})`);
  }
});

test('the rider\'s touch points are on the model: grips on the bars, the seat, the pegs', () => {
  const bike = buildSurron('crowy');
  bike.set(0, 0, 0);
  bike.object.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  const hit = (from, dir) => { ray.set(from, dir.normalize()); return ray.intersectObject(bike.object, true)[0]; };
  // the grips: the bars' rubber is within a couple of centimetres of each grip point
  for (const s of [-1, 1]) {
    const g = bike.grip(s, new THREE.Vector3());
    const h = hit(g.clone().add(new THREE.Vector3(0, 0.1, 0)), new THREE.Vector3(0, -1, 0));
    assert.ok(h && Math.abs(h.point.y - (g.y + 0.018)) < 0.02, `grip ${s} at ${g.y.toFixed(3)}, bar top ${h?.point.y.toFixed(3)}`);
  }
  // the seat: its top is just above FIT.seat
  const seat = hit(new THREE.Vector3(0, 1.5, FIT.surron.seat[2]), new THREE.Vector3(0, -1, 0));
  assert.ok(seat && seat.point.y > FIT.surron.seat[1] - 0.01 && seat.point.y < FIT.surron.seat[1] + 0.03, `seat top ${seat?.point.y.toFixed(3)}`);
  // the footpegs, out at the feet
  const peg = hit(new THREE.Vector3(FIT.surron.pedalX, 0.6, FIT.surron.crank[2]), new THREE.Vector3(0, -1, 0));
  assert.ok(peg && Math.abs(peg.point.y - FIT.surron.crank[1]) < 0.03, `peg top ${peg?.point.y.toFixed(3)}`);
});

test('a scheme\'s bikes share geometry; every Sur-Ron shares one material', () => {
  const a = buildSurron('crowy'), b = buildSurron('crowy'), c = buildSurron('red');
  const meshes = (bk) => { const m = []; bk.object.traverse((o) => { if (o.isMesh) m.push(o); }); return m; };
  const [ma, mb, mc] = [a, b, c].map(meshes);
  assert.equal(ma.length, 4, 'four draw calls');
  ma.forEach((m, i) => { assert.equal(m.geometry, mb[i].geometry); assert.notEqual(m.geometry, mc[i].geometry); });
  assert.ok([...ma, ...mc].every((m) => m.material === ma[0].material));
});

test('buildBike gives the detailed Sur-Ron its scheme (the frame colour shows it)', () => {
  const colourOf = (bk) => {
    const f = bk.object.getObjectByName('bike-frame').geometry.attributes.color;
    const seen = new Set();
    for (let i = 0; i < f.count; i += 7) seen.add(new THREE.Color(f.getX(i), f.getY(i), f.getZ(i)).getHexString());
    return seen;
  };
  const crowy = colourOf(buildBike('surron', '#000000', undefined, 'crowy'));
  assert.ok(crowy.has(new THREE.Color(SURRON_SCHEMES.crowy.frame).getHexString()), 'the blue frame');
  assert.ok(crowy.has(new THREE.Color(SURRON_SCHEMES.crowy.livA).getHexString()), 'the orange graphics');
});

test('the two Sur-Rons nearest Crowy are in the photos\' colours; the rest vary', () => {
  const sur = (config.bikes || []).filter((b) => b.kind === 'surron');
  for (const b of sur) assert.ok(SURRON_SCHEMES[b.scheme], `${b.note}: a known scheme (${b.scheme})`);
  // nearest the park's middle: the skate pad's (a spot) and the corner shop on Bancroft Road
  assert.equal(sur.find((b) => b.lat !== undefined && /mini ramp/.test(b.note)).scheme, 'crowy');
  assert.equal(sur.find((b) => b.door === 'shop:w1354519470-0').scheme, 'crowy');
  const others = sur.filter((b) => b.scheme !== 'crowy');
  assert.ok(new Set(others.map((b) => b.scheme)).size >= 4, 'a range of schemes across the map');
});
