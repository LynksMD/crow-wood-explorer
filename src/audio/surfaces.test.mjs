import { test } from 'node:test';
import assert from 'node:assert/strict';
import { surfaceAt, zoneAt, treesNear, areaAt } from './surfaces.js';
import { RoadIndex } from '../world/roadIndex.js';

const square = (x0, z0, x1, z1) => [[[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]]];

/** A tiny map: a main road along z = 0, an estate street, a park path, a wood and a car park. */
function fakeWorld() {
  const roads = [
    { points: [[-500, 0], [500, 0]], kind: 'major', width: 9, surface: 'asphalt' },
    { points: [[0, 0], [0, 80]], kind: 'minor', width: 6 },
    { points: [[100, 100], [200, 100]], kind: 'path', width: 2.4, surface: 'asphalt' },
    { points: [[100, 140], [200, 140]], kind: 'dirt', width: 2.3, surface: 'dirt' },
    { points: [[100, 160], [200, 160]], kind: 'path', width: 2, surface: 'gravel' },
    { points: [[300, 300], [380, 300]], kind: 'dirt', width: 2, surface: 'ground' }, // inside the wood
  ];
  const areas = [
    { kind: 'park', rings: square(50, 50, 450, 450), area: 160000 },
    { kind: 'wood', rings: square(250, 250, 400, 400), area: 22500 },
    { kind: 'parking', rings: square(60, 200, 90, 230), area: 900 },
  ];
  const trees = [];
  for (let x = 255; x < 400; x += 6) for (let z = 255; z < 400; z += 6) trees.push({ x, z });
  return { features: { roads, areas, trees }, roadIndex: new RoadIndex(roads), heightAt: () => 0 };
}

test('the smallest area wins', () => {
  const w = fakeWorld();
  assert.equal(areaAt(w, 300, 300).kind, 'wood');
  assert.equal(areaAt(w, 120, 120).kind, 'park');
  assert.equal(areaAt(w, 700, 700), null);
});

test('footstep surfaces: roads and paths, paths in the woods, open grass, car parks, platforms', () => {
  const w = fakeWorld();
  assert.equal(surfaceAt(w, 10, 1), 'hard', 'the main road');
  assert.equal(surfaceAt(w, 150, 100), 'hard', 'a tarmac park path');
  assert.equal(surfaceAt(w, 150, 140), 'gravel', 'an earth path in the open park');
  assert.equal(surfaceAt(w, 150, 160), 'gravel', 'a gravel path');
  assert.equal(surfaceAt(w, 340, 300), 'soft', 'an earth path in the wood');
  assert.equal(surfaceAt(w, 330, 330), 'soft', 'off the path in the wood');
  assert.equal(surfaceAt(w, 150, 120), 'grass', 'the open park');
  assert.equal(surfaceAt(w, 75, 215), 'hard', 'the car park');
  assert.equal(surfaceAt(w, 150, 120, 0.6), 'wood', 'standing on something');
});

test('surfaces are cached per world, and worlds do not share a cache', () => {
  const a = fakeWorld(), b = fakeWorld();
  b.features.areas = [];
  assert.equal(surfaceAt(a, 75, 215), 'hard');
  assert.equal(surfaceAt(b, 75, 215), 'grass');
  assert.equal(surfaceAt(a, 75, 215), 'hard');
});

test('trees are counted round a point', () => {
  const w = fakeWorld();
  assert.ok(treesNear(w, 320, 320) > 40);
  assert.equal(treesNear(w, 120, 120), 0);
});

test('zones: woods, the main road, the estate street and the open park', () => {
  const w = fakeWorld();
  const wood = zoneAt(w, 330, 330), road = zoneAt(w, 50, 5), street = zoneAt(w, 3, 60), open = zoneAt(w, 150, 200);
  for (const z of [wood, road, street, open]) {
    for (const v of Object.values(z)) assert.ok(v >= 0 && v <= 1, JSON.stringify(z));
  }
  assert.ok(wood.woods > 0.8 && wood.traffic < 0.1, `in the wood ${JSON.stringify(wood)}`);
  assert.ok(road.traffic > 0.9 && road.street > 0.8, `by the main road ${JSON.stringify(road)}`);
  assert.ok(street.street > 0.8 && street.traffic < road.traffic, `estate street ${JSON.stringify(street)}`);
  assert.ok(open.open > 0.9 && open.woods < 0.1, `open park ${JSON.stringify(open)}`);
  // traffic fades with distance from the main road
  assert.ok(zoneAt(w, 150, 60).traffic > zoneAt(w, 150, 130).traffic);
});
