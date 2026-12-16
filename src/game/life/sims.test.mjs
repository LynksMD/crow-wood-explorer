import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Network, laneAt, seeded } from './network.js';
import { TrafficSim, baseLat, cruise, turnAt } from './traffic.js';
import { boxOverlap, VEHICLE_TYPES } from '../vehicleSim.js';
import { WalkerSim } from './walkers.js';
import { CrowSim } from './crows.js';
import { parseOSM } from '../../world/osm.js';
import { Projection } from '../../core/geo.js';

const DT = 1 / 30;
const road = (id, kind, ids, pts, extra = {}) => ({ id, kind, width: kind === 'major' ? 8 : 6, nodeIds: ids, points: pts, oneway: false, ...extra });
// crossroads at node 5: major west–east, minor north–south, each arm 120 m
const plus = () => new Network([
  road(1, 'major', [1, 5, 2], [[-120, 0], [0, 0], [120, 0]]),
  road(2, 'minor', [3, 5, 4], [[0, -120], [0, 0], [0, 120]]),
]);
const laneOf = (net, from, to) => net.lanes.find((l) => l.from.id === from && l.to.id === to);

let real = null;
function realMap() {
  if (real) return real;
  const osm = JSON.parse(fs.readFileSync(new URL('../../../public/data/map.osm.json', import.meta.url)));
  const f = parseOSM(osm, new Projection(53.3776, -2.715));
  const bounds = { minX: -560, maxX: 560, minZ: -560, maxZ: 560 };
  real = {
    f,
    cars: new Network(f.roads, { include: (r) => r.kind === 'major' || r.kind === 'minor', bounds, margin: 400 }),
    feet: new Network(f.roads, { include: (r) => r.highway !== 'trunk' && r.highway !== 'trunk_link' && r.highway !== 'steps', bounds, margin: 60, oneway: false }),
  };
  return real;
}

const minGap = (cars) => {
  let best = Infinity;
  for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
    best = Math.min(best, Math.hypot(cars[i].state.x - cars[j].state.x, cars[i].state.z - cars[j].state.z));
  }
  return best;
};

/* ------------------------------------------------------------------ traffic */

test('traffic: a side-road car gives way to a main-road car, and the box holds one at a time', () => {
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(1) });
  const main = sim.spawn(laneOf(net, 1, 5), 70, { speed: 12 }); // 50 m out, on the major road
  const side = sim.spawn(laneOf(net, 3, 5), 95, { speed: 8 }); // 25 m out, on the minor road
  // both go straight on
  main.next = laneOf(net, 5, 2);
  side.next = laneOf(net, 5, 4);
  let sideEnteredAt = null, mainClearedAt = null;
  for (let i = 0; i < 30 * 20; i++) {
    sim.step(DT);
    const t = i * DT;
    const inBox = (c) => Math.hypot(c.state.x, c.state.z) < net.nodes.get(5).radius;
    assert.ok(!(inBox(main) && inBox(side)), `both in the junction at ${t.toFixed(2)} s`);
    if (side.state.z > -net.nodes.get(5).radius && sideEnteredAt === null) sideEnteredAt = t;
    if (main.state.x > net.nodes.get(5).radius && mainClearedAt === null) mainClearedAt = t;
  }
  assert.ok(mainClearedAt !== null && sideEnteredAt !== null, 'both got through');
  assert.ok(sideEnteredAt > mainClearedAt - 0.5, `side road went at ${sideEnteredAt}, main cleared at ${mainClearedAt}`);
});

test('traffic: indicates the way it\'s about to turn, till it\'s round, and not when it goes straight on', () => {
  const net = plus();
  const inLanes = net.lanes.filter((l) => l.to.radius > 0), seen = new Set();
  for (const a of inLanes) {
    for (const b of a.to.out) {
      if (b === a.reverse) continue;
      const p = laneAt(a, a.len), q = laneAt(b, 0), right = p.dx * q.dz - p.dz * q.dx; // (x right, z towards you: + is a right turn)
      const way = Math.abs(right) < 0.5 ? 0 : Math.sign(right);
      assert.equal(turnAt(a, b), way);
      seen.add(way);
      const sim = new TrafficSim(net, { rand: () => 0.5 }), car = sim.spawn(a, a.len - 40);
      car.next = b;
      const said = [];
      for (let i = 0; i < 30 * 25 && !(car.lane === b && car.s > 20); i++) { sim.step(DT); if (car.lane === a || car.lane === b) said.push(car.signal); }
      assert.ok(car.lane === b && car.s > 20);
      assert.equal(said[0], 0, 'not from miles back');
      assert.equal(said.at(-1), 0, 'cancelled once it\'s round');
      assert.deepEqual([...new Set(said)].filter(Boolean), way ? [way] : []);
    }
  }
  assert.equal(seen.size, 3, 'left, right and straight on');
});

test('traffic: queues behind a stopped car without touching it, then moves off', () => {
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(2) });
  const lane = laneOf(net, 1, 5);
  const lead = sim.spawn(lane, 60, { speed: 0 });
  const back = sim.spawn(lane, 20, { speed: 12 });
  // the lead car is held by an obstacle (someone in the road) for 6 s
  const p = laneAt(lane, 70, 2);
  for (let i = 0; i < 30 * 6; i++) {
    sim.step(DT, { obstacles: [{ x: p.x, z: p.z, r: 0.4, kind: 'player' }] });
    assert.ok(minGap(sim.cars) > lead.T.length + 0.5, `cars touched at step ${i}`);
  }
  assert.ok(back.speed < 0.3 && lead.speed < 0.3, 'both stopped');
  assert.equal(lead.blockedBy, 'player');
  assert.ok(sim.events.some((e) => e.type === 'honk' && e.car === lead), 'the lead car honked at the person in the road');
  for (let i = 0; i < 30 * 6; i++) sim.step(DT);
  assert.ok(back.speed > 3, 'moving again once the road is clear');
});

test('traffic: another player online standing in the lane doesn\'t hold it up for good, and isn\'t honked at', () => {
  // (they can't see this game's traffic, so they'll never step aside: it goes round, or goes anyway)
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(5) });
  const lane = laneOf(net, 1, 5);
  const car = sim.spawn(lane, 10, { speed: 10 });
  const q = laneAt(lane, 35, 2);
  const remote = [{ x: q.x, z: q.z, r: 0.45, kind: 'remote' }];
  let maxWait = 0;
  for (let i = 0; i < 30 * 20; i++) { sim.step(DT, { obstacles: remote }); maxWait = Math.max(maxWait, car.waited); }
  assert.ok(car.s > 45 || car.lane !== lane, `got past (s ${car.s.toFixed(1)}, waited up to ${maxWait.toFixed(1)} s)`);
  assert.ok(!sim.events.some((e) => e.type === 'honk' || e.type === 'shout'), 'no honking or shouting at them');
});

test('traffic: edges round a car parked at the kerb', () => {
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(3) });
  const lane = laneOf(net, 1, 5);
  const car = sim.spawn(lane, 10, { speed: 10 });
  // parked against the left kerb 40 m on (three circles along the road)
  const parked = [30, 31.2, 32.4].map((s) => { const q = laneAt(lane, s, 3.0); return { x: q.x, z: q.z, r: 0.95, kind: 'static' }; });
  let closest = Infinity;
  for (let i = 0; i < 30 * 8; i++) {
    sim.step(DT, { obstacles: parked });
    for (const o of parked) closest = Math.min(closest, Math.hypot(car.state.x - o.x, car.state.z - o.z));
  }
  assert.ok(car.s > 60 || car.lane !== lane, 'got past');
  assert.ok(closest > 0.95 + 0.6, `passed with ${closest.toFixed(2)} m between centres`);
});

test('traffic: a knocked car skids to a stop, complains, then drives on', () => {
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(4) });
  const car = sim.spawn(laneOf(net, 1, 5), 40, { speed: 9 });
  car.state.vx = 2; car.state.vz = 6; car.state.yawRate = 1.2;
  sim.knock(car, 0.6);
  assert.equal(car.mode, 'knocked');
  for (let i = 0; i < 30 * 12; i++) sim.step(DT);
  assert.equal(car.mode, 'drive');
  const types = sim.events.map((e) => e.type);
  assert.ok(types.includes('crash') && types.includes('honk') && types.includes('shout'));
  const x0 = car.state.x;
  for (let i = 0; i < 30 * 5; i++) sim.step(DT);
  assert.ok(Math.hypot(car.state.x - x0, 0) > 5 || car.lane !== laneOf(net, 1, 5), 'drove on');
});

test('traffic: 14 cars on the real roads for two minutes: nobody stuck for long, no crashes', () => {
  const { cars: net } = realMap();
  const rand = seeded(7);
  const sim = new TrafficSim(net, { rand });
  // all on the biggest roads near the middle of the map
  const lanes = net.lanesAround(0, 0, 0, 300).filter((l) => l.rank >= 2 && l.len > 30);
  while (sim.cars.length < 14) {
    const l = lanes[Math.floor(rand() * lanes.length)];
    const s = 5 + rand() * (l.len - 10);
    const p = laneAt(l, s, 1.5);
    if (sim.cars.every((c) => Math.hypot(c.state.x - p.x, c.state.z - p.z) > 15)) sim.spawn(l, s, { van: rand() < 0.2 });
  }
  const dist = new Map(sim.cars.map((c) => [c, 0]));
  const worstStuck = new Map();
  let minSeen = Infinity, ghosts = 0, worstPair = '';
  for (let i = 0; i < 30 * 120; i++) {
    const before = sim.cars.map((c) => [c.state.x, c.state.z]);
    sim.step(DT);
    sim.cars.forEach((c, k) => {
      dist.set(c, dist.get(c) + Math.hypot(c.state.x - before[k][0], c.state.z - before[k][1]));
      worstStuck.set(c, Math.max(worstStuck.get(c) || 0, c.waited));
      if (c.ghost > 2.95) ghosts++;
    });
    // body circles of two cars overlapping = a crash (creeping out of a jam included)
    for (let a = 0; a < sim.cars.length; a++) for (let b = a + 1; b < sim.cars.length; b++) {
      const A = sim.cars[a], B = sim.cars[b];
      for (const ka of A.T.circles) for (const kb of B.T.circles) {
        const ax = A.state.x - Math.sin(A.state.yaw) * ka, az = A.state.z - Math.cos(A.state.yaw) * ka;
        const bx = B.state.x - Math.sin(B.state.yaw) * kb, bz = B.state.z - Math.cos(B.state.yaw) * kb;
        const ratio = Math.hypot(ax - bx, az - bz) / (A.T.radius + B.T.radius);
        if (ratio < minSeen) { minSeen = ratio; worstPair = `t=${(i * DT).toFixed(1)} #${A.id} ${A.mode} ${A.speed.toFixed(1)} m/s ${A.lane.from.id}->${A.lane.to.id} vs #${B.id} ${B.mode} ${B.speed.toFixed(1)} m/s ${B.lane.from.id}->${B.lane.to.id} at ${A.state.x.toFixed(0)},${A.state.z.toFixed(0)}`; }
      }
    }
  }
  const moved = [...dist.values()];
  assert.ok(moved.every((d) => d > 150), `distance driven: ${moved.map((d) => d.toFixed(0)).join(', ')}`);
  assert.ok([...worstStuck.values()].every((w) => w < 20), `longest waits: ${[...worstStuck.values()].map((w) => w.toFixed(1)).join(', ')}`);
  // circles may brush (0.95+0.95 is generous for a car's width), but never sit inside each other
  assert.ok(ghosts <= 4, `${ghosts} jams needed the last-resort creep`);
  assert.ok(minSeen > 0.55, `closest approach ${minSeen.toFixed(2)} of the circles' sum: ${worstPair}`);
});

test('traffic: 45 cars crammed onto the estate roads for three minutes: never inside each other, nobody stuck for good', () => {
  const { cars: net } = realMap();
  for (const seed of [1, 3]) {
    const rand = seeded(seed);
    const sim = new TrafficSim(net, { rand });
    // side roads too (Ireland Street / Barnes Road is where queues knot up)
    const lanes = net.lanesAround(0, 0, 0, 250).filter((l) => l.rank >= 1 && l.len > 20);
    while (sim.cars.length < 45) {
      const l = lanes[Math.floor(rand() * lanes.length)];
      const s = 4 + rand() * (l.len - 8);
      const p = laneAt(l, s, 1.5);
      if (sim.cars.every((c) => Math.hypot(c.state.x - p.x, c.state.z - p.z) > 9)) sim.spawn(l, s, { van: rand() < 0.22 });
    }
    const dist = new Map(sim.cars.map((c) => [c, 0]));
    let worst = 0, where = '';
    for (let i = 0; i < 30 * 180; i++) {
      const before = sim.cars.map((c) => [c.state.x, c.state.z]);
      sim.step(DT);
      sim.cars.forEach((c, k) => dist.set(c, dist.get(c) + Math.hypot(c.state.x - before[k][0], c.state.z - before[k][1])));
      for (let a = 0; a < sim.cars.length; a++) for (let b = a + 1; b < sim.cars.length; b++) {
        const A = sim.cars[a], B = sim.cars[b];
        const o = boxOverlap(A.state, A.T, B.state, B.T);
        if (o && o.depth > worst) { worst = o.depth; where = `seed ${seed} t=${(i * DT).toFixed(1)} #${A.id} vs #${B.id} at ${A.state.x.toFixed(0)},${A.state.z.toFixed(0)}`; }
      }
    }
    assert.ok(worst < 0.05, `cars ${worst.toFixed(2)} m inside each other: ${where}`);
    const least = Math.min(...dist.values());
    assert.ok(least > 400, `seed ${seed}: a car only drove ${least.toFixed(0)} m in three minutes (jammed)`);
  }
});

test('traffic: a car that has given up waiting still stops at another car\'s bodywork', () => {
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(6) });
  const lane = laneOf(net, 1, 5);
  const lead = sim.spawn(lane, 40, { speed: 0 });
  const back = sim.spawn(lane, 35.5, { speed: 0 }); // 0.4 m between the bumpers
  lead.mode = 'shaken'; lead.t = -1e9; // the lead car isn't going anywhere
  back.waited = 11; // past the point where it stops deferring to the car in front
  for (let i = 0; i < 30 * 8; i++) {
    sim.step(DT);
    const o = boxOverlap(back.state, back.T, lead.state, lead.T);
    assert.ok(!o || o.depth < 0.05, `drove ${o?.depth.toFixed(2)} m into the car in front at step ${i}`);
  }
  assert.ok(back.ghost !== 0 || back.waited > 0, 'it did try to creep on');
});

test('traffic: a stopped car doesn\'t turn on the spot (its corners would swing into parked cars)', () => {
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(6) });
  const lane = laneOf(net, 1, 5);
  const lead = sim.spawn(lane, 40, { speed: 0 });
  const back = sim.spawn(lane, 35.5, { speed: 0 }); // 0.4 m between the bumpers: it can't pull up any closer
  lead.mode = 'shaken'; lead.t = -1e9; // the lead car isn't going anywhere
  back.state.yaw += 0.3; // knocked a little off its line
  const yaw0 = back.state.yaw;
  let stoppedFrames = 0;
  for (let i = 0; i < 30 * 4; i++) {
    sim.step(DT);
    if (back.speed !== 0) continue;
    stoppedFrames++;
    assert.ok(Math.abs(back.state.yaw - yaw0) < 1e-9, `turned ${(back.state.yaw - yaw0).toFixed(3)} rad while stopped at step ${i}`);
  }
  assert.ok(stoppedFrames > 60, `it was stopped for ${stoppedFrames} frames`);
});

/** A car or van stopped square in a lane (abandoned, or yours left in the road), given as Life.js gives it: circles and a box. */
function stoppedInLane(lane, s, { van = true } = {}) {
  const T = VEHICLE_TYPES[van ? 'van' : 'car'];
  const p = laneAt(lane, s, baseLat(lane));
  const yaw = Math.atan2(-p.dx, -p.dz);
  const body = { x: p.x, z: p.z, yaw, T };
  const obstacles = T.circles.map((k) => ({ x: p.x - Math.sin(yaw) * k, z: p.z - Math.cos(yaw) * k, r: T.radius, kind: 'static', vx: 0, vz: 0 }));
  return { body, obstacles, rear: s - T.length / 2, front: s + T.length / 2 };
}

/** Drives `car` on until it's well past `parked`: when it got by (or null), and how far its body ever went into it. */
function drivePast(sim, car, lane, parked, seconds) {
  let worst = 0, past = null, ghosted = false;
  for (let i = 0; i < 30 * seconds && past === null; i++) {
    sim.step(DT, { obstacles: parked.obstacles, bodies: [parked.body] });
    const o = boxOverlap(car.state, car.T, parked.body, parked.body.T);
    if (o) worst = Math.max(worst, o.depth);
    if (car.ghost > 0) ghosted = true;
    if (car.lane !== lane || car.s - car.T.length / 2 > parked.front + 1) past = i * DT;
  }
  return { past, worst, ghosted };
}

test('traffic: pulls out round a van stopped square in its lane, without driving into it', () => {
  for (const [from, to, van] of [[1, 5, true], [1, 5, false], [3, 5, true]]) { // main road and side road
    const net = plus();
    const sim = new TrafficSim(net, { rand: seeded(8) });
    const lane = laneOf(net, from, to);
    const parked = stoppedInLane(lane, 60, { van });
    const car = sim.spawn(lane, 20, { speed: cruise(lane) });
    const { past, worst, ghosted } = drivePast(sim, car, lane, parked, 20);
    const what = `${van ? 'van' : 'car'} on ${from}->${to}`;
    assert.ok(past !== null && past < 9, `${what}: got past at ${past?.toFixed(1)} s (stuck at s ${car.s.toFixed(1)}, lat ${car.lat.toFixed(2)}, ${car.blockedBy})`);
    assert.ok(!ghosted, `${what}: needed the last-resort creep to get by`);
    assert.ok(worst < 0.05, `${what}: drove ${worst.toFixed(2)} m into it`);
  }
});

test('traffic: a car already stopped right behind a van that won\'t move pulls out round it', () => {
  // (queued behind it at the usual gap, say, before it broke down: a stopped car doesn't steer, so it has to creep)
  for (const van of [true, false]) {
    const net = plus();
    const sim = new TrafficSim(net, { rand: seeded(9) });
    const lane = laneOf(net, 1, 5);
    const parked = stoppedInLane(lane, 60, { van });
    const car = sim.spawn(lane, parked.rear - 2.2 - VEHICLE_TYPES.car.length / 2, { speed: 0 }); // 2.2 m between the bumpers
    const { past, worst, ghosted } = drivePast(sim, car, lane, parked, 20);
    const what = van ? 'van' : 'car';
    assert.ok(past !== null && past < 10, `${what}: got past at ${past?.toFixed(1)} s (stuck at s ${car.s.toFixed(1)}, lat ${car.lat.toFixed(2)}, ${car.blockedBy})`);
    assert.ok(!ghosted, `${what}: needed the last-resort creep to get by`);
    assert.ok(worst < 0.05, `${what}: drove ${worst.toFixed(2)} m into it`);
  }
});

test('traffic: gets by the van parked at the kerb on the bend in Bancroft Road without stopping or touching it', () => {
  // (a real parked slot that, in the browser, stopped cars nose-to-corner with it for good)
  const { cars: net } = realMap();
  const lane = laneOf(net, 271202110, 271202259);
  const T = VEHICLE_TYPES.van, slot = { x: 169.891, z: -6.551, yaw: -0.1085, T };
  const parked = { body: slot, obstacles: T.circles.map((k) => ({ x: slot.x - Math.sin(slot.yaw) * k, z: slot.z - Math.cos(slot.yaw) * k, r: T.radius, kind: 'static' })), front: 85 + T.length / 2 };
  for (const [s, speed, dt] of [[40, 6.8, DT], [60, 6.8, DT], [70, 8.5, DT], [60, 6.8, 1 / 45]]) {
    const sim = new TrafficSim(net, { rand: seeded(10) });
    const car = sim.spawn(lane, s, { speed });
    let worst = 0, stopped = 0, past = null;
    for (let i = 0; i * dt < 20 && past === null; i++) {
      sim.step(dt, { obstacles: parked.obstacles, bodies: [slot] });
      const o = boxOverlap(car.state, car.T, slot, T);
      if (o) worst = Math.max(worst, o.depth);
      if (car.speed < 0.3) stopped += dt;
      if (car.lane !== lane || car.s - car.T.length / 2 > parked.front + 1) past = i * dt;
    }
    const what = `from s ${s} at ${speed} m/s, ${Math.round(1 / dt)} fps`;
    assert.ok(past !== null && stopped < 1, `${what}: got past at ${past?.toFixed(1)} s, stopped for ${stopped.toFixed(1)} s (at s ${car.s.toFixed(1)})`);
    assert.ok(worst < 0.01, `${what}: drove ${worst.toFixed(3)} m into it`);
  }
});

/** A 6 m estate road with cars parked along the kerbs (distances along it), as in the game. */
function parkedRoad(left, right = []) {
  const net = new Network([road(1, 'minor', [1, 2], [[-100, 0], [100, 0]])]);
  const A = laneOf(net, 1, 2), B = laneOf(net, 2, 1), T = VEHICLE_TYPES.car, obstacles = [], bodies = [];
  for (const [lane, at] of [[A, left], [B, right]]) for (const s of at) {
    const p = laneAt(lane, s, 2.02), yaw = Math.atan2(-p.dx, -p.dz);
    bodies.push({ x: p.x, z: p.z, yaw, T });
    for (const k of T.circles) obstacles.push({ x: p.x - Math.sin(yaw) * k, z: p.z - Math.cos(yaw) * k, r: T.radius, vx: 0, vz: 0, kind: 'static' });
  }
  return { sim: new TrafficSim(net, { rand: seeded(1) }), A, B, ctx: { obstacles, bodies } };
}

test('traffic: meeting at parked cars, the side they\'re on gives way and everyone gets through', () => {
  // (with cars down both sides there's only room for another car, not a van)
  for (const [name, right, van] of [['one side', [], true], ['both sides', [128, 134, 140], false]]) {
    const { sim, A, B, ctx } = parkedRoad([60, 66, 72], right);
    const ours = (van ? [40, 28] : [40]).map((s) => sim.spawn(A, s, { speed: 6 }));
    const theirs = (van ? [103, 91] : [103]).map((s, i) => sim.spawn(B, s, { speed: 6, van: van && i === 0 }));
    const done = new Map();
    for (let i = 0; i < 30 * 60 && done.size < sim.cars.length; i++) {
      sim.step(DT, ctx);
      for (const c of ours) if (!done.has(c) && c.state.x > -15) done.set(c, i * DT);
      for (const c of theirs) if (!done.has(c) && c.state.x < -55) done.set(c, i * DT);
      for (const c of sim.cars) for (const b of ctx.bodies) {
        const o = boxOverlap(c.state, c.T, b, b.T);
        assert.ok(!o || o.depth < 0.05, `${name}: ${o?.depth.toFixed(2)} m into a parked car`);
      }
    }
    assert.equal(done.size, sim.cars.length, `${name}: ${done.size} of ${sim.cars.length} got through`);
    if (!right.length) assert.ok(Math.max(...theirs.map((c) => done.get(c))) < Math.min(...ours.map((c) => done.get(c))), 'the clear side went first');
  }
});

test('traffic: a car that can\'t get anywhere is counted as jammed, unless it\'s somebody in the road', () => {
  for (const [kind, held] of [['static', false], ['player', true]]) {
    const net = plus(), sim = new TrafficSim(net, { rand: seeded(4) }), lane = laneOf(net, 1, 5);
    const front = sim.spawn(lane, 40, { speed: 5 }), behind = sim.spawn(lane, 30, { speed: 5 });
    // (a solid block right across the road: no way round it)
    const p = laneAt(lane, 55, 0);
    const obstacles = [-6, -4, -2, 0, 2, 4, 6].map((z) => ({ x: p.x, z: p.z + z, r: 1.2, vx: 0, vz: 0, kind }));
    for (let i = 0; i < 30 * 30; i++) sim.step(DT, { obstacles });
    assert.ok(front.still > 10, `${kind}: still for ${front.still.toFixed(1)} s`);
    assert.equal(sim.heldUp(front), held, kind);
    if (held) assert.ok(sim.heldUp(behind), 'and so is the queue behind it');
  }
});

/* ------------------------------------------------------------------ walkers */

const pavement = () => ({ left: 1.8, right: 1.8, verge: 0 });

test('walkers: stay on their pavement or path while wandering the real map', () => {
  const { feet: net } = realMap();
  const rand = seeded(11);
  const sim = new WalkerSim(net, { rand, sidewalkOf: pavement });
  const lanes = net.lanesAround(0, 0, 0, 250);
  for (let i = 0; i < 30; i++) {
    const l = lanes[Math.floor(rand() * lanes.length)];
    sim.spawn(l, rand() * l.len, { dog: i % 3 === 0 });
  }
  let worst = 0, dogWorst = 0, off = 0, samples = 0;
  const start = sim.walkers.map((w) => [w.x, w.z]);
  for (let i = 0; i < 30 * 90; i++) {
    sim.step(DT, {});
    for (const w of sim.walkers) {
      const p = laneAt(w.lane, w.s, w.lat);
      const d = Math.hypot(w.x - p.x, w.z - p.z);
      worst = Math.max(worst, d);
      samples++;
      if (d > 2.5) off++;
      if (w.dog) dogWorst = Math.max(dogWorst, Math.hypot(w.dog.x - w.x, w.dog.z - w.z));
    }
  }
  // crossing to the other pavement at a junction puts the body up to a road's width (plus
  // pavements) behind its target for a moment; any longer, or further, means it left the path
  assert.ok(worst < 13, `furthest from the path: ${worst.toFixed(2)} m`);
  assert.ok(off / samples < 0.04, `${((off / samples) * 100).toFixed(1)}% of the time more than 2.5 m off the path`);
  assert.ok(dogWorst <= 1.9 + 1e-6, `dog strayed ${dogWorst.toFixed(2)} m from its walker`);
  const moved = sim.walkers.map((w, i) => Math.hypot(w.x - start[i][0], w.z - start[i][1]));
  assert.ok(moved.filter((d) => d > 10).length > 20, 'most walkers went somewhere');
});

test('walkers: a car theft nearby sends them running and shouting; a car coming at them makes them dive', () => {
  const net = plus();
  const sim = new WalkerSim(net, { rand: seeded(12), sidewalkOf: pavement });
  const a = sim.spawn(laneOf(net, 1, 5), 50, { dog: true });
  for (let i = 0; i < 10; i++) sim.step(DT, {});
  sim.step(DT, { alarm: { x: a.x + 8, z: a.z, r: 30, kind: 'theft' } });
  assert.equal(a.mode, 'flee');
  assert.ok(sim.events.some((e) => e.type === 'shout' && e.walker === a));
  assert.ok(sim.events.some((e) => e.type === 'bark'));
  for (let i = 0; i < 30; i++) sim.step(DT, {});
  assert.ok(a.speed > 3, 'running');

  const b = sim.spawn(laneOf(net, 3, 5), 40);
  for (let i = 0; i < 10; i++) sim.step(DT, {});
  // a car coming straight at b at 15 m/s from 12 m
  const car = { x: b.x + 12, z: b.z, vx: -15, vz: 0, r: 1.2, reckless: true };
  sim.step(DT, { cars: [car] });
  assert.equal(b.mode, 'dodge');
  const x0 = b.x, z0 = b.z;
  for (let i = 0; i < 12; i++) sim.step(DT, {});
  assert.ok(Math.hypot(b.x - x0, b.z - z0) > 1.2, 'dived out of the way');
});

test('walkers: hit by a car they go down, get up, and run off', () => {
  const net = plus();
  const sim = new WalkerSim(net, { rand: seeded(13), sidewalkOf: pavement });
  const w = sim.spawn(laneOf(net, 1, 5), 30);
  sim.step(DT, { cars: [{ x: w.x + 0.8, z: w.z, vx: -9, vz: 0, r: 1 }] });
  assert.equal(w.mode, 'down');
  for (let i = 0; i < 30; i++) sim.step(DT, {});
  assert.ok(w.fall > 0.9, 'on the ground');
  for (let i = 0; i < 30 * 4; i++) sim.step(DT, {});
  assert.ok(w.mode === 'flee' || w.mode === 'walk');
  assert.ok(w.fall < 0.2, 'back on their feet');
  assert.ok(sim.events.some((e) => e.type === 'hit') && sim.events.some((e) => e.type === 'shout'));
});

test('walkers: punched they stagger back and run off shouting; kicked they go down on their back', () => {
  const net = plus();
  const sim = new WalkerSim(net, { rand: seeded(14), sidewalkOf: pavement });
  const a = sim.spawn(laneOf(net, 1, 5), 50, { dog: true });
  for (let i = 0; i < 10; i++) sim.step(DT, {});
  const x0 = a.x;
  // punched from the west, going east (+x)
  assert.equal(sim.strike(a, 2.4, 0, false), true);
  assert.equal(a.mode, 'reel');
  assert.ok(sim.events.some((e) => e.type === 'shout' && e.walker === a), 'says something');
  assert.ok(sim.events.some((e) => e.type === 'bark'), 'the dog barks');
  sim.events.length = 0;
  for (let i = 0; i < 6; i++) sim.step(DT, {});
  assert.ok(a.x > x0 + 0.15, `knocked back east (${(a.x - x0).toFixed(2)} m)`);
  assert.ok(a.fall > 0.05 && a.fall < 0.4 && a.fallBack, 'rocked back on their heels, not over');
  for (let i = 0; i < 30; i++) sim.step(DT, {});
  assert.equal(a.mode, 'flee');
  for (let i = 0; i < 30; i++) sim.step(DT, {});
  assert.ok(a.speed > 3, 'running');
  assert.ok(a.fall < 0.05, 'upright');
  // heading east along the road: they ran away from the punch, not back past it
  assert.ok(-Math.sin(a.yaw) > 0.5, `running away (heading ${a.yaw.toFixed(2)})`);

  const b = sim.spawn(laneOf(net, 3, 5), 40);
  for (let i = 0; i < 10; i++) sim.step(DT, {});
  assert.equal(sim.strike(b, 0, -4.2, true), true);
  assert.equal(b.mode, 'down');
  assert.equal(sim.strike(b, 0, -4.2, true), false, 'not again while they\'re down');
  for (let i = 0; i < 30; i++) sim.step(DT, {});
  assert.ok(b.fall > 0.9 && b.fallBack, 'flat on their back');
  sim.events.length = 0;
  for (let i = 0; i < 30 * 4; i++) sim.step(DT, {});
  assert.ok(b.mode === 'flee' || b.mode === 'walk');
  assert.ok(sim.events.some((e) => e.type === 'shout' && e.walker === b), 'complains once they\'re up');
});

test('walkers: a fight nearby sends people running', () => {
  const net = plus();
  const sim = new WalkerSim(net, { rand: seeded(15), sidewalkOf: pavement });
  const a = sim.spawn(laneOf(net, 1, 5), 50);
  for (let i = 0; i < 10; i++) sim.step(DT, {});
  sim.step(DT, { alarm: { x: a.x + 6, z: a.z, r: 16, kind: 'fight' } });
  assert.equal(a.mode, 'flee');
  assert.ok(sim.events.some((e) => e.type === 'shout' && e.walker === a));
});

/* -------------------------------------------------------------------- crows */

test('crows: running at a flock puts it up as a ripple; it circles, then lands again', () => {
  const sim = new CrowSim({ sites: [{ x: 0, z: 0 }, { x: 60, z: 0 }], perches: [], rand: seeded(21), flockSize: [10, 10] });
  const f = sim.flocks[0];
  const player = { x: -20, z: 0, speed: 5, kind: 'player' };
  for (let i = 0; i < 30 * 2; i++) sim.step(DT, { focus: player, threats: [player] }); // feeding, far off
  assert.equal(f.state, 'ground');
  // run in
  let tookOffAt = null;
  const launches = [];
  for (let i = 0; i < 30 * 6; i++) {
    if (player.x < -4) player.x += 5 * DT;
    sim.step(DT, { focus: player, threats: [player] });
    if (f.state === 'air' && tookOffAt === null) tookOffAt = i * DT;
    for (const b of f.birds) if (b.launched && !launches.includes(b)) launches.push(b);
  }
  assert.ok(tookOffAt !== null, 'flock took off');
  assert.ok(sim.events.some((e) => e.type === 'takeoff' && e.startled));
  // nearer birds (to where the player was) went first
  const high = f.birds.filter((b) => b.y > 6).length;
  assert.ok(high >= 8, `${high} birds up high`);
  // walk away; they come back down
  player.x = -80; player.speed = 1.2;
  for (let i = 0; i < 30 * 40 && f.state !== 'ground' && f.state !== 'perch'; i++) sim.step(DT, { focus: { x: 0, z: 0 }, threats: [player] });
  assert.ok(f.state === 'ground' || f.state === 'perch', `landed again (state ${f.state})`);
  assert.ok(f.birds.every((b) => b.y < 0.2 && (b.mode === 'ground' || b.mode === 'perch')));
});

test('crows: someone strolling past at a distance doesn\'t bother them', () => {
  const sim = new CrowSim({ sites: [{ x: 0, z: 0 }], rand: seeded(22), flockSize: [8, 8] });
  const f = sim.flocks[0];
  f.restless = 1e9;
  const walker = { x: -30, z: 7, speed: 1.3, kind: 'player' };
  for (let i = 0; i < 30 * 45; i++) {
    walker.x += 1.3 * DT;
    sim.step(DT, { focus: walker, threats: [walker] });
  }
  assert.equal(f.state, 'ground');
});

test('crows: the ripple starts on the side the threat came from', () => {
  const sim = new CrowSim({ sites: [{ x: 0, z: 0 }], rand: seeded(23), flockSize: [11, 11] });
  const f = sim.flocks[0];
  const dog = { x: -6, z: 0, speed: 2, kind: 'dog' };
  sim.step(DT, { focus: dog, threats: [dog] });
  assert.equal(f.state, 'air');
  const sorted = [...f.birds].sort((a, b) => a.delay - b.delay);
  const meanX = (list) => list.reduce((s, b) => s + b.x, 0) / list.length;
  assert.ok(meanX(sorted.slice(0, 3)) < meanX(sorted.slice(-3)), 'nearest go first');
});

test('walkers: step round a car parked across their pavement, never through it', () => {
  const net = plus();
  const sim = new WalkerSim(net, { rand: seeded(21), sidewalkOf: pavement });
  const lane = laneOf(net, 3, 5);
  const w = sim.spawn(lane, 20);
  // a car's three body circles right on the walker's line, 15 m ahead (mounted on the pavement)
  const blockers = [33.8, 35, 36.2].map((s) => { const q = laneAt(lane, s, w.lat); return { x: q.x, z: q.z, r: 0.95 }; });
  let closest = Infinity;
  for (let i = 0; i < 30 * 25; i++) {
    sim.step(DT, { blockers });
    for (const b of blockers) closest = Math.min(closest, Math.hypot(w.x - b.x, w.z - b.z) - b.r);
  }
  assert.ok(closest >= 0.3 - 1e-6, `got within ${closest.toFixed(2)} m of the bodywork`);
  assert.ok(w.s > 40 || w.lane !== lane, 'got past (or turned back)');
});

test('traffic: a car knocked into another shoves it by mass and knocks it off its line too', () => {
  const net = plus();
  const sim = new TrafficSim(net, { rand: seeded(5) });
  const lane = laneOf(net, 1, 5);
  const front = sim.spawn(lane, 40, { speed: 0 });
  const back = sim.spawn(lane, 34, { speed: 0 }); // 1.9 m of road between the bumpers
  sim.knock(back, 1);
  const fx = -Math.sin(back.state.yaw), fz = -Math.cos(back.state.yaw);
  back.state.vx = fx * 12; back.state.vz = fz * 12; // shunted forward at 27 mph
  const x0 = front.state.x, z0 = front.state.z;
  for (let i = 0; i < 30 * 2; i++) sim.step(DT, {});
  assert.notEqual(front.mode, 'drive', 'the one it hit was knocked off its line');
  assert.ok(Math.hypot(front.state.x - x0, front.state.z - z0) > 1, 'and pushed along');
  const gap = Math.hypot(front.state.x - back.state.x, front.state.z - back.state.z);
  assert.ok(gap > (front.T.length + back.T.length) / 2 - 0.05, `not inside each other (${gap.toFixed(2)} m apart)`);
});

test('walkers: two who bump give half the way each, and step round each other', () => {
  const net = plus();
  const sim = new WalkerSim(net, { rand: seeded(31), sidewalkOf: pavement });
  const a = sim.spawn(laneOf(net, 3, 5), 30);
  const b = sim.spawn(laneOf(net, 3, 5), 30);
  b.x = a.x + 0.1; b.z = a.z; // right on top of each other
  sim.step(DT, {});
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 0.6 - 1e-6, 'pushed apart');
  // a character standing in the way on the path: they swerve round
  const w = sim.spawn(laneOf(net, 5, 4), 10);
  const q = laneAt(w.lane, 16, w.lat);
  let closest = Infinity;
  for (let i = 0; i < 30 * 8; i++) { sim.step(DT, { people: [{ x: q.x, z: q.z }] }); closest = Math.min(closest, Math.hypot(w.x - q.x, w.z - q.z)); }
  assert.ok(closest > 0.45, `passed ${closest.toFixed(2)} m from them`);
});
