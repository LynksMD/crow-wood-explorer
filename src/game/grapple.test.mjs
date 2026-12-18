import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRAPPLE } from './grapple/settings.js';
import { Escape, Struggle, gripOf, reverses } from './grapple/grappleRules.js';

const DT = 1 / 60;
/** Presses Y `rate` times a second for `secs`: true if they got out of it. */
const hold = (s, rate, secs) => {
  let next = 0;
  for (let t = 0; t < secs; t += DT) {
    if (rate && t >= next) { s.press(); next += 1 / rate; }
    if (s.tick(DT)) return true;
  }
  return false;
};

test('grip is Strength and Brawling, average 6', () => {
  assert.equal(gripOf({}), 6);
  assert.equal(gripOf({ power: 10, brawl: 8 }), 9);
});

test('do nothing and they get away; keep pressing and you hang on', () => {
  assert.equal(hold(new Struggle(6, 6), 0, 5), true);
  assert.equal(hold(new Struggle(6, 6), 4, 10), false);
});

test('someone stronger takes more pressing to hold', () => {
  const rate = (theirs) => { for (let r = 1; r < 20; r += 0.5) if (!hold(new Struggle(6, theirs), r, 10)) return r; return Infinity; };
  assert.ok(rate(9) > rate(6) && rate(6) > rate(3), `${rate(3)} ${rate(6)} ${rate(9)}`);
  assert.ok(rate(9) <= 8, 'even Shep can be held by pressing fast');
});

test('a takedown or throw needs a green bar, and costs you if not', () => {
  const s = new Struggle();
  s.bar = GRAPPLE.NEED - 0.01;
  assert.equal(s.attempt(), false);
  assert.ok(s.bar < GRAPPLE.NEED - 0.1);
  s.bar = GRAPPLE.NEED;
  assert.equal(s.attempt(), true);
});

test('only the strong turn it round, everyone else now and then', () => {
  assert.equal(reverses(GRAPPLE.REVERSE_GRIP, () => 0.99), true);
  assert.equal(reverses(6, () => 0.99), false);
  assert.equal(reverses(6, () => 0), true);
});

test('grabbed: mash Y and you get out in time; do nothing and you\'re thrown', () => {
  const run = (rate) => { const e = new Escape(6); let next = 0; for (let t = 0; t < 10; t += DT) { if (rate && t >= next) { e.press(); next += 1 / rate; } const r = e.tick(DT); if (r) return r; } return null; };
  assert.equal(run(0), 'thrown');
  assert.equal(run(6), 'free');
  assert.equal(new Escape(2).rules.ESCAPE, GRAPPLE.ESCAPE);
});
