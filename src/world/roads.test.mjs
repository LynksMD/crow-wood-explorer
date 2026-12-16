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
