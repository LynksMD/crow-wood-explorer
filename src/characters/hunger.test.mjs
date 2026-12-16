// Hunger (stats.js): peckish after a while without food, sprints shorter until you eat; food
// from a counter refills stamina. Runs Player's stamina code on a bare object (no scene needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Player } from '../player/Player.js';
import { modifiers } from './stats.js';

const { updateStamina, eat } = Player.prototype;
const lad = (stats) => ({ mods: modifiers(stats), stamina: 1, winded: false, sinceFood: 0, peckish: false, grounded: true });
const run = (p, seconds, sprint = true) => { for (let t = 0; t < seconds; t += 0.1) updateStamina.call(p, 0.1, sprint, sprint); };

test('average hunger never gets peckish, however long you go', () => {
  const p = lad({});
  run(p, 3600, false);
  assert.equal(p.peckish, false);
});

test('a hungry lad gets peckish, sprints run out sooner, and eating sorts him out', () => {
  const stats = { stamina: 7, hunger: 10 };
  const p = lad(stats);
  run(p, modifiers(stats).peckishAfter + 1, false);
  assert.equal(p.peckish, true);
  const fresh = lad(stats);
  run(p, 5); run(fresh, 5);
  assert.ok(p.stamina < fresh.stamina, 'peckish drains the bar faster');
  run(p, 60);
  assert.equal(p.winded, true);
  eat.call(p);
  assert.equal(p.peckish, false);
  assert.equal(p.winded, false);
  assert.equal(p.stamina, 1, 'Hunger 10: a bite fills the bar');
  run(p, 1, false);
  assert.equal(p.peckish, false, 'the clock starts again after eating');
});

test('food tops you up less the less hungry you are', () => {
  const p = lad({ hunger: 2 });
  p.stamina = 0; p.winded = true;
  eat.call(p);
  assert.ok(p.stamina > 0.3 && p.stamina < 0.5);
  assert.equal(p.winded, false);
});
