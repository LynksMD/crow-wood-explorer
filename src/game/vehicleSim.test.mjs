// Car physics: node --test src/game/   (or npm test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VEHICLE_TYPES, createVehicleState, stepVehicle, forwardSpeed, sideSpeed, fitsAt, carContact, boxOverlap } from './vehicleSim.js';
import { CollisionWorld } from '../world/collision.js';

const car = VEHICLE_TYPES.car;
const run = (s, controls, seconds, env, dt = 1 / 60) => {
  let impact = 0;
  for (let t = 0; t < seconds; t += dt) impact = Math.max(impact, stepVehicle(s, car, controls, dt, env));
  return impact;
};

test('accelerates towards its top speed and no further', () => {
  const s = createVehicleState(0, 0, 0);
  run(s, { throttle: 1 }, 4);
  const v4 = forwardSpeed(s);
  assert.ok(v4 > 14 && v4 < car.top, `4 s of throttle: ${v4.toFixed(1)} m/s`);
  run(s, { throttle: 1 }, 40);
  const vMax = forwardSpeed(s);
  assert.ok(vMax > car.top * 0.85 && vMax <= car.top, `top speed ${vMax.toFixed(1)}`);
  // heading 0 faces north (-z)
  assert.ok(s.z < -100 && Math.abs(s.x) < 1e-6);
});

test('S brakes to a stop, then reverses slowly', () => {
  const s = createVehicleState(0, 0, 0);
  run(s, { throttle: 1 }, 3);
  const start = s.z;
  let t = 0;
  while (forwardSpeed(s) > 0.05 && t < 10) { stepVehicle(s, car, { throttle: -1 }, 1 / 60); t += 1 / 60; }
  assert.ok(t < 2.5, `stopped in ${t.toFixed(2)} s`);
  assert.ok(start - s.z < 25, 'braking distance is sensible');
  run(s, { throttle: -1 }, 5);
  const v = forwardSpeed(s);
  assert.ok(v < -3 && v >= -car.reverseTop, `reversing at ${v.toFixed(1)}`);
});

test('coasts to a stop with no input', () => {
  const s = createVehicleState(0, 0, 0);
  run(s, { throttle: 1 }, 2);
  run(s, {}, 20);
  assert.equal(Math.abs(forwardSpeed(s)), 0);
});

test('steering right turns right; tighter at low speed', () => {
  const slow = createVehicleState(0, 0, 0);
  run(slow, { throttle: 0.4 }, 1);
  run(slow, { throttle: 0.2, steer: 1 }, 1.5);
  assert.ok(slow.yaw < -0.5, `turned to yaw ${slow.yaw.toFixed(2)}`);
  assert.ok(slow.x > 0, 'moved east');
  // a full-lock circle at walking pace has a radius of roughly wheelbase / tan(lock)
  const s = createVehicleState(0, 0, 0);
  s.vz = -3;
  let minX = 0, maxX = 0;
  for (let t = 0; t < 12; t += 1 / 60) {
    stepVehicle(s, car, { throttle: 0.12, steer: 1 }, 1 / 60);
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
  }
  const diameter = maxX - minX;
  assert.ok(diameter > 6 && diameter < 16, `turning circle ${diameter.toFixed(1)} m`);
});

test('grip limits cornering; the handbrake makes it slide', () => {
  const a = createVehicleState(0, 0, 0), b = createVehicleState(0, 0, 0);
  for (const s of [a, b]) { s.vz = -20; }
  let slideA = 0, slideB = 0;
  for (let t = 0; t < 0.8; t += 1 / 60) {
    stepVehicle(a, car, { steer: 1 }, 1 / 60);
    stepVehicle(b, car, { steer: 1, handbrake: true }, 1 / 60);
    slideA = Math.max(slideA, Math.abs(sideSpeed(a)));
    slideB = Math.max(slideB, Math.abs(sideSpeed(b)));
  }
  assert.ok(slideB > slideA * 2 && slideB > 2, `handbrake slide ${slideB.toFixed(2)} v ${slideA.toFixed(2)}`);
  assert.ok(Math.abs(b.yaw) > Math.abs(a.yaw), 'handbrake rotates the car more');
});

test('less grip and more drag on grass', () => {
  const road = createVehicleState(0, 0, 0), grass = createVehicleState(0, 0, 0);
  run(road, { throttle: 1 }, 6, { surface: () => 'road' });
  run(grass, { throttle: 1 }, 6, { surface: () => 'grass' });
  assert.ok(forwardSpeed(grass) < forwardSpeed(road));
});

test("can't drive through a fence at top speed, and the hit is reported", () => {
  const col = new CollisionWorld(16);
  col.addSegment(-20, -40, 20, -40, { h: 1, vault: true }); // a low fence across the road, 40 m north
  const s = createVehicleState(0, 0, 0);
  s.vz = -car.top; // flat out
  const impact = run(s, { throttle: 1 }, 3, { collision: col });
  assert.ok(s.z > -40 + 1.9, `stopped short of the fence (front circle): z=${s.z.toFixed(2)}`);
  assert.ok(impact > 20, `impact ${impact.toFixed(1)} m/s`);
  // dt hitches (a 50 ms frame) still can't tunnel
  const t = createVehicleState(0, 0, 0);
  t.vz = -car.top;
  run(t, { throttle: 1 }, 3, { collision: col }, 0.05);
  assert.ok(t.z > -40);
});

test('glancing off a wall turns the car along it instead of sticking', () => {
  const col = new CollisionWorld(16);
  col.addSegment(-100, -30, 100, -30, { h: 3 });
  const s = createVehicleState(0, -22, -1.2); // heading east-north-east, 21° into the wall
  s.vx = 15 * Math.sin(1.2); s.vz = -15 * Math.cos(1.2);
  const impact = run(s, { throttle: 0.6 }, 3, { collision: col });
  assert.ok(impact > 0.5, 'it touched the wall');
  assert.ok(s.x > 35, `slid along the wall to x=${s.x.toFixed(1)}`);
  assert.ok(s.z > -30);
  assert.ok(Math.abs(s.yaw + Math.PI / 2) < 0.15, `turned to run along it (yaw ${s.yaw.toFixed(2)})`);
  assert.ok(forwardSpeed(s) > 10, 'kept most of its speed');
});

test('fitsAt checks the whole body', () => {
  const col = new CollisionWorld(16);
  col.addCircle(0, -1.5, 0.3);
  assert.equal(fitsAt(col, car, 0, 0, 0), false); // post under the bonnet
  assert.equal(fitsAt(col, car, 5, 0, 0), true);
});

test('a handbrake flick then throttle drifts round a corner without spinning or stalling', () => {
  const s = createVehicleState(0, 0, 0);
  s.vz = -18;
  let t = 0, maxSlide = 0;
  for (; t < 0.3; t += 1 / 60) stepVehicle(s, car, { steer: 1, handbrake: true }, 1 / 60);
  for (; t < 1.5; t += 1 / 60) { stepVehicle(s, car, { steer: 1, throttle: 1 }, 1 / 60); maxSlide = Math.max(maxSlide, s.sliding); }
  const turned = -s.yaw * 180 / Math.PI;
  const v = Math.hypot(s.vx, s.vz);
  assert.ok(turned > 60 && turned < 140, `turned ${turned.toFixed(0)}°`);
  assert.ok(v > 12, `kept its speed through the drift: ${v.toFixed(1)} m/s`);
  assert.ok(maxSlide > 5, `it really slid (${maxSlide.toFixed(1)} m/s)`);
  // and it straightens up on its own afterwards
  for (; t < 3.5; t += 1 / 60) stepVehicle(s, car, { throttle: 1 }, 1 / 60);
  assert.ok(Math.abs(sideSpeed(s)) < 1.5, `recovered (side speed ${sideSpeed(s).toFixed(2)})`);
});

test('ramming a parked car shoves it; a van shoves harder than it gets shoved', () => {
  const a = createVehicleState(0, 4, 0), b = createVehicleState(0, 0, Math.PI / 2);
  a.vz = -10; // driving north into b's side
  let impact = 0;
  for (let i = 0; i < 60; i++) {
    stepVehicle(a, car, {}, 1 / 60);
    stepVehicle(b, car, { handbrake: true }, 1 / 60);
    impact = Math.max(impact, carContact(a, car, 1, b, car, 1));
  }
  assert.ok(impact > 8, `hit at ${impact.toFixed(1)} m/s`);
  assert.ok(b.z < -1, `the parked car was shoved north (z ${b.z.toFixed(2)})`);
  assert.ok(Math.abs(forwardSpeed(a)) < 6, 'the rammer lost most of its speed');
  const van = VEHICLE_TYPES.van;
  const c = createVehicleState(0, 4.6, 0), d = createVehicleState(0, 0, Math.PI / 2);
  c.vz = -10;
  for (let i = 0; i < 60; i++) {
    stepVehicle(c, van, {}, 1 / 60);
    stepVehicle(d, car, { handbrake: true }, 1 / 60);
    carContact(c, van, 1.6, d, car, 1);
  }
  assert.ok(d.z < b.z, `a van shoves further (${d.z.toFixed(2)} v ${b.z.toFixed(2)})`);
});

test('cars collide as boxes: a corner into the side between the body circles is pushed out', () => {
  const van = createVehicleState(0, 0, 0);
  const car = createVehicleState(2.6, 1.2, Math.PI / 4); // nose corner 0.46 m into the van's flank
  const T = VEHICLE_TYPES;
  assert.ok(boxOverlap(car, T.car, van, T.van).depth > 0.4);
  carContact(car, T.car, 1, van, T.van, 1.6);
  assert.equal(boxOverlap(car, T.car, van, T.van), null);
  assert.equal(boxOverlap(createVehicleState(0, 0, 0), T.car, createVehicleState(1.8, 0, 0), T.car), null, 'side by side, apart');
});

test('people on foot never push a car about', () => {
  const col = new CollisionWorld();
  const s = createVehicleState(0, 0, 0);
  col.addDynamicCircle(0.9, 0, 0.35, { kind: 'person' }); // someone standing in the driver's door
  col.addDynamicCircle(-0.9, 0.5, 0.35, { kind: 'npc' });
  col.addCircle(-0.9, -1.4, 0.33).kind = 'bin';
  for (let i = 0; i < 30; i++) stepVehicle(s, VEHICLE_TYPES.car, { throttle: 0, steer: 0, handbrake: false }, 1 / 30, { collision: col });
  assert.ok(Math.hypot(s.x, s.z) < 1e-6 && Math.abs(s.yaw) < 1e-6, 'the car stayed put');
});

test('a lamp post can\'t slip into the gap between the body circles', () => {
  const T = VEHICLE_TYPES.car;
  for (const [across, along] of [[0.8, 1.9], [0.85, 0.6], [-0.8, -1.95]]) {
    const col = new CollisionWorld();
    const post = { x: across, z: -along }; // car at the origin facing -z: along = -z, across = +x
    col.addCircle(post.x, post.z, 0.12);
    const s = createVehicleState(0, 0, 0);
    stepVehicle(s, T, { throttle: 0, steer: 0, handbrake: false }, 1 / 30, { collision: col });
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw);
    const dx = post.x - s.x, dz = post.z - s.z;
    const a = Math.abs(dx * rx + dz * rz) - T.width / 2, b = Math.abs(dx * fx + dz * fz) - T.length / 2;
    const gap = Math.hypot(Math.max(0, a), Math.max(0, b)) - (a < 0 && b < 0 ? Math.min(-a, -b) : 0);
    assert.ok(gap > 0.12 - 0.05, `post ${across},${along}: ${gap.toFixed(3)} m from the bodywork`);
  }
});

test('a wall end can\'t poke into the side of a car', () => {
  const col = new CollisionWorld();
  col.addSegment(0.6, 0.2, 3, 0.2); // a garden wall ending 0.28 m inside the car's right flank
  const s = createVehicleState(0, 0, 0);
  stepVehicle(s, VEHICLE_TYPES.car, { throttle: 0, steer: 0, handbrake: false }, 1 / 30, { collision: col });
  const right = s.x + VEHICLE_TYPES.car.width / 2;
  assert.ok(right <= 0.6 + 0.03, `flank at ${right.toFixed(3)}`);
});
