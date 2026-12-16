import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OWNER, ownerHit, stabLands, reachable } from './bikes/ownerRules.js';
import { Health, HEALTH } from './health.js';
import { STRIKES } from './strike.js';

test('every Sur-Ron in the config gets an owner; nothing else does unless it says so', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../../location.config.json', import.meta.url)));
  const guarded = config.bikes.filter((b) => b.guard ?? b.kind === 'surron');
  assert.ok(guarded.length >= 1);
  assert.ok(guarded.every((b) => b.kind === 'surron' || b.guard === true));
  // the skate pad's Sur-Ron is one of them
  assert.ok(guarded.some((b) => b.lat !== undefined && /skate|mini ramp/i.test(b.note || '')));
});

test('a stab lands in front of him and within reach, not behind him or out of reach', () => {
  // him at the origin facing -z
  assert.ok(stabLands(0, 0, 0, 0, -1.2) !== false);
  assert.equal(stabLands(0, 0, 0, 0, 1.2), false); // behind
  assert.equal(stabLands(0, 0, 0, 0, -(OWNER.LANDS + 0.1)), false); // stepped back out of it
  assert.ok(stabLands(0, 0, 0, 0.6, -1) !== false); // off to one side, still in front
  assert.ok(stabLands(0, 0, Math.PI / 2, -1.2, 0) !== false); // facing -x
});

test('he can get at you on foot or on a slow bike, never in a car or on a bike going flat out', () => {
  assert.ok(reachable({ onFoot: true }));
  assert.ok(reachable({ onFoot: false, bike: true, speed: 1 }));
  assert.ok(!reachable({ onFoot: false, bike: true, speed: 15 }));
  assert.ok(!reachable({ onFoot: false, bike: false, speed: 0 }));
});

test('the fight is winnable but it costs you: he lasts several punches, you last several stabs', () => {
  const punches = Math.ceil(OWNER.HP / ownerHit('punch').damage);
  const stabs = Math.ceil(HEALTH.MAX / OWNER.STAB);
  assert.ok(punches >= 5 && punches <= 8, `${punches} punches`);
  assert.ok(stabs >= 4 && stabs <= 6, `${stabs} stabs`);
  assert.ok(ownerHit('kick').floor && !ownerHit('punch').floor && ownerHit('punch', true).floor);
  // you see it coming: his windup is longer than a punch takes to land, so you can get one in first
  assert.ok(OWNER.WINDUP > STRIKES.punch.windup * 2);
  // he can't outrun a Sur-Ron, but he can keep up with you on foot
  assert.ok(OWNER.RUN >= 6 && OWNER.RUN < 21 * 0.5);
});

test('each stab is its own hit, back to back, and enough of them knock you out', () => {
  const h = new Health();
  let down = null;
  h.onDown = (by) => { down = by; };
  let n = 0;
  while (!h.down && n < 20) { assert.ok(h.damage(OWNER.STAB, 'knife') > 0); n++; }
  assert.equal(down, 'knife');
  assert.equal(n, Math.ceil(HEALTH.MAX / OWNER.STAB));
});
