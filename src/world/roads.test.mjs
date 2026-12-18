import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoads } from './roads.js';

// A concrete street (like Barnes Road) ending on an asphalt one (like Bancroft Road): the concrete
// strip and its end disc lie on the asphalt at the junction mouth, all at the same height.
const road = (id, kind, points, nodeIds, extra = {}) => ({ id, kind, highway: 'residential', width: 6, name: `r${id}`, points, nodeIds, sidewalk: 'both', oneway: false, lanes: null, layer: 0, ...extra });
const features = {
  roads: [
    road(1, 'minor', [[0, -40], [0, 0], [0, 40]], [10, 11, 12]),
    road(2, 'minor', [[-60, 0], [-30, 0], [0, 0]], [20, 21, 11], { surfaceOverride: 'concrete' }),
    road(3, 'service', [[-30, 0], [-30, -20]], [21, 30]),
    road(4, 'major', [[0, 40], [60, 40]], [12, 40]),
  ],
  turningCircles: [],
  rails: [],
};

test('carriageway surfaces that meet never share a draw layer (no z-fighting at junctions)', () => {
  const { meshes } = buildRoads(features, { textures: null, atlas: null });
  const by = Object.fromEntries(meshes.map((m) => [m.name, m]));
  const names = ['road-service', 'road-concrete', 'road-minor', 'road-major'];
  for (const n of names) assert.ok(by[n], n);
  for (let i = 0; i < names.length - 1; i++) {
    const a = by[names[i]], b = by[names[i + 1]];
    // each layer draws after, and is pulled further towards the camera than, the one below it
    assert.ok(a.renderOrder < b.renderOrder, `${names[i]} draws before ${names[i + 1]}`);
    assert.ok(a.material.polygonOffsetFactor > b.material.polygonOffsetFactor, `${names[i]} factor`);
    assert.ok(b.material.polygonOffsetUnits - a.material.polygonOffsetUnits <= -2, `${names[i]} units at least 2 apart`);
  }
});

test('the kerb lies over the dirt paths, tracks and railway bed, and slabbed footways over park paths', () => {
  const kinds = (o) => ({ id: o.id, kind: o.kind, highway: o.kind, width: 3, name: '', points: o.points, nodeIds: o.nodeIds, sidewalk: 'both', oneway: false, lanes: null, layer: 0, ...o.extra });
  const { meshes } = buildRoads({ ...features, roads: [...features.roads,
    kinds({ id: 5, kind: 'dirt', points: [[10, 10], [30, 10]], nodeIds: [50, 51] }),
    kinds({ id: 6, kind: 'track', points: [[10, 20], [30, 20]], nodeIds: [60, 61] }),
    kinds({ id: 7, kind: 'path', points: [[10, 30], [30, 30]], nodeIds: [70, 71] }),
    kinds({ id: 8, kind: 'path', points: [[10, 34], [30, 34]], nodeIds: [80, 81], extra: { surface: 'paving_stones' } }),
  ], rails: [{ points: [[-50, 60], [50, 60]] }] }, { textures: null, atlas: null });
  const by = Object.fromEntries(meshes.map((m) => [m.name, m]));
  const above = (hi, lo) => {
    assert.ok(by[hi] && by[lo], `${hi} and ${lo} built`);
    assert.ok(by[hi].material.polygonOffsetUnits - by[lo].material.polygonOffsetUnits <= -2, `${hi} over ${lo}`);
  };
  for (const lo of ['road-dirt', 'road-track', 'road-rail']) above('road-kerb', lo);
  above('road-slabs', 'road-path');
});
