import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WANTED } from './wanted/settings.js';
import { Trouble, chaseRules, starsAt } from './wanted/wantedRules.js';
import { HeatSim, HEAT } from './story/heat.js';

const RULES = { ...WANTED, ON: true, MAX_STARS: 2, CRIMES: { car: 20, runOver: 5, punch: 0 }, COOL_AFTER: 120, COOL_RATE: 10 };
const commit = (t, kind, n) => { let up = 0; for (let i = 0; i < n; i++) if (t.crime(kind)) up++; return up; };

test('five cars or twenty people, not one fewer', () => {
  for (const [kind, n] of [['car', 5], ['runOver', 20]]) {
    const t = new Trouble(RULES);
    assert.equal(commit(t, kind, n - 1), 0);
    assert.equal(t.stars, 0);
    assert.equal(t.crime(kind), true);
    assert.equal(t.stars, 1);
  }
});

test('what is worth nothing never gets you wanted, and OFF is off', () => {
  const t = new Trouble(RULES);
  commit(t, 'punch', 500); commit(t, 'no such crime', 500);
  assert.equal(t.heat, 0);
  const off = new Trouble({ ...RULES, ON: false });
  commit(off, 'car', 500);
  assert.equal(off.stars, 0);
});

test('behave for a bit and it cools off; with a star you have to lose them first', () => {
  const t = new Trouble(RULES);
  commit(t, 'car', 4);
  t.update(119);
  assert.equal(t.heat, 80);
  for (let i = 0; i < 60; i++) t.update(1);
  assert.ok(t.heat > 60 && t.heat < 75, `${t.heat}`);
  for (let i = 0; i < 600; i++) t.update(1);
  assert.equal(t.heat, 0);
  commit(t, 'car', 5);
  for (let i = 0; i < 900; i++) t.update(1);
  assert.equal(t.stars, 1);
});

test('crimes stop at MAX_STARS; a mission can ask for any', () => {
  const t = new Trouble(RULES);
  commit(t, 'car', 500);
  assert.equal(t.stars, 2);
  assert.equal(starsAt(1e9, { ...RULES, MAX_STARS: 5 }), 5);
  t.set(4);
  assert.equal(t.stars, 4);
  t.set(0);
  assert.equal(t.heat + t.stars, 0);
});

test('the settings make sense, whatever they are changed to', () => {
  const { STARS, MAX_STARS } = WANTED;
  assert.ok(MAX_STARS >= 0 && MAX_STARS <= STARS.length);
  for (let i = 0; i < STARS.length; i++) {
    const s = STARS[i];
    assert.ok(s.heat > (STARS[i - 1]?.heat || 0), `star ${i + 1} takes more than the one before`);
    assert.ok(s.officers >= 1 && s.speed > 0 && s.sees > 0 && s.loseAfter >= 0 && s.search > 0 && s.away > 0);
  }
});

test('a star sends its own number of PCSOs, at its own speed, and another star sends more', () => {
  const sim = new HeatSim({ rand: () => 0.5 });
  const straight = (o, tx, tz, speed, dt) => { const dx = tx - o.x, dz = tz - o.z, d = Math.hypot(dx, dz) || 1, s = Math.min(d, speed * dt); o.x += (dx / d) * s; o.z += (dz / d) * s; };
  const at = () => ({ x: 40, z: 0 });
  sim.rules = chaseRules(1);
  sim.send(0, 0, at);
  assert.equal(sim.officers.length, WANTED.STARS[0].officers);
  sim.rules = chaseRules(2);
  sim.send(0, 0, at);
  assert.equal(sim.officers.length, WANTED.STARS[1].officers);
  // driving (reach 0) they can't catch you; on foot they can
  const player = { x: 0, z: 0, y: 0, exposed: false, up: false, hidden: false, reach: 0 };
  const run = (secs) => { const ev = []; for (let t = 0; t < secs; t += 0.05) ev.push(...sim.update(0.05, { player, witnesses: [], arrival: at, move: straight }).map((e) => e.type)); return ev; };
  assert.ok(!run(20).includes('caught'));
  player.reach = undefined;
  assert.ok(run(5).includes('caught'));
  assert.equal(chaseRules(1).CATCH, HEAT.CATCH);
});
