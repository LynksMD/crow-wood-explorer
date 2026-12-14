import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMatch, startPoint, release, tap, kick, landed, hitFence, canReturn, restart, fault,
} from './onceBounceRules.js';

const IN = (half) => ({ inCourt: true, half });

/** Serve by `who`, `n` keepy-uppies, then return it. */
function serveAndReturn(m, who, n = 2) {
  assert.equal(m.phase, 'serve');
  assert.equal(m.turn, who);
  assert.ok(release(m, who).ok);
  for (let i = 0; i < n; i++) assert.ok(tap(m, who).ok);
  return kick(m, who);
}

test('intro → first serve is yours', () => {
  const m = createMatch();
  assert.equal(m.phase, 'intro');
  startPoint(m);
  assert.equal(m.phase, 'serve');
  assert.equal(m.turn, 0);
});

test('a full rally: serve, bounce, keepy-uppies, return, then a drop', () => {
  const m = startPoint(createMatch());
  assert.ok(serveAndReturn(m, 0).ok);
  assert.equal(m.phase, 'flight');
  assert.equal(m.turn, 1);
  // Lano can't touch it before the bounce
  assert.deepEqual(tap(m, 1), { ok: false, why: 'bounce-first' });
  assert.equal(landed(m, IN(1)), null); // the one allowed bounce
  assert.ok(m.bounced);
  assert.ok(tap(m, 1).ok); // caught on the bounce
  assert.equal(m.phase, 'juggle');
  assert.ok(tap(m, 1).ok);
  assert.ok(kick(m, 1).ok);
  assert.equal(m.rally, 2);
  assert.equal(landed(m, IN(0)), null);
  assert.ok(tap(m, 0).ok);
  const p = landed(m, IN(0)); // you let it fall
  assert.equal(p.reason, 'drop');
  assert.equal(p.winner, 1);
  assert.deepEqual(m.score, [0, 1]);
  assert.equal(m.phase, 'point');
});

test('you must do the minimum keepy-uppies before returning', () => {
  const m = startPoint(createMatch());
  release(m, 0);
  assert.deepEqual(kick(m, 0), { ok: false, why: 'need-touches' });
  tap(m, 0);
  assert.equal(canReturn(m, 0), false);
  tap(m, 0);
  assert.equal(canReturn(m, 0), true);
  assert.equal(canReturn(m, 1), false);
});

test('out of bounds, short, fence on the full and two bounces all lose the point', () => {
  let m = startPoint(createMatch());
  serveAndReturn(m, 0);
  assert.equal(landed(m, { inCourt: false, half: 1 }).reason, 'out');
  assert.deepEqual(m.score, [0, 1]);

  m = startPoint(createMatch());
  serveAndReturn(m, 0);
  assert.equal(landed(m, IN(0)).reason, 'short');
  assert.deepEqual(m.score, [0, 1]);

  m = startPoint(createMatch());
  serveAndReturn(m, 0);
  assert.equal(hitFence(m).reason, 'fence');
  assert.deepEqual(m.score, [0, 1]);

  m = startPoint(createMatch());
  serveAndReturn(m, 0);
  landed(m, IN(1));
  assert.equal(hitFence(m), null); // after the bounce the fence is just a fence
  const p = landed(m, IN(1));
  assert.equal(p.reason, 'two-bounces');
  assert.equal(p.winner, 0);
});

test('dropping your own serve loses the point', () => {
  const m = startPoint(createMatch());
  release(m, 0);
  assert.equal(landed(m, IN(0)).reason, 'drop');
  assert.deepEqual(m.score, [0, 1]);
});

test('serve alternates every point', () => {
  const m = startPoint(createMatch());
  release(m, 0); landed(m, IN(0));
  startPoint(m);
  assert.equal(m.server, 1);
  assert.equal(m.turn, 1);
  release(m, 1); landed(m, IN(1));
  startPoint(m);
  assert.equal(m.server, 0);
});

test('trick bonus: 6 keepy-uppies in a turn is +1, once per turn', () => {
  const m = startPoint(createMatch());
  release(m, 0);
  for (let i = 0; i < 5; i++) assert.equal(tap(m, 0).bonus, undefined);
  assert.equal(tap(m, 0).bonus, true);
  assert.deepEqual(m.score, [1, 0]);
  for (let i = 0; i < 6; i++) assert.equal(tap(m, 0).bonus, undefined);
  assert.deepEqual(m.score, [1, 0]);
  assert.equal(m.best[0], 12);
  // a new turn can earn it again
  kick(m, 0); landed(m, IN(1));
  for (let i = 0; i < 6; i++) tap(m, 1);
  assert.deepEqual(m.score, [1, 1]);
});

test('events outside play are ignored', () => {
  const m = createMatch();
  assert.equal(landed(m, IN(0)), null);
  assert.equal(tap(m, 0).ok, false);
  startPoint(m);
  assert.equal(tap(m, 1).ok, false);
  assert.equal(release(m, 1).ok, false);
  release(m, 0); landed(m, IN(0));
  assert.equal(m.phase, 'point');
  assert.equal(landed(m, IN(0)), null); // the ball rolling on after the point
  assert.deepEqual(m.score, [0, 1]);
});

test('a full match to 7, then restart', () => {
  const m = startPoint(createMatch());
  let guard = 0;
  while (m.phase !== 'over' && guard++ < 50) {
    const s = m.server;
    serveAndReturn(m, s);
    landed(m, IN(1 - s));
    // Lano's serves: you let it bounce twice. Your serves: Lano returns it and you drop it.
    if (s === 1) { assert.equal(landed(m, IN(0)).reason, 'two-bounces'); } else { tap(m, 1); tap(m, 1); assert.ok(kick(m, 1).ok); landed(m, IN(0)); tap(m, 0); assert.equal(landed(m, IN(0)).reason, 'drop'); }
    if (m.phase === 'point') startPoint(m);
  }
  assert.equal(m.phase, 'over');
  assert.equal(m.winner, 1);
  assert.equal(m.score[1], 7);
  // nothing scores after the end
  assert.equal(fault(m, 1, 'drop'), null);
  assert.equal(m.score[1], 7);
  restart(m);
  assert.deepEqual(m.score, [0, 0]);
  assert.equal(m.phase, 'serve');
  assert.equal(m.turn, 0);
  assert.equal(m.winner, null);
});

test('a bonus point can win the match mid-rally', () => {
  const m = startPoint(createMatch());
  m.score = [6, 3];
  release(m, 0);
  for (let i = 0; i < 6; i++) tap(m, 0);
  assert.equal(m.phase, 'over');
  assert.equal(m.winner, 0);
  assert.equal(landed(m, IN(0)), null);
  assert.deepEqual(m.score, [7, 3]);
});
