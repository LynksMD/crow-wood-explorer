import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOCK, NIGHT, clockAt, formatClock, sunPosition, sunAtClock, darknessAt, minutesUntil,
  facingTo, angleDiff, sightOf, stepSuspicion, sightBlocked, nearestNode, route,
} from './dayNightRules.js';
import { CollisionWorld } from '../world/collision.js';
import { Network } from './life/network.js';

test('an hour goes by every 10 real minutes, from 5 pm, round the clock', () => {
  assert.equal(clockAt(0), 17 * 60);
  assert.equal(clockAt(600), 18 * 60, '10 minutes later it is 6 pm');
  assert.equal(clockAt(7 * 600), 0, 'midnight after 70 minutes');
  assert.equal(clockAt(4 * 3600), 17 * 60, 'a whole day in 4 hours');
  assert.equal(formatClock(21 * 60 + 5), '21:05');
  assert.equal(formatClock(1439.9), '23:59');
});

test('the sun is where it really is', () => {
  // midsummer noon in London: about 62° up, due south
  const noon = sunPosition(Date.UTC(2026, 5, 21, 12, 0), 51.5, 0);
  assert.ok(Math.abs(noon.elevation - 62) < 1.5, `${noon.elevation}`);
  assert.ok(Math.abs(noon.azimuth - 180) < 5, `${noon.azimuth}`);
  // the equinox at Greenwich: rises in the east at about 6 am
  const rise = sunPosition(Date.UTC(2026, 2, 20, 6, 10), 51.5, 0);
  assert.ok(Math.abs(rise.elevation) < 2 && Math.abs(rise.azimuth - 90) < 4, JSON.stringify(rise));
});

test('the park: afternoon sun at 5 pm, dark by 10 pm, light by 5:30 am', () => {
  const five = sunAtClock(17 * 60);
  assert.ok(five.elevation > 25 && five.elevation < 45 && five.azimuth > 230 && five.azimuth < 275, JSON.stringify(five));
  assert.equal(darknessAt(five.elevation), 0);
  assert.ok(darknessAt(sunAtClock(22 * 60).elevation) > 0.9);
  assert.equal(darknessAt(sunAtClock(1 * 60).elevation), 1);
  assert.ok(darknessAt(sunAtClock(5.5 * 60).elevation) < 0.2);
  // the keeper locks up between 9 and 10 pm, and unlocks before 6 am
  const close = (17 * 60 + minutesUntil(17 * 60, (k) => k >= CLOCK.CLOSE_DARK)) / 60;
  assert.ok(close > 21 && close < 22, `${close}`);
  const open = ((23 * 60 + minutesUntil(23 * 60, (k) => k <= CLOCK.OPEN_DARK)) % 1440) / 60;
  assert.ok(open > 4 && open < 6, `${open}`);
});

test('facings follow the game convention and angles wrap', () => {
  assert.ok(Math.abs(facingTo(0, 0, 0, -10)) < 1e-9); // north (-z) is facing 0
  assert.ok(Math.abs(facingTo(0, 0, -10, 0) - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(angleDiff(Math.PI - 0.1, -Math.PI + 0.1) + 0.2) < 1e-9);
});

test('the torch sees you in its beam, not behind him, not too far, not through a wall', () => {
  const keeper = { x: 0, z: 0, torch: 0 }; // pointing north (-z)
  assert.ok(sightOf(keeper, { x: 0, z: -8 }) > 0.4);
  assert.ok(sightOf(keeper, { x: 0, z: -4 }) > sightOf(keeper, { x: 0, z: -18 }), 'clearer close up');
  assert.equal(sightOf(keeper, { x: 0, z: 8 }), 0, 'behind him');
  assert.equal(sightOf(keeper, { x: 8, z: -2 }), 0, 'outside the beam');
  assert.equal(sightOf(keeper, { x: 0, z: -(NIGHT.TORCH_RANGE + 1) }), 0, 'too far');
  assert.equal(sightOf(keeper, { x: 0, z: -8 }, () => true), 0, 'something in the way');
  assert.equal(sightOf(keeper, { x: 0, z: 1.5 }), 1, 'right behind him: he notices');
});

test('suspicion fills while you are seen (faster when plain) and drains when you are not', () => {
  let s = 0;
  for (let i = 0; i < 10; i++) s = stepSuspicion(s, 0.2, 0.1);
  let plain = 0;
  for (let i = 0; i < 10; i++) plain = stepSuspicion(plain, 1, 0.1);
  assert.ok(s > 0 && s < plain);
  assert.equal(plain, 1);
  let gone = 1;
  for (let i = 0; i < 20; i++) gone = stepSuspicion(gone, 0, 0.1);
  assert.ok(gone < 1 && gone > 0);
  assert.equal(stepSuspicion(0, 0, 1), 0);
});

test('tall walls, hedges and trunks hide you; low railings do not', () => {
  const col = new CollisionWorld();
  col.addSegment(-5, -5, 5, -5, { h: 2.5 }); // a wall across the view north
  col.addSegment(-5, 5, 5, 5, { h: 1.2, vault: true }); // a low railing south
  col.addCircle(10, 0, 0.4, 8); // a tree trunk east
  col.addCircle(-10, 0, 0.1, 3); // a lamp post west
  assert.equal(sightBlocked(col, 0, 0, 0, -10), true);
  assert.equal(sightBlocked(col, 0, 0, 0, 10), false);
  assert.equal(sightBlocked(col, 0, 0, 20, 0), true);
  assert.equal(sightBlocked(col, 0, 0, -20, 0), false);
  col.addDynamicCircle(0, 3, 0.35, { kind: 'npc' }); // people don't hide you
  assert.equal(sightBlocked(col, 0, 0, 0, 4.5), false);
});

test('the keeper finds the way round along the paths', () => {
  // a square of paths with one diagonal shortcut; one way off on its own
  const P = (id, x, z) => ({ id, x, z });
  const A = P(1, 0, 0), B = P(2, 100, 0), C = P(3, 100, 100), D = P(4, 0, 100), E = P(5, 500, 500), F = P(6, 520, 500);
  const way = (pts) => ({ kind: 'path', highway: 'footway', width: 2, points: pts.map((p) => [p.x, p.z]), nodeIds: pts.map((p) => p.id) });
  const net = new Network([way([A, B]), way([B, C]), way([C, D]), way([D, A]), way([A, C]), way([E, F])], { oneway: false });
  const a = nearestNode(net, 2, 1), c = nearestNode(net, 98, 103);
  assert.equal(a.id, 1);
  assert.equal(c.id, 3);
  const pts = route(a, c);
  assert.deepEqual(pts, [[0, 0], [100, 100]], 'takes the diagonal');
  assert.deepEqual(route(nearestNode(net, 0, 100), nearestNode(net, 100, 0)).length, 3);
  assert.equal(route(a, nearestNode(net, 510, 500)), null, 'cut off');
  assert.equal(nearestNode(net, 2, 1, (n) => n.id !== 1).id !== 1, true);
});
