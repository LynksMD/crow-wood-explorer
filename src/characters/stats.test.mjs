import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  STATS, STAT_KEYS, STAT_AVERAGE, STAT_BUDGET, normaliseStats, statTotal, modifiers, maxSpeedFactor, validateCharacters,
} from './stats.js';
import { MODE_SPEED } from '../../shared/protocol.js';

const publicDir = fileURLToPath(new URL('../../public/characters/', import.meta.url));
const data = JSON.parse(readFileSync(`${publicDir}characters.json`, 'utf8'));

test('average stats change nothing', () => {
  const m = modifiers({});
  for (const k of ['speed', 'jump', 'climbTime', 'timing', 'accuracy', 'reach', 'kick']) assert.equal(m[k], 1, k);
  assert.deepEqual(normaliseStats(undefined), Object.fromEntries(STAT_KEYS.map((k) => [k, STAT_AVERAGE])));
});

test('stats are clamped and rounded', () => {
  assert.deepEqual(normaliseStats({ pace: 99, stamina: -3, hops: 6.6, touch: 'x' }), { pace: 10, stamina: 1, hops: 7, touch: 6, power: 6 });
});

test('every stat moves its numbers the right way and stays sane', () => {
  const lo = modifiers(Object.fromEntries(STAT_KEYS.map((k) => [k, 1])));
  const hi = modifiers(Object.fromEntries(STAT_KEYS.map((k) => [k, 10])));
  assert.ok(hi.speed > 1 && lo.speed < 1);
  assert.ok(hi.sprintTime > lo.sprintTime && lo.sprintTime >= 5);
  assert.ok(hi.recoverTime < lo.recoverTime && hi.recoverTime > 0);
  assert.ok(hi.jump > 1 && lo.jump > 0.7);
  assert.ok(hi.climbTime < 1 && lo.climbTime > 1);
  assert.ok(hi.timing > 1 && lo.timing > 0.5);
  assert.ok(hi.accuracy < 1 && hi.accuracy > 0.5);
  assert.ok(hi.kick > 1 && lo.kick > 0.5);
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
  for (const c of data.characters.filter((c) => c.stats)) assert.ok(statTotal(c.stats) <= STAT_BUDGET, c.id);
});

test('the validator catches mistakes', () => {
  const bad = {
    player: 'nobody',
    characters: [
      { id: 'a', name: 'A', stats: { pace: 10, stamina: 10, hops: 10, touch: 10, power: 10 } },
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
