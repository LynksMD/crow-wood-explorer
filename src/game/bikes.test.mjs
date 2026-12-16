import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createVehicleState, stepVehicle, forwardSpeed, VEHICLE_TYPES } from './vehicleSim.js';
import { BIKE_TYPES, FIT, cadence, leanFor, pedalAt, tooSteep, stepWheelie, LOOP_OUT, WHEELIE_MIN } from './bikes/types.js';
import { buildBike } from './bikes/model.js';
import { byDoor } from './bikes/Bikes.js';
import { CollisionWorld } from '../world/collision.js';
import { elbow, poseRider } from './bikes/rider.js';

const DT = 1 / 60;
const ride = (T, secs, controls, s = createVehicleState(0, 0, 0), surface = () => 'road') => {
  for (let i = 0; i < secs / DT; i++) stepVehicle(s, T, controls, DT, { surface });
  return s;
};

const KINDS = ['pedal', 'surron', 'talaria', 'moped', 'motorbike'];

test('a pedal bike beats sprinting, a Sur-Ron does about 47 mph and a Talaria a bit more; mopeds and motorbikes are quicker still, and none catches a car', () => {
  const v = (T) => forwardSpeed(ride(T, 30, { throttle: 1 }));
  const sp = Object.fromEntries(KINDS.map((k) => [k, v(BIKE_TYPES[k])]));
  const mph = (k) => sp[k] * 2.23694;
  assert.ok(sp.pedal > 9 && sp.pedal < 11.5, `pedal ${sp.pedal}`);
  assert.ok(mph('surron') > 42 && mph('surron') < 47.5, `Sur-Ron ${mph('surron')} mph`);
  assert.ok(sp.talaria > sp.surron && mph('talaria') < 52.5, `Talaria ${mph('talaria')} mph`);
  assert.ok(mph('moped') > 48 && mph('moped') < 56, `moped ${mph('moped')} mph`);
  assert.ok(sp.motorbike > sp.moped && sp.motorbike < VEHICLE_TYPES.car.top * 0.85, `motorbike ${mph('motorbike')} mph`);
  // and an electric one gets going much quicker than a moped
  const t3 = (k) => forwardSpeed(ride(BIKE_TYPES[k], 2, { throttle: 1 }));
  assert.ok(t3('surron') > t3('moped') * 1.4, `off the line: Sur-Ron ${t3('surron')}, moped ${t3('moped')}`);
  const grass = forwardSpeed(ride(BIKE_TYPES.pedal, 20, { throttle: 1 }, undefined, () => 'trail'));
  assert.ok(grass < sp.pedal && grass > 8.5, `still good on grass: ${grass}`);
  assert.equal(BIKE_TYPES.electric, BIKE_TYPES.surron, '(an old "electric" is a Sur-Ron)');
});

test('petrol bikes have to be hot-wired; the electric ones and push bikes do not', () => {
  for (const k of ['moped', 'motorbike']) assert.ok(BIKE_TYPES[k].ignition && BIKE_TYPES[k].petrol, k);
  for (const k of ['pedal', 'surron', 'talaria']) assert.ok(!BIKE_TYPES[k].ignition, k);
  for (const k of ['surron', 'talaria', 'moped', 'motorbike']) assert.ok(BIKE_TYPES[k].wheelie > 0, `${k} wheelies`);
  assert.ok(!BIKE_TYPES.pedal.wheelie && BIKE_TYPES.pedal.hop > 0, 'a push bike hops');
});

test('wheelies: Space and W lift the front, letting off brings it down, keep it pinned and you loop it', () => {
  const run = (k, secs, c, w = { a: 0, av: 0 }) => {
    let peak = 0;
    for (let t = 0; t < secs; t += DT) { stepWheelie(w, BIKE_TYPES[k], { speed: 8, ...c }, DT); peak = Math.max(peak, w.a); }
    return { w, peak };
  };
  // up within a second
  const up = run('surron', 0.9, { space: true, throttle: 1 }), upA = up.w.a;
  assert.ok(upA > WHEELIE_MIN && upA < LOOP_OUT, `up ${upA}`);
  // let off the throttle: it comes back down, without looping on the way
  const down = run('surron', 2.5, { space: true, throttle: 0 }, up.w);
  assert.ok(down.w.a === 0 && down.peak < LOOP_OUT, `down ${down.w.a}, peaked ${down.peak}`);
  // feathering W (on half the time) holds it up for seconds
  const w = { a: 0, av: 0 };
  let held = 0;
  for (let t = 0; t < 6; t += DT) {
    stepWheelie(w, BIKE_TYPES.surron, { space: true, speed: 8, throttle: w.a < 0.6 ? 1 : 0 }, DT);
    if (w.a > WHEELIE_MIN) held += DT;
    assert.ok(w.a < LOOP_OUT, 'feathered, it never loops');
  }
  assert.ok(held > 5, `held ${held} s`);
  // pinned: over it goes
  assert.ok(run('surron', 4, { space: true, throttle: 1 }).peak > LOOP_OUT);
  // a moped barely lifts; nothing lifts standing still, without Space, or in the air; S drops it fast
  assert.ok(run('moped', 0.9, { space: true, throttle: 1 }).w.a < upA * 0.6);
  for (const c of [{ space: true, throttle: 1, speed: 0.5 }, { space: false, throttle: 1 }, { space: true, throttle: 1, air: true }]) assert.equal(run('surron', 2, c).w.a, 0);
  const brake = run('surron', 0.4, { space: true, throttle: -1 }, { a: 0.7, av: 0 });
  assert.equal(brake.w.a, 0);
  assert.equal(run('pedal', 2, { space: true, throttle: 1 }).w.a, 0);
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
    for (const kind of KINDS) for (const crank of kind === 'pedal' ? [0, 1.6, 3.1, 4.7] : [0]) {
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

test('the bikes in location.config.json are real ones, only where you would find them: by a shop, chippy or pub door, or at the skate pad', () => {
  const c = JSON.parse(fs.readFileSync(new URL('../../location.config.json', import.meta.url)));
  assert.ok(c.bikes.length >= 10 && c.bikes.length <= 60);
  const toLocal = (lat, lon) => ({ x: (lon - c.center.lon) * 66700, z: -(lat - c.center.lat) * 111320 });
  const pad = c.extras.find((e) => e.type === 'shelter'), padAt = toLocal(pad.lat, pad.lon);
  for (const b of c.bikes) {
    assert.ok(BIKE_TYPES[b.kind] && b.kind !== 'electric', b.note);
    if (b.door) {
      assert.match(b.door, /^(shop|takeaway|pub):w\d+(-\d+)?$/, b.note);
      if (b.kind === 'moped') assert.ok(b.door.startsWith('takeaway:'), `a delivery moped waits at a takeaway: ${b.note}`);
    } else {
      const p = toLocal(b.lat, b.lon);
      assert.ok(Math.hypot(p.x - padAt.x, p.z - padAt.z) < 25, `not by a door, so at the skate pad: ${b.note}`);
    }
  }
  for (const k of KINDS) assert.ok(c.bikes.some((b) => b.kind === k), `there's a ${k} somewhere`);
});

test('parked by a door: against the front, beside the door not in it, out of the road, not on another bike', () => {
  // a shop 10 m wide, its front along z = 0 (the street to the south, +z), its door in the middle
  const col = new CollisionWorld(16);
  col.addPolygon([[[-5, -8], [5, -8], [5, 0], [-5, 0]]]);
  const road = { kind: 'minor', width: 6 };
  const roadIndex = { nearest: (x, z, max, f) => (f(road) && z > 4 - max ? { road, distance: 0 } : null) }; // (the road's edge at z = 4)
  // (the map's ring left its normal pointing into the shop)
  const world = { collision: col, roadIndex, entrances: [{ id: 'shop:w1', x: 0, z: 0, dx: 1, dz: 0, nx: 0, nz: -1, t: 5, wallLen: 10 }] };
  const placed = [];
  for (const kind of ['pedal', 'surron', 'pedal']) {
    const T = BIKE_TYPES[kind], s = byDoor(world, { door: 'shop:w1', kind }, T, placed);
    assert.ok(s, kind);
    assert.ok(s.z > 0.5 && s.z < 1.3, `against the front: ${s.z}`);
    assert.ok(Math.abs(s.x) > 1.2, `beside the door: ${s.x}`);
    assert.ok(Math.abs(Math.abs(s.yaw) - Math.PI / 2) < 1e-6, 'side-on to the wall');
    placed.push({ ...s, type: T });
  }
  // (end to end along the front, none overlapping, and both sides of the door used once one side's full)
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const p = placed[i], q = placed[j];
    assert.ok(Math.abs(p.x - q.x) > (p.type.length + q.type.length) / 2, `not on each other: ${p.x} ${q.x}`);
  }
  assert.ok(placed.some((p) => p.x < 0) && placed.some((p) => p.x > 0), 'both sides of the door');
  assert.equal(byDoor(world, { door: 'shop:w404', kind: 'pedal' }, BIKE_TYPES.pedal), null, 'no such door: nowhere');
});
