import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CollisionWorld, PERSON_SHOVES, CAR_IGNORES, CAR_IGNORES_CARS } from './collision.js';

test('heavier movers pass through the kinds they shove; lighter ones are stopped', () => {
  const col = new CollisionWorld();
  col.addCircle(0, 0, 0.33).kind = 'bin';
  const npc = col.addDynamicCircle(5, 0, 0.35, { kind: 'npc' });
  col.addDynamicCircle(10, 0, 0.35, { kind: 'person' }); // someone online: moved by their own game
  col.addCircle(15, 0, 0.95).kind = 'car';
  col.addCircle(20, 0, 0.12); // a lamp post
  const moved = (x, ignore) => { const q = col.resolve(x + 0.1, 0, 0.4, ignore); return Math.hypot(q.x - x - 0.1, q.z) > 1e-6; };
  // someone on foot: shoves bins and the people simulated here, stopped by players online, cars and posts
  assert.equal(moved(0, PERSON_SHOVES), false);
  assert.equal(moved(5, PERSON_SHOVES), false);
  assert.equal(moved(10, PERSON_SHOVES), true);
  assert.equal(moved(15, PERSON_SHOVES), true);
  assert.equal(moved(20, PERSON_SHOVES), true);
  // a car: through every person and bin; other cars only when it's settled by mass instead
  for (const x of [0, 5, 10]) assert.equal(moved(x, CAR_IGNORES), false);
  assert.equal(moved(15, CAR_IGNORES), true);
  assert.equal(moved(15, CAR_IGNORES_CARS), false);
  assert.equal(moved(20, CAR_IGNORES_CARS), true);
  // nothing ignored: all walls
  npc.disabled = false;
  assert.equal(moved(0), true);
});

test('a circle moved across cells (a pushed bin) still blocks where it is, and not where it was', () => {
  const col = new CollisionWorld();
  const bin = col.addCircle(1, 1, 0.4);
  for (let x = 1; x <= 40; x += 0.5) col.moveCircle(bin, x, 1);
  const hit = col.resolve(40.2, 1, 0.3);
  assert.ok(Math.hypot(hit.x - 40.2, hit.z - 1) > 0.1, 'blocks at its new spot');
  const old = col.resolve(1.2, 1, 0.3);
  assert.ok(Math.hypot(old.x - 1.2, old.z - 1) < 1e-9, 'nothing left behind');
});
