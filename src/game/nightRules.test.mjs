import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NIGHT, darkness, facingTo, angleDiff, sightOf, stepSuspicion, sightBlocked, nearestNode, route } from './nightRules.js';
import { CollisionWorld } from '../world/collision.js';
import { Network } from './life/network.js';

test('the light goes at dusk, stays gone all night and comes back at dawn', () => {
  assert.equal(darkness('day', 5), 0);
  assert.equal(darkness('dusk', 0), 0);
  assert.ok(darkness('dusk', NIGHT.DUSK / 2) > 0.4 && darkness('dusk', NIGHT.DUSK / 2) < 0.6);
  assert.equal(darkness('dusk', NIGHT.DUSK), 1);
  assert.equal(darkness('night', 100), 1);
  assert.equal(darkness('dawn', 0), 1);
  assert.equal(darkness('dawn', NIGHT.DAWN), 0);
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
