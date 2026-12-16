import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASKS, pickAsk, TEMPER, angerAfter, outcome, askRound, overShoulder, ROUNDS, askPence,
  TALK_AT, SHOUT_AT, LOSE_AT, CHASE_SPEED,
} from './johnRules.js';
import { modifiers, STAT_MIN } from '../characters/stats.js';

test('he asks for 20p, 50p or £1, with the chances in the table', () => {
  assert.ok(Math.abs(ASKS.reduce((s, a) => s + a.chance, 0) - 1) < 1e-9);
  assert.equal(pickAsk(() => 0), '20p');
  assert.equal(pickAsk(() => 0.6), '50p');
  assert.equal(pickAsk(() => 0.99), '£1');
});

test('ranges nest, and a chase is faster than a walk but slower than the same character\'s run', () => {
  assert.ok(TALK_AT < SHOUT_AT && SHOUT_AT < LOSE_AT);
  const { speed } = modifiers({ pace: STAT_MIN }); // (his speed is scaled by the same number)
  assert.ok(CHASE_SPEED * speed > 4.2 * speed && CHASE_SPEED * speed < 8.5 * speed);
});

test('paying calms him, cheek winds him up more than an excuse, and it stays between 0 and 1', () => {
  for (const r of [0, 0.5, 0.999]) {
    assert.ok(angerAfter(0.5, 'pay', () => r) < 0.5);
    assert.ok(angerAfter(0.5, 'polite', () => r) > 0.5);
  }
  assert.ok(TEMPER.cheeky[0] > TEMPER.polite[1]);
  assert.equal(angerAfter(0.9, 'cheeky', () => 1), 1);
  assert.equal(angerAfter(0, 'pay', () => 0), 0);
});

test('paying never ends in an attack; a full meter does; calm to the end and he leaves', () => {
  assert.equal(outcome('pay', 1, 0), 'paid');
  assert.equal(outcome('cheeky', 1, 0), 'attack');
  assert.equal(outcome('polite', 0.4, 0), 'again');
  assert.equal(outcome('polite', 0.99, ROUNDS - 1), 'leaves');
});

test('anger carries over: polite every time is fine at first, but he snaps in the end', () => {
  let anger = 0, meetings = 0, end = '';
  while (end !== 'attack' && meetings < 20) {
    meetings++;
    for (let round = 0; ; round++) {
      anger = angerAfter(anger, 'polite', () => 0.5);
      end = outcome('polite', anger, round);
      if (end !== 'again') break;
    }
    if (meetings === 1) assert.equal(end, 'leaves');
  }
  assert.equal(end, 'attack');
  assert.ok(meetings > 1 && meetings <= 4, `${meetings} meetings`);
});

test('every round has three answers, with the amount filled in', () => {
  for (let round = 0; round < ROUNDS; round++) {
    for (const r of [0, 0.5, 0.999]) {
      const a = askRound(round, '50p', () => r);
      assert.deepEqual(a.options.map((o) => o.kind), ['pay', 'polite', 'cheeky']);
      assert.ok(a.line.includes('50p'));
      for (const s of [a.line, ...a.options.map((o) => o.text)]) assert.ok(s && !s.includes('{'), s);
    }
  }
});

test('both camera angles stay on the same side of the line between you (180° rule)', () => {
  const you = { x: 3, y: 0, z: -2 }, john = { x: 4.2, y: 0, z: -0.8 };
  const d = Math.hypot(john.x - you.x, john.z - you.z);
  const line = { x: (john.x - you.x) / d, z: (john.z - you.z) / d };
  const sideOf = (p) => Math.sign(line.x * (p.z - you.z) - line.z * (p.x - you.x));
  for (const side of [1, -1]) {
    for (const aspect of [1.6, 0.46]) {
      const a = overShoulder(you, john, line, side, aspect).cam, b = overShoulder(john, you, line, side, aspect).cam;
      assert.equal(sideOf(a), side);
      assert.equal(sideOf(b), side);
      assert.ok(a.y > 1.75); // just above head height
    }
  }
});

test('paying him costs what he asked for; not having it winds him up less than an excuse', () => {
  assert.deepEqual(ASKS.map((a) => askPence(a.amount)), [20, 50, 100]);
  assert.ok(TEMPER.broke[1] > 0 && TEMPER.broke[1] < TEMPER.polite[1]);
  assert.equal(outcome('broke', 0.5, 0), 'again');
});
