import test from 'node:test';
import assert from 'node:assert/strict';
import { calmingProfile } from './roads.js';
import { Terrain } from './terrain.js';
import { parseOSM } from './osm.js';
import { Projection } from '../core/geo.js';

test('traffic calming: OSM humps and tables are read, cushions and chicanes are not', () => {
  const nodes = [
    { type: 'node', id: 1, lat: 53.3770, lon: -2.7080, tags: { traffic_calming: 'bump' } },
    { type: 'node', id: 2, lat: 53.3770, lon: -2.7079, tags: { traffic_calming: 'table' } },
    { type: 'node', id: 3, lat: 53.3770, lon: -2.7078, tags: { traffic_calming: 'hump' } },
    { type: 'node', id: 4, lat: 53.3770, lon: -2.7077, tags: { traffic_calming: 'chicane' } },
  ];
  const f = parseOSM({ elements: nodes }, new Projection(53.3776, -2.715));
  assert.deepEqual(f.calming.map((c) => [c.nodeId, c.type]), [[1, 'hump'], [2, 'table'], [3, 'hump']]);
});

test('traffic calming: 75 mm profiles, a round-top hump and a flat-top table with 1 m ramps', () => {
  const hump = calmingProfile('hump'), table = calmingProfile('table');
  assert.equal(hump.h(0), 0.075);
  assert.equal(hump.h(hump.half), 0);
  assert.ok(hump.h(1) > 0 && hump.h(1) < 0.075);
  assert.equal(table.h(0), 0.075);
  assert.equal(table.h(3.4), 0.075);
  assert.ok(Math.abs(table.h(3.9) - 0.0375) < 1e-9);
  assert.equal(table.h(table.half + 0.1), 0);
});

test('traffic calming: bumps raise the ground but are not platforms (cars treat platforms as kerbs)', () => {
  const t = new Terrain();
  const { h } = calmingProfile('table');
  t.addBump([[-4.4, -3], [4.4, -3], [4.4, 3], [-4.4, 3]], (x) => h(x));
  assert.equal(t.platforms.length, 0);
  assert.equal(t.bumps.length, 1);
  assert.equal(t.heightAt(0, 0), 0.075);
  assert.ok(Math.abs(t.heightAt(3.9, 1) - 0.0375) < 1e-9);
  assert.equal(t.heightAt(0, 5), 0); // on the pavement beside it
});
