// Hide and seek: the rules (src/game/hide/rules.js) and where the hiding spots go (src/world/hideouts.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compass, howFar, shoutHint, pickSpot, nextSpot, arenaPolys, LANO_HEARS } from './hide/rules.js';
import { planHideouts, buildHideouts } from '../world/hideouts.js';
import { parseOSM } from '../world/osm.js';
import { RoadIndex } from '../world/roadIndex.js';
import { Projection } from '../core/geo.js';
import { nearAnyPoly } from '../../shared/arena.js';

const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('compass words: x is east, z is south', () => {
  assert.equal(compass(0, -10), 'north');
  assert.equal(compass(10, 0), 'east');
  assert.equal(compass(0, 10), 'south');
  assert.equal(compass(-10, 0), 'west');
  assert.equal(compass(-10, -10), 'north-west');
  assert.equal(compass(7, 7), 'south-east');
  assert.equal(howFar(10), 'close by');
  assert.equal(howFar(60), 'not far off');
  assert.equal(howFar(200), 'a long way off');
  assert.equal(shoutHint({ x: 0, z: 0 }, { x: -50, z: -50 }), 'from the north-west, not far off');
});

test('Lano hides in one of the nearest few spots, not right next to you, never too far', () => {
  const spots = Array.from({ length: 20 }, (_, i) => ({ id: i, x: i * 15, z: 0 })); // 0, 15, 30 … 285 m
  const from = { x: 0, z: 0 };
  const picks = new Set();
  for (let k = 0; k < 8; k++) picks.add(pickSpot(spots, from, seq(k / 8), { near: 4, range: 140 }).id);
  assert.deepEqual([...picks].sort((a, b) => a - b), [1, 2, 3, 4]); // (spot 0 is where you stand)
  assert.equal(pickSpot(spots, { x: 5000, z: 0 }, () => 0).id, 0); // nothing in range: anywhere
  assert.equal(pickSpot([], from), null);
});

test('Lano looks nearest first, and goes for your spot on a hunch when he\'s close', () => {
  const spots = [{ x: 10, z: 0 }, { x: 20, z: 0 }, { x: 30, z: 0 }, { x: 200, z: 0 }];
  const checked = new Set();
  assert.equal(nextSpot(spots, { x: 0, z: 0 }, checked, null, () => 0), spots[0]);
  checked.add(spots[0]);
  assert.equal(nextSpot(spots, { x: 0, z: 0 }, checked, null, () => 0.99), spots[3]); // one of the nearest three left
  // you're in the far one: no hunch from over there…
  assert.notEqual(nextSpot(spots, { x: 0, z: 0 }, checked, spots[3], () => 0), spots[3]);
  // …but close up, half the time he goes straight for it
  assert.ok(Math.hypot(spots[2].x, spots[2].z) < LANO_HEARS);
  assert.equal(nextSpot(spots, { x: 0, z: 0 }, checked, spots[2], () => 0.2), spots[2]);
  assert.equal(nextSpot(spots, { x: 0, z: 0 }, new Set(spots), null), null);
});

/* ------------------------------------------------------------ on the real map */

const cfg = JSON.parse(fs.readFileSync(new URL('../../location.config.json', import.meta.url)));
const osm = JSON.parse(fs.readFileSync(new URL('../../public/data/map.osm.json', import.meta.url)));
const features = parseOSM(osm, new Projection(cfg.center.lat, cfg.center.lon));
const roads = new RoadIndex(features.roads);
const ok = (x, z, r) => !roads.isNear(x, z, r + 1.2);

test('the play area is The Bongs and Crowy, small enough for a message', () => {
  const areas = arenaPolys(features.areas);
  assert.equal(areas.length, 2);
  for (const a of areas) assert.ok(a.length >= 3 && a.length <= 60);
  assert.ok(JSON.stringify(areas).length < 3000); // (the start message is capped at 4 KB)
});

test('hiding spots: The Den first, spread out, all inside the play area, the same every time', () => {
  const spots = planHideouts(features.areas, { ok });
  const again = planHideouts(features.areas, { ok });
  assert.deepEqual(again, spots); // online, "hide:7" must be the same spot for everyone
  assert.ok(spots.length >= 25, `${spots.length} spots`);
  assert.equal(spots[0].name, 'The Den');
  assert.equal(spots.filter((s) => s.main).length, 1);
  for (const k of ['den', 'logs', 'bush']) assert.ok(spots.some((s) => s.kind === k), k);
  const areas = arenaPolys(features.areas);
  const crowy = areas[1];
  assert.ok(spots.some((s) => nearAnyPoly(s.x, s.z, [crowy])), 'some in Crowy');
  for (const s of spots) {
    assert.ok(nearAnyPoly(s.x, s.z, areas, 3), `${s.name} at ${s.x},${s.z}`);
    assert.ok(!roads.isNear(s.x, s.z, 1.5), `${s.name} on a path`);
    for (const o of spots) if (o !== s) assert.ok(Math.hypot(o.x - s.x, o.z - s.z) >= 14, 'too close together');
  }
  // each spot is something you can get into and out of
  const { play, meshes } = buildHideouts(spots);
  assert.equal(play.length, spots.length);
  assert.equal(meshes.length, 1);
  for (const d of play) {
    assert.ok(d.doors.length >= 1);
    for (const o of d.doors) assert.ok(Math.hypot(o.x - d.x, o.z - d.z) < 3.5);
    assert.ok(Math.hypot(d.seat.x - d.x, d.seat.z - d.z) < 1.5);
  }
});
