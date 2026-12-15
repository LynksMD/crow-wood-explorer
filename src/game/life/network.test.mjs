import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Network, laneAt, reachable, seeded } from './network.js';
import { parseOSM } from '../../world/osm.js';
import { Projection } from '../../core/geo.js';

// A plus-shaped crossroads: a major road west-east, a minor road north-south, crossing at node 5.
const road = (id, kind, ids, pts, extra = {}) => ({ id, kind, width: kind === 'major' ? 8 : 6, nodeIds: ids, points: pts, oneway: false, ...extra });
const plus = [
  road(1, 'major', [1, 5, 2], [[-50, 0], [0, 0], [50, 0]]),
  road(2, 'minor', [3, 5, 4], [[0, -50], [0, 0], [0, 50]]),
];

test('ways are split where they cross, with a lane each way', () => {
  const net = new Network(plus);
  assert.equal(net.edges.length, 4);
  assert.equal(net.lanes.length, 8);
  const centre = net.nodes.get(5);
  assert.equal(centre.edges.length, 4);
  assert.equal(centre.out.length, 4);
  assert.equal(centre.rank, 3);
  assert.ok(centre.radius > 4, 'a crossroads has a junction box');
  assert.equal(net.nodes.get(1).radius, 0, 'a dead end is not a junction');
});

test('one-way streets only get a lane in the mapped direction (unless pedestrians)', () => {
  const roads = [road(1, 'minor', [1, 2], [[0, 0], [10, 0]], { oneway: true })];
  assert.equal(new Network(roads).lanes.length, 1);
  assert.equal(new Network(roads, { oneway: false }).lanes.length, 2);
});

test('laneAt: positions, direction of travel and keeping left', () => {
  const net = new Network(plus);
  const east = net.lanes.find((l) => l.from.id === 1 && l.to.id === 5); // west → centre, heading east (+x)
  const p = laneAt(east, 20, 2);
  assert.ok(Math.abs(p.x - -30) < 1e-9);
  assert.ok(Math.abs(p.dx - 1) < 1e-9 && Math.abs(p.dz) < 1e-9);
  // heading east, left is north (-z)
  assert.ok(Math.abs(p.z - -2) < 1e-9);
  const west = east.reverse; // centre → west, heading -x; left is south (+z)
  const q = laneAt(west, 20, 2);
  assert.ok(Math.abs(q.x - -20) < 1e-9 && Math.abs(q.z - 2) < 1e-9);
  assert.ok(Math.abs(q.dx + 1) < 1e-9);
  // clamped to the lane's ends
  assert.ok(Math.abs(laneAt(east, -5).x - -50) < 1e-9);
  assert.ok(Math.abs(laneAt(east, 500).x - 0) < 1e-9);
});

test('next(): no U-turn unless it is a dead end; weights steer the choice', () => {
  const net = new Network(plus);
  const rand = seeded(3);
  const inbound = net.lanes.find((l) => l.from.id === 1 && l.to.id === 5);
  const counts = new Map();
  for (let i = 0; i < 300; i++) {
    const n = net.next(inbound, rand, (l) => (l.rank === 3 ? 10 : 1));
    assert.notEqual(n.edge, inbound.edge);
    counts.set(n.to.id, (counts.get(n.to.id) || 0) + 1);
  }
  assert.ok(counts.get(2) > counts.get(3) + counts.get(4), 'mostly straight on along the major road');
  const deadEnd = net.lanes.find((l) => l.from.id === 5 && l.to.id === 2);
  assert.equal(net.next(deadEnd, rand), deadEnd.reverse);
});

test('the real map: traffic and footpath graphs are connected enough to drive and walk', () => {
  const osm = JSON.parse(fs.readFileSync(new URL('../../../public/data/map.osm.json', import.meta.url)));
  const f = parseOSM(osm, new Projection(53.3776, -2.715));
  const bounds = { minX: -560, maxX: 560, minZ: -560, maxZ: 560 };
  const cars = new Network(f.roads, { include: (r) => r.kind === 'major' || r.kind === 'minor', bounds, margin: 400 });
  const feet = new Network(f.roads, { include: (r) => r.kind !== 'major' || r.highway !== 'trunk', bounds, oneway: false });
  assert.ok(cars.lanes.length > 300, `traffic lanes: ${cars.lanes.length}`);
  assert.ok(feet.lanes.length > cars.lanes.length, 'pedestrians have more ways than cars');
  // the biggest connected part of the road graph holds most of the junctions
  let best = 0;
  const done = new Set();
  for (const n of cars.nodes.values()) {
    if (done.has(n)) continue;
    const r = reachable(n);
    for (const m of r) done.add(m);
    best = Math.max(best, r.size);
  }
  assert.ok(best > cars.nodes.size * 0.9, `largest road component ${best} of ${cars.nodes.size}`);
  // a long random drive never gets stuck (every lane leads somewhere)
  const rand = seeded(9);
  let lane = cars.lanes[0];
  for (let i = 0; i < 2000; i++) {
    const n = cars.next(lane, rand);
    assert.ok(n, `stuck at node ${lane.to.id}`);
    assert.equal(n.from, lane.to);
    lane = n;
  }
  // spawning: lanes around the spawn point
  const around = cars.lanesAround(80, -40, 40, 150);
  assert.ok(around.length >= 5, `lanes near spawn: ${around.length}`);
});
