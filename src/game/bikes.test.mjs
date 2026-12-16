import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createVehicleState, stepVehicle, forwardSpeed, VEHICLE_TYPES } from './vehicleSim.js';
import { BIKE_TYPES, FIT, cadence, leanFor, pedalAt, tooSteep } from './bikes/types.js';
import { buildBike } from './bikes/model.js';
import { elbow, poseRider } from './bikes/rider.js';

const DT = 1 / 60;
const ride = (T, secs, controls, s = createVehicleState(0, 0, 0), surface = () => 'road') => {
  for (let i = 0; i < secs / DT; i++) stepVehicle(s, T, controls, DT, { surface });
  return s;
};

test('a pedal bike beats sprinting, the electric one beats that, and neither catches a car', () => {
  const v = (T) => forwardSpeed(ride(T, 20, { throttle: 1 }));
  const pedal = v(BIKE_TYPES.pedal), electric = v(BIKE_TYPES.electric);
  assert.ok(pedal > 9 && pedal < 11.5, `pedal ${pedal}`);
  assert.ok(electric > 14 && electric < 18, `electric ${electric}`);
  assert.ok(electric < VEHICLE_TYPES.car.top * 0.6);
  const grass = forwardSpeed(ride(BIKE_TYPES.pedal, 20, { throttle: 1 }, undefined, () => 'trail'));
  assert.ok(grass < pedal && grass > 8.5, `still good on grass: ${grass}`);
});

test('it brakes to a stop, and steers right and left without spinning out', () => {
  for (const T of Object.values(BIKE_TYPES)) {
    const s = ride(T, 5, { throttle: 1 });
    ride(T, 2.5, { throttle: 0, steer: 0 }, s);
    let t = 0;
    while (forwardSpeed(s) > 0.3 && t < 4) { ride(T, DT, { throttle: -1 }, s); t += DT; }
    assert.ok(t < 2.2, `stops in ${t}`);
    for (const steer of [-1, 1]) {
      const c = ride(T, 3, { throttle: 1 });
      ride(T, 1.5, { throttle: 1, steer }, c);
      assert.ok(c.yaw * steer < -0.5, `turns ${steer}: ${c.yaw}`);
      assert.ok(Math.abs(Math.atan2(c.vx * Math.cos(c.yaw) - c.vz * Math.sin(c.yaw), forwardSpeed(c))) < 0.35, 'not sideways');
      assert.ok(leanFor(c.accelR) * steer < -0.15, `leans into it: ${leanFor(c.accelR)}`);
    }
  }
});

test('ramps and kerbs are fine, ledges are not', () => {
  assert.equal(tooSteep(0.12, 0.05), false); // a kerb
  assert.equal(tooSteep(0.5, 0.15), false); // the top of the mini ramp, at speed
  assert.equal(tooSteep(1.2, 0.15), true); // the side of the climber's deck
  assert.equal(cadence(0), 0);
  assert.ok(cadence(10) > cadence(3));
});

test('the models match how they handle: wheels on the ground, few draw calls, shared geometry', () => {
  for (const [kind, T] of Object.entries(BIKE_TYPES)) {
    const b = buildBike(kind, '#336699'), again = buildBike(kind, '#336699');
    b.set(0, 0, 0);
    b.object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(b.object, true);
    assert.ok(Math.abs(box.min.y) < 0.03, `${kind} sits on the ground: ${box.min.y}`);
    assert.ok(Math.abs(box.max.z - box.min.z - T.length) < 0.15, `${kind} length ${box.max.z - box.min.z}`);
    let meshes = 0, tris = 0;
    const geos = new Set();
    b.object.traverse((o) => { if (o.isMesh) { meshes++; geos.add(o.geometry); tris += o.geometry.attributes.position.count / 3; } });
    assert.ok(meshes <= 7, `${meshes} meshes`);
    assert.ok(tris < 9000, `${tris} triangles`);
    again.object.traverse((o) => { if (o.isMesh) assert.ok(geos.has(o.geometry), 'geometry shared'); });
    const g = b.grip(1, new THREE.Vector3());
    assert.ok(g.distanceTo(new THREE.Vector3(...FIT[kind].grip)) < 0.01, 'grips where the hands go');
  }
});

test('an arm or leg reaches what it can and stays straight for what it cannot', () => {
  const e = elbow(0.3, 0.3, 0.4);
  assert.ok(Math.abs(Math.hypot(e.along, e.out) - 0.3) < 1e-9);
  assert.ok(elbow(0.3, 0.3, 5).d < 0.6);
});

test('every character holds the grips and keeps their feet on the pedals', async () => {
  for (const id of ['explorer', 'friend', 'bobby', 'shep', 'ben']) {
    const buf = fs.readFileSync(new URL(`../../public/characters/${id}/model.glb`, import.meta.url));
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
    let meta = null;
    gltf.scene.traverse((o) => { meta ||= o.userData?.crow; });
    const scene = SkeletonUtils.clone(gltf.scene), mixer = new THREE.AnimationMixer(scene), sit = mixer.clipAction(gltf.animations.find((c) => c.name === 'Sit'));
    sit.play();
    mixer.update(0.01);
    const object = new THREE.Group(), rigObject = new THREE.Group(), parent = new THREE.Group();
    rigObject.add(scene); object.add(rigObject); parent.add(object);
    parent.position.set(12, 0.5, -7);
    const character = { object, def: { height: meta.height }, rig: { object: rigObject, actions: { Sit: sit }, model: { meta, height: meta.height }, mixer } };
    for (const kind of ['pedal', 'electric']) for (const crank of [0, 1.6, 3.1, 4.7]) {
      const model = buildBike(kind, '#336699'), group = new THREE.Group();
      group.add(model.object);
      group.position.set(12, 0.5, -7);
      group.rotation.set(0.1, 2.1, -0.3, 'YXZ');
      model.set(0.2, 0, crank);
      poseRider(character, { type: BIKE_TYPES[kind], group, crank, model });
      object.updateWorldMatrix(true, true);
      for (const n of ['L', 'R']) {
        const at = (bone) => scene.getObjectByName(bone).getWorldPosition(new THREE.Vector3());
        const hand = at(`hand_${n}`), foot = at(`foot_${n}`);
        const grips = [-1, 1].map((s) => model.grip(s, new THREE.Vector3()));
        const pedals = [-1, 1].map((s) => group.localToWorld(new THREE.Vector3(...pedalAt(FIT[kind], s, crank))));
        const dh = Math.min(...grips.map((p) => p.distanceTo(hand))), df = Math.min(...pedals.map((p) => p.distanceTo(foot)));
        assert.ok(dh < 0.09, `${id} ${kind} hand_${n} is ${dh.toFixed(3)} m off the grip`);
        assert.ok(df < 0.17, `${id} ${kind} foot_${n} is ${df.toFixed(3)} m off the pedal (crank ${crank})`);
      }
    }
  }
});

test('the bikes in location.config.json are all real ones, inside the map', () => {
  const c = JSON.parse(fs.readFileSync(new URL('../../location.config.json', import.meta.url)));
  assert.ok(c.bikes.length >= 5 && c.bikes.length <= 60);
  for (const b of c.bikes) {
    assert.ok(BIKE_TYPES[b.kind], b.note);
    assert.ok(Math.abs(b.lat - c.center.lat) < 0.005 && Math.abs(b.lon - c.center.lon) < 0.0085, b.note);
  }
});
