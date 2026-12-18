import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createVehicleState, stepVehicle, forwardSpeed, VEHICLE_TYPES } from './vehicleSim.js';
import { BIKE_TYPES, FIT, cadence, leanFor, pedalAt, tooSteep, stepWheelie, newWheelie, wheelieSteer, inSweetSpot, pull, LOOP_OUT, WHEELIE_MIN, SIDE_MAX } from './bikes/types.js';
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
  for (const k of KINDS) assert.ok(BIKE_TYPES[k].wheelie > 0 && BIKE_TYPES[k].balance > WHEELIE_MIN && BIKE_TYPES[k].balance < LOOP_OUT, `${k} wheelies`);
  for (const k of ['pedal', 'surron', 'talaria']) assert.ok(BIKE_TYPES[k].hop > 0, `${k} hops`);
});

// a wheelie, stepped at 60 fps (c: the controls, or a function of the wheelie giving them)
const wheelie = (k, secs, c, w = newWheelie(), rand = () => 0.5) => {
  const T = BIKE_TYPES[k];
  let peak = 0, up = 0, t = 0;
  for (; t < secs; t += DT) {
    stepWheelie(w, T, { speed: 8, ...(typeof c === 'function' ? c(w, t) : c) }, DT, rand);
    peak = Math.max(peak, w.a);
    if (w.a > WHEELIE_MIN) up += DT;
    if (w.a > LOOP_OUT) break;
  }
  return { w, peak, up, t };
};
const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test('wheelies, every bike: Space and W pop the front up, letting off brings it down, pin it and you loop it', () => {
  for (const k of KINDS) {
    const T = BIKE_TYPES[k], slow = T.top * 0.3;
    // up within about half a second at a steady speed, a bit slower (but still up) going quicker
    const up = wheelie(k, 0.6, { space: true, throttle: 1, speed: slow });
    assert.ok(up.w.a > WHEELIE_MIN && up.w.a < LOOP_OUT, `${k}: up ${up.w.a}`);
    assert.ok(wheelie(k, 1.5, (w) => ({ space: true, throttle: w.a < 0.5 ? 1 : 0, speed: T.top * 0.7 })).peak > WHEELIE_MIN, `${k} lifts at 70% of its top speed`);
    // let off the throttle with it well up: it comes back down, without looping on the way
    const w = wheelie(k, 2, (w) => ({ space: true, throttle: w.a < T.balance - 0.12 ? 1 : 0, speed: slow })).w;
    const down = wheelie(k, 4, { space: true, throttle: 0, speed: slow }, Object.assign(w, { a: T.balance - 0.12, av: 0 }));
    assert.ok(down.w.a === 0 && down.peak < LOOP_OUT, `${k}: let off, ${down.w.a}, peaked ${down.peak}`);
    // pinned: over it goes, inside a couple of seconds
    const pinned = wheelie(k, 3, { space: true, throttle: 1, speed: slow });
    assert.ok(pinned.peak > LOOP_OUT && pinned.t > 0.6 && pinned.t < 2, `${k}: looped after ${pinned.t.toFixed(2)} s`);
  }
  // a moped's the hardest to get up, a Talaria the easiest of the dirt bikes; nothing lifts much near the top speed
  const until = (k, f) => { let t = 0; const w = newWheelie(); while (w.a < WHEELIE_MIN && t < 3) { stepWheelie(w, BIKE_TYPES[k], { space: true, throttle: 1, speed: BIKE_TYPES[k].top * f }, DT, () => 0.5); t += DT; } return t; };
  assert.ok(until('moped', 0.3) > until('surron', 0.3) && until('talaria', 0.3) <= until('surron', 0.3), 'grunt');
  assert.ok(until('surron', 0.7) > until('surron', 0.3) * 1.3, 'harder at speed');
  assert.ok(pull(BIKE_TYPES.surron.top, BIKE_TYPES.surron) < pull(2, BIKE_TYPES.surron));
  // nothing lifts standing still, or without Space (on the ground or flying)
  for (const c of [{ space: true, throttle: 1, speed: 0.3 }, { space: false, throttle: 1 }, { space: false, throttle: 1, air: true }]) assert.equal(wheelie('surron', 2, c).w.a, 0, JSON.stringify(c));
});

test('wheelies: past the balance point it goes over on its own, and the back brake saves it', () => {
  for (const k of KINDS) {
    const T = BIKE_TYPES[k];
    const start = () => Object.assign(newWheelie(), { a: Math.min(T.balance + 0.3, LOOP_OUT - 0.08), av: 0.1 });
    // well over the balance point, letting off isn't enough: over it goes (slowly enough to catch)
    const over = wheelie(k, 4, { space: true, throttle: 0 }, start());
    assert.ok(over.peak > LOOP_OUT && over.t > 0.4, `${k}: over in ${over.t.toFixed(2)} s`);
    // a dab of S brings it back, and it's still up
    const saved = wheelie(k, 4, (w, t) => ({ space: true, throttle: t < 0.25 ? -1 : 0.4 * (w.a < T.balance - 0.15) }), start());
    assert.ok(saved.peak < LOOP_OUT, `${k}: saved, peaked ${saved.peak}`);
    // just under it, it comes down by itself
    const under = wheelie(k, 4, { space: true, throttle: 0 }, Object.assign(newWheelie(), { a: T.balance - 0.1, av: 0 }));
    assert.ok(under.w.a === 0 && under.peak < LOOP_OUT, `${k}: under, ${under.peak}`);
    // and holding S drops it fast
    assert.equal(wheelie(k, 0.6, { space: true, throttle: -1 }, Object.assign(newWheelie(), { a: 0.7 })).w.a, 0);
  }
  assert.ok(inSweetSpot(BIKE_TYPES.surron.balance - 0.05, BIKE_TYPES.surron) && !inSweetSpot(0.3, BIKE_TYPES.surron));
});

test('wheelies can be held by a person: tapping W on what they saw a fifth to a quarter of a second ago keeps it up for half a minute', () => {
  for (const k of KINDS) {
    const T = BIKE_TYPES[k];
    for (const f of [0.3, 0.6]) {
      for (const delay of [0.2, 0.25]) {
        const seen = [];
        let next = 0, tap = 0, brake = 0, up = false, onBalance = 0;
        const r = wheelie(k, 30, (w, t) => {
          seen.push({ a: w.a, av: w.av, lean: w.lean, lv: w.lv });
          const s = seen[Math.max(0, seen.length - 1 - Math.round(delay / DT))];
          if (s.a > 0.45) up = true;
          // every fifth of a second: a tap of W, longer the lower it is, or a dab of S if it's going over
          if (t >= next) { next = t + 0.2; const ahead = s.a + s.av * 0.3; tap = Math.min(0.2, (T.balance - 0.12 - ahead) * 0.8); brake = ahead > T.balance + 0.08 ? 0.1 : 0; }
          tap -= DT; brake -= DT;
          if (inSweetSpot(w.a, T)) onBalance += DT;
          // and A/D against the lean they can see
          const lean = s.lean + s.lv * 0.4;
          return { space: true, speed: T.top * f, throttle: !up ? 1 : brake > 0 ? -1 : tap > 0 ? 1 : 0, steer: Math.abs(lean) > 0.04 ? -Math.sign(lean) : 0 };
        }, newWheelie(), seeded(7));
        assert.ok(r.up > 28 && r.peak < LOOP_OUT, `${k} at ${(T.top * f).toFixed(1)} m/s, ${delay} s late: up ${r.up.toFixed(1)} s`);
        assert.ok(onBalance > 3, `${k}: on the balance point ${onBalance.toFixed(1)} s`);
      }
    }
  }
});

test('wheelies: on the back wheel it falls over sideways unless A/D catch it, and leaning steers', () => {
  for (const k of KINDS) {
    const T = BIKE_TYPES[k];
    const hold = (w) => (w.a < T.balance - 0.12 ? 1 : 0);
    // no A/D: within a few seconds it's lost sideways, and the front's put down (no crash)
    for (const seed of [1, 2, 3]) {
      let lost = null;
      const r = wheelie(k, 15, (w, t) => { if (w.down > 0 && lost === null) lost = t; return { space: true, throttle: lost === null ? hold(w) : 0 }; }, Object.assign(newWheelie(), { a: T.balance - 0.15 }), seeded(seed));
      assert.ok(lost !== null && lost < 10, `${k}: lost sideways (seed ${seed}) at ${lost}`);
      assert.ok(r.w.a === 0 && r.peak < LOOP_OUT, `${k}: put down, not looped`);
    }
    // D leans it right, A left; and the lean turns it that way
    const right = wheelie(k, 0.5, (w) => ({ space: true, throttle: hold(w), steer: 1 }), Object.assign(newWheelie(), { a: T.balance - 0.15 })).w;
    assert.ok(right.lean > 0.05 && wheelieSteer(right, 0) > 0, `${k}: lean ${right.lean}`);
    const left = wheelie(k, 0.5, (w) => ({ space: true, throttle: hold(w), steer: -1 }), Object.assign(newWheelie(), { a: T.balance - 0.15 })).w;
    assert.ok(left.lean < -0.05 && wheelieSteer(left, 0) < 0);
    // once the front's down it's upright again
    const flat = Object.assign(newWheelie(), { lean: 0.3 });
    stepWheelie(flat, T, { speed: 8 }, 0.5);
    assert.ok(Math.abs(flat.lean) < 0.03 && Math.abs(right.lean) <= SIDE_MAX);
  }
});

test('wheelies: in the air the throttle lifts the nose (land it on the back wheel) and the brake drops it; a slammed front reports how hard', () => {
  const air = wheelie('surron', 0.6, { space: true, throttle: 1, air: true }, Object.assign(newWheelie(), { a: 0.1 }));
  assert.ok(air.w.a > 0.2 && air.w.a <= BIKE_TYPES.surron.balance, `air ${air.w.a}`);
  const nose = wheelie('surron', 0.6, { throttle: -1, air: true }, Object.assign(newWheelie(), { a: 0.4 }));
  assert.equal(nose.w.a, 0);
  // dropped from high: the step it lands says how fast the front came down
  const w = Object.assign(newWheelie(), { a: 0.9 });
  let landed = 0;
  for (let i = 0; i < 120 && !landed; i++) landed = stepWheelie(w, BIKE_TYPES.surron, { speed: 8, throttle: -1 }, DT).landed;
  assert.ok(landed > 1.4, `slammed at ${landed}`);
  const pop = newWheelie();
  stepWheelie(pop, BIKE_TYPES.motorbike, { space: true, throttle: 1, speed: 5 }, DT);
  assert.ok(pop.av > 1 && !pop.armed, 'a clutch dump pops it');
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
  for (const id of ['friend', 'bobby', 'shep', 'ben']) {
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
