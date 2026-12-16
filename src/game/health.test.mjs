import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Health, HEALTH, crashDamage, landingDamage, binDamage, fallDamage, hitDamage } from './health.js';
import { SHOWDOWN } from './dayNightRules.js';

test('damage comes off, and onHurt / onChange hear it', () => {
  const h = new Health(), hurt = [], changes = [];
  h.onHurt = (n, by) => hurt.push([n, by]);
  h.onChange = (hp, max, delta, by) => changes.push([hp, max, delta, by]);
  assert.equal(h.hp, HEALTH.MAX);
  assert.equal(h.damage(12, 'kick'), 12);
  assert.equal(h.hp, HEALTH.MAX - 12);
  assert.deepEqual(hurt, [[12, 'kick']]);
  assert.deepEqual(changes, [[HEALTH.MAX - 12, HEALTH.MAX, -12, 'kick']]);
  assert.equal(h.damage(0, 'crash'), 0, 'nothing for nothing');
  assert.equal(h.damage(-5, 'crash'), 0);
  assert.equal(h.damage(NaN, 'crash'), 0);
  assert.equal(hurt.length, 1);
});

test('at 0 you are knocked out: onDown once, no more damage, no healing till revive()', () => {
  const h = new Health(), down = [];
  h.onDown = (by) => down.push(by);
  assert.equal(h.damage(70, 'crash'), 70);
  assert.equal(h.damage(70, 'punch'), 30, 'only what was left');
  assert.equal(h.hp, 0);
  assert.ok(h.down);
  assert.deepEqual(down, ['punch']);
  assert.equal(h.damage(10, 'kick'), 0);
  assert.equal(h.heal(50), 0);
  h.update(60);
  assert.equal(h.hp, 0, 'no resting back up while knocked out');
  assert.deepEqual(down, ['punch']);
  h.revive();
  assert.equal(h.hp, HEALTH.MAX);
  assert.ok(!h.down);
  assert.equal(h.damage(5, 'kick'), 5);
});

test('the same car or bin over several frames is one hit; punches and kicks always count', () => {
  const h = new Health();
  assert.equal(h.damage(20, 'crash'), 20);
  assert.equal(h.damage(20, 'crash'), 0, 'the same crash, next frame');
  assert.equal(h.damage(5, 'bin'), 5, 'a different thing');
  h.update(HEALTH.REPEAT + 0.01);
  assert.equal(h.damage(20, 'crash'), 20, 'a new crash');
  assert.equal(h.damage(7, 'punch'), 7);
  assert.equal(h.damage(7, 'punch'), 7);
  assert.equal(h.damage(15, 'keeper'), 15);
  assert.equal(h.damage(15, 'keeper'), 15);
});

test('resting brings it back after REGEN_DELAY; food straight away; never over the top', () => {
  const h = new Health();
  h.damage(50, 'crash');
  h.update(HEALTH.REGEN_DELAY - 0.5);
  assert.equal(h.hp, 50, 'not yet');
  h.update(1.5); // (1 s of that is resting)
  assert.ok(Math.abs(h.hp - (50 + HEALTH.REGEN_RATE)) < 1e-9);
  h.damage(5, 'kick');
  const after = h.hp;
  h.update(1);
  assert.equal(h.hp, after, 'a fresh hit starts the wait again');
  assert.equal(h.heal(HEALTH.FOOD, 'food'), HEALTH.FOOD);
  for (let i = 0; i < 100; i++) h.update(1);
  assert.equal(h.hp, HEALTH.MAX);
  assert.equal(h.heal(10), 0, 'full');
});

test('immune: nothing hurts', () => {
  const h = new Health();
  let on = true;
  h.immune = () => on;
  assert.equal(h.damage(50, 'crash'), 0);
  on = false;
  assert.equal(h.damage(50, 'crash'), 50);
});

test('low: the red edge', () => {
  const h = new Health();
  assert.ok(!h.low);
  h.damage(HEALTH.MAX - HEALTH.LOW, 'crash');
  assert.ok(h.low);
  h.damage(HEALTH.LOW, 'punch');
  assert.ok(!h.low, 'knocked out is not "low"');
});

test('crashes: a bump is free, a big one hurts a lot, one crash never kills you from full', () => {
  assert.equal(crashDamage(2.5), 0);
  assert.equal(crashDamage(HEALTH.CRASH_SAFE), 0);
  assert.ok(crashDamage(20) > 20 && crashDamage(20) < 50, `45 mph into a wall: ${crashDamage(20)}`);
  assert.ok(crashDamage(35) > crashDamage(20));
  assert.ok(crashDamage(80) < HEALTH.MAX);
  assert.ok(crashDamage(80) + crashDamage(80) >= HEALTH.MAX, 'two big ones will');
  assert.equal(landingDamage(HEALTH.LAND_SAFE), 0);
  assert.ok(landingDamage(14) > 0);
});

test('falls: an ordinary jump or a short drop is free, a long drop hurts', () => {
  const GRAVITY = 18; // (src/player/Player.js)
  const landing = (h) => Math.sqrt(2 * GRAVITY * h);
  assert.equal(fallDamage(5.2 * 1.16), 0, 'the highest jump anyone has (Hops 10)');
  assert.equal(fallDamage(landing(2.5)), 0, 'off a climbing frame');
  assert.ok(fallDamage(landing(5)) > 0, 'off a roof');
  assert.ok(fallDamage(landing(10)) > fallDamage(landing(5)));
});

test('bins and hits', () => {
  assert.equal(binDamage(HEALTH.BIN_SAFE), 0);
  assert.ok(binDamage(8) > 0 && binDamage(8) < 30);
  assert.equal(hitDamage('punch'), HEALTH.HIT.punch);
  assert.equal(hitDamage('kick'), HEALTH.HIT.kick);
  assert.equal(hitDamage('headbutt'), 0);
  assert.ok(HEALTH.HIT.kick > HEALTH.HIT.punch);
  const punchesToFloor = Math.ceil(HEALTH.MAX / HEALTH.HIT.punch);
  assert.ok(punchesToFloor >= 10, `another player needs a proper fight to floor you (${punchesToFloor} punches)`);
});

test('the park keeper fights on the same health: his swings are the showdown\'s HURT, out of your MAX', () => {
  assert.equal(SHOWDOWN.ME, HEALTH.MAX, 'a full-health showdown plays as it always did');
  assert.ok(SHOWDOWN.HURT.punch > HEALTH.HIT.punch, 'he hits harder than a player');
});
