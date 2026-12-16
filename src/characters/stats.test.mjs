import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  STATS, STAT_KEYS, STAT_MIN, STAT_MAX, STAT_AVERAGE, STAT_BUDGET, normaliseStats, statTotal, modifiers, maxSpeedFactor, validateCharacters,
} from './stats.js';
import { MODE_SPEED } from '../../shared/protocol.js';

const publicDir = fileURLToPath(new URL('../../public/characters/', import.meta.url));
const data = JSON.parse(readFileSync(`${publicDir}characters.json`, 'utf8'));

test('average stats change nothing', () => {
  const m = modifiers({});
  for (const k of ['speed', 'jump', 'climbTime', 'timing', 'accuracy', 'reach', 'kick', 'hit']) assert.equal(m[k], 1, k);
  assert.equal(m.knockdown, 3);
  assert.equal(m.peckishAfter, Infinity, 'average hunger never gets peckish');
  assert.deepEqual(normaliseStats(undefined), Object.fromEntries(STAT_KEYS.map((k) => [k, STAT_AVERAGE])));
});

test('stats are clamped and rounded', () => {
  assert.deepEqual(normaliseStats({ pace: 99, stamina: -3, hops: 6.6, touch: 'x' }), { pace: 10, stamina: 0, hops: 7, touch: 6, power: 6, brawl: 6, hunger: 6 });
});

test('every stat moves its numbers the right way and stays sane', () => {
  const lo = modifiers(Object.fromEntries(STAT_KEYS.map((k) => [k, STAT_MIN])));
  const hi = modifiers(Object.fromEntries(STAT_KEYS.map((k) => [k, 10])));
  assert.ok(hi.speed > 1 && lo.speed < 1);
  assert.ok(hi.sprintTime > lo.sprintTime && lo.sprintTime >= 4);
  assert.ok(hi.recoverTime < lo.recoverTime && hi.recoverTime > 0);
  assert.ok(hi.jump > 1 && lo.jump > 0.7);
  assert.ok(hi.climbTime < 1 && lo.climbTime > 1);
  assert.ok(hi.timing > 1 && lo.timing > 0.5);
  assert.ok(hi.accuracy < 1 && hi.accuracy > 0.5);
  assert.ok(hi.kick > 1 && lo.kick > 0.5);
  assert.ok(hi.hit > 1 && lo.hit < 1 && lo.hit > 0.5);
  assert.ok(hi.knockdown < lo.knockdown && hi.knockdown >= 2);
  assert.ok(hi.peckishAfter < lo.peckishAfter && hi.peckishAfter >= 60, 'the hungriest still go a minute or two between meals');
  assert.ok(hi.feed > lo.feed && hi.feed <= 1 && lo.feed > 0);
  assert.ok(hi.peckish > 0.3 && hi.peckish < 1);
  assert.equal(STATS.length, STAT_KEYS.length);
});

test('the fastest possible character still passes the online speed check', () => {
  const RUN_SPEED = 8.5; // src/player/Player.js
  assert.ok(RUN_SPEED * maxSpeedFactor() < MODE_SPEED.walk * 0.85, 'raise MODE_SPEED.walk in shared/protocol.js');
});

test('characters.json is valid (stats in range and within budget, files present)', () => {
  const { errors, warnings } = validateCharacters(data, (p) => existsSync(publicDir + p));
  for (const w of warnings) console.log('  warning:', w);
  assert.deepEqual(errors, []);
  for (const c of data.characters.filter((c) => c.stats && !c.legend)) assert.ok(statTotal(c.stats) <= STAT_BUDGET, c.id);
});

test('a legend may go over the budget, nobody else can', () => {
  const maxed = Object.fromEntries(STAT_KEYS.map((k) => [k, 10]));
  assert.deepEqual(validateCharacters({ characters: [{ id: 'l', name: 'L', legend: true, stats: maxed }] }).errors, []);
  assert.ok(validateCharacters({ characters: [{ id: 'n', name: 'N', stats: maxed }] }).errors.some((e) => e.includes('budget')));
  assert.ok(validateCharacters({ characters: [{ id: 'y', name: 'Y', legend: 'yes', stats: maxed }] }).errors.some((e) => e.includes('"legend"')));
});

test('the validator catches mistakes', () => {
  const bad = {
    player: 'nobody',
    characters: [
      { id: 'a', name: 'A', stats: { pace: 10, stamina: 10, hops: 10, touch: 10, power: 10, brawl: 10, hunger: 10 } },
      { id: 'a', name: 'Dup' },
      { id: 'B C', name: 'Bad id' },
      { id: 'c', name: 'C', stats: { pace: 11, speed: 3 } },
    ],
    npcs: [{ character: 'ghost' }],
  };
  const { errors } = validateCharacters(bad);
  const has = (s) => assert.ok(errors.some((e) => e.includes(s)), `expected an error about ${s}: ${errors.join(' | ')}`);
  has('budget');
  has('used twice');
  has('lower-case');
  has('unknown stat "speed"');
  has('"pace" must be');
  has('"player"');
  has('ghost');
});

test('Shep: maxed strength, no football at all, always hungry, and still within budget', () => {
  const shep = data.characters.find((c) => c.id === 'shep');
  assert.ok(shep, 'shep is in characters.json');
  assert.equal(shep.stats.power, STAT_MAX);
  assert.equal(shep.stats.touch, 0);
  assert.equal(shep.stats.hunger, STAT_MAX);
  assert.ok(shep.stats.stamina > STAT_AVERAGE);
  assert.ok(!shep.legend && statTotal(shep.stats) <= STAT_BUDGET);
  const m = modifiers(shep.stats);
  assert.equal(m.feed, 1, 'a bite to eat fills him right up');
  assert.ok(m.peckishAfter <= 180);
});

test('Ben: quick and light on his feet, not a fighter, and within budget', () => {
  const ben = data.characters.find((c) => c.id === 'ben');
  assert.ok(ben, 'ben is in characters.json');
  assert.ok(ben.stats.pace > STAT_AVERAGE && ben.stats.hops > STAT_AVERAGE);
  assert.ok(ben.stats.brawl < STAT_AVERAGE);
  assert.ok(!ben.legend && statTotal(ben.stats) <= STAT_BUDGET);
  assert.equal(ben.model, 'ben/model.glb');
});

test('Patrick: the admin, a legend buffed across the board, and the only admin', () => {
  const pat = data.characters.find((c) => c.id === 'patrick');
  assert.ok(pat, 'patrick is in characters.json');
  assert.equal(pat.admin, true);
  assert.equal(pat.legend, true);
  assert.equal(pat.bio, 'gigachad');
  for (const k of ['pace', 'stamina', 'hops', 'touch', 'power', 'brawl']) assert.equal(pat.stats[k], STAT_MAX, k);
  const m = modifiers(pat.stats);
  assert.equal(m.peckishAfter, Infinity, 'hunger stays at 6: never peckish');
  assert.deepEqual(data.characters.filter((c) => c.admin).map((c) => c.id), ['patrick']);
  assert.ok(validateCharacters({ characters: [{ id: 'z', name: 'Z', admin: 'yes' }] }).errors.some((e) => e.includes('"admin"')));
});
