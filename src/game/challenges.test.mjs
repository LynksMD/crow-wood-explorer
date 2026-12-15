import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pick, dayKey, weekKey, daysBetween, parseSlot, formatSlot, step, bumpStreak, currentStreak,
  mergeValue, recordsOf, rank, PER_SET, TEMPLATES,
} from './challenges.js';

test('dates: local day key, Monday week key, day differences', () => {
  assert.equal(dayKey(new Date(2026, 11, 14, 23, 59)), '2026-12-14');
  assert.equal(weekKey(new Date(2026, 11, 14)), '2026-12-14'); // a Monday
  assert.equal(weekKey(new Date(2026, 11, 20)), '2026-12-14'); // the Sunday after
  assert.equal(weekKey(new Date(2026, 11, 13)), '2026-12-07'); // the Sunday before
  assert.equal(weekKey(new Date(2027, 0, 1)), '2026-12-28'); // across the year
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2); // across the clocks changing
});

test('the same day gives everyone the same challenges, about different things', () => {
  const a = pick('day', '2026-12-14'), b = pick('day', '2026-12-14');
  assert.deepEqual(a, b);
  assert.equal(a.length, PER_SET);
  assert.equal(new Set(a.map((c) => c.ev)).size, PER_SET);
  const days = new Set();
  for (let d = 1; d <= 28; d++) days.add(pick('day', `2026-02-${String(d).padStart(2, '0')}`).map((c) => c.id).join());
  assert.ok(days.size > 15, 'days differ');
  for (const c of pick('week', '2026-12-14')) assert.equal(c.target, TEMPLATES.find((t) => t.id === c.id).week);
});

test('no crow challenges once every crow is found', () => {
  for (let d = 1; d <= 28; d++) {
    assert.ok(pick('day', `2026-02-${String(d).padStart(2, '0')}`, { noCrows: true }).every((c) => c.ev !== 'crow'));
  }
});

test('best, count (with a minimum) and sum challenges complete once', () => {
  const chs = [
    { ev: 'swingJump', kind: 'best', target: 4 },
    { ev: 'swingJump', kind: 'count', min: 2, target: 2 },
    { ev: 'drift', kind: 'sum', target: 500 },
  ];
  let v = [0, 0, 0];
  let r = step(chs, v, 'swingJump', 1.5); // too short to count
  assert.deepEqual(r.values, [1.5, 0, 0]);
  r = step(chs, r.values, 'swingJump', 4.2);
  assert.deepEqual(r.completed, [0]);
  r = step(chs, r.values, 'swingJump', 2.1);
  assert.deepEqual(r.completed, [1]);
  assert.equal(r.all, false);
  r = step(chs, r.values, 'swingJump', 9); // already done: nothing new
  assert.deepEqual(r.completed, []);
  r = step(chs, r.values, 'drift', 300);
  r = step(chs, r.values, 'drift', 250);
  assert.deepEqual(r.completed, [2]);
  assert.equal(r.all, true);
  v = r.values;
  assert.equal(step(chs, v, 'drift', 999).all, false, 'the set is only finished once');
});

test('saved slots: a new date starts fresh; round trip', () => {
  assert.deepEqual(parseSlot('2026-12-13|4,1,0', '2026-12-14'), { key: '2026-12-14', values: [0, 0, 0] });
  const s = parseSlot('2026-12-14|4.25,1', '2026-12-14');
  assert.deepEqual(s.values, [4.25, 1, 0]);
  assert.equal(formatSlot(s), '2026-12-14|4.25,1,0');
  assert.deepEqual(parseSlot(undefined, 'x').values, [0, 0, 0]);
  assert.deepEqual(parseSlot('2026-12-14|nope,-3,2', '2026-12-14').values, [0, 0, 2]);
});

test('streaks count days in a row and lapse after a missed day', () => {
  let s = bumpStreak(undefined, '2026-12-14');
  assert.equal(s, '2026-12-14|1');
  assert.equal(bumpStreak(s, '2026-12-14'), s);
  s = bumpStreak(s, '2026-12-15');
  assert.equal(s, '2026-12-15|2');
  assert.equal(currentStreak(s, '2026-12-16'), 2, 'still alive the next day');
  assert.equal(currentStreak(s, '2026-12-17'), 0);
  assert.equal(bumpStreak(s, '2026-12-18'), '2026-12-18|1');
});

test('merging this browser with the server keeps the best of both', () => {
  assert.equal(mergeValue('crowBits', 0b0101, 0b0011), 0b0111);
  assert.equal(mergeValue('swingJump', 3, 4.5), 4.5);
  assert.equal(mergeValue('day', '2026-12-14|1,0,3', '2026-12-14|2,0,1'), '2026-12-14|2,0,3');
  assert.equal(mergeValue('day', '2026-12-13|9,9,9', '2026-12-14|0,1,0'), '2026-12-14|0,1,0');
  assert.equal(mergeValue('x', undefined, 3), 3);
  assert.equal(mergeValue('name', 'mine', 'theirs'), 'mine');
});

test('leaderboard: records from progress, ranked best first', () => {
  const rec = recordsOf({ swingJump: 4.2, crowBits: 0b1011, onceBounceGames: 3, stars: 0, junk: 'x' });
  assert.deepEqual(rec, { swingJump: 4.2, crows: 3 });
  const rows = rank('swingJump', [
    { name: 'Sam', rec: { swingJump: 3.1 } },
    { name: 'You', you: true, rec },
    { name: 'Alex', rec: {} },
    { name: 'Jo', rec: { swingJump: 5 }, online: true },
  ]);
  assert.deepEqual(rows.map((r) => r.name), ['Jo', 'You', 'Sam']);
  assert.equal(rows[0].online, true);
});
