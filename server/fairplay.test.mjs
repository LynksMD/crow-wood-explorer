// Fair play: node --test server/   (or npm test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from './room.js';
import { fairProgress, fairEquipped, maxStars, maxEarned, MONEY_BANK_MIN, MONEY_EARN_PER_MIN, OPENED_MS, RECORD_CEILING } from './fairplay.js';
import { START_POUNDS } from '../src/game/money.js';
import { popCount } from '../shared/records.js';
import { PAPER, roundPay } from '../src/game/jobs/paperRules.js';
import { bonusTime } from '../src/game/jobs/doors.js';

const NOW = OPENED_MS + 10 * 86400000;

test('money: more than anyone could have earned is refused', () => {
  const out = fairProgress({ moneyEarned: 100000000, moneySpent: 0 }, { now: NOW });
  assert.equal(out.moneyEarned, maxEarned(NOW));
  assert.equal(maxEarned(OPENED_MS), 0); // (no jobs yet)
  assert.equal(fairProgress({ moneyEarned: 5000 }, { now: NOW, before: { moneyEarned: 700 }, minutes: 0 }).moneyEarned, 700);
  // spending is kept, and can't be wound back to get money again
  const spent = fairProgress({ moneySpent: 300 }, { now: NOW, before: { moneySpent: 900 } });
  assert.equal(spent.moneySpent, 900);
});

test('money: wages from a paper round are kept, saved and loaded again', async () => {
  // eight houses as close as they come: nobody's quicker than that flat out
  const round = Array.from({ length: PAPER.houses }, (_, i) => ({ x: PAPER.first[0] + i * PAPER.next[0] * 2, z: 0 }));
  assert.ok(MONEY_EARN_PER_MIN * bonusTime(round, { x: 0, z: 0 }, PAPER) / 60 >= roundPay());
  const { room, join, tick } = lobby();
  const token = 'b'.repeat(32);
  const c = await join('Ann', { token });
  tick(120000);
  await room.message(c, JSON.stringify({ t: 'save', progress: { moneyEarned: roundPay(), moneySpent: 120 } }));
  assert.equal([...room.players.values()][0].profile.progress.moneyEarned, roundPay());
  const again = lobby();
  again.store.set(token, { progress: { moneyEarned: roundPay(), moneySpent: 120 } });
  assert.equal((await again.join('Ann', { token })).last('welcome').profile.progress.moneyEarned, roundPay());
});

test('money: a whole round is kept however often it saves, and the limit still holds', async () => {
  const { room, join, tick } = lobby();
  const c = await join('Ann');
  const save = (moneyEarned) => room.message(c, JSON.stringify({ t: 'save', progress: { moneyEarned } }));
  const kept = () => [...room.players.values()][0].profile.progress.moneyEarned;
  let earned = 0;
  for (let i = 0; i < PAPER.houses; i++) { tick(12000); earned += PAPER.perPaper; await save(earned); }
  earned += PAPER.bonus; // (at the same moment as the last paper)
  await save(earned);
  assert.equal(kept(), roundPay());
  // asking for a fortune every second for a minute gets you the limit and what was left over, no more
  for (let i = 0; i < 60; i++) { tick(1000); await save(1e8); }
  assert.ok(kept() <= MONEY_EARN_PER_MIN * (8 * 12 + 60) / 60, `${kept()}p`);
  // and an hour's idling doesn't save up an hour's wages
  const was = kept();
  tick(3600000); await save(was); tick(1000); await save(1e8);
  assert.ok(kept() - was <= MONEY_EARN_PER_MIN * (MONEY_BANK_MIN + 0.1), `${kept() - was}p`);
});

test('money: the top-up for a cut starting amount still works', () => {
  const spent = START_POUNDS * 100 + 500;
  const out = fairProgress({ moneyEarned: 500, moneySpent: spent }, { now: NOW });
  assert.equal(out.moneyEarned, 500); // balance 0, not negative
});

test('records past belief are dropped, normal ones kept', () => {
  const out = fairProgress({ swingJump: 9999, slideSpeed: 12.5, driftBest: 1e9 }, { now: NOW });
  assert.equal(out.swingJump, undefined);
  assert.equal(out.driftBest, undefined);
  assert.equal(out.slideSpeed, 12.5);
  assert.ok(RECORD_CEILING.swingJump > 6); // well past the weekly challenge
});

test('stars and crows are capped', () => {
  const out = fairProgress({ stars: 1e6, crowBits: -1 }, { now: NOW });
  assert.equal(out.stars, maxStars(NOW));
  assert.equal(out.crowBits, 2 ** 24 - 1);
  assert.equal(fairProgress({ stars: 5 }, { now: NOW }).stars, 5);
});

test('cosmetics need unlocking', () => {
  assert.deepEqual(fairEquipped(['crown', 'shades', 'feather'], { crowBits: 1 }), ['feather']);
  assert.deepEqual(fairEquipped(['crown'], { crowBits: 2 ** 24 - 1 }), ['crown']);
});

function lobby() {
  const store = new Map();
  const profiles = { load: async (k) => store.get(k) ?? null, save: async (k, d) => { store.set(k, structuredClone(d)); } };
  let t = NOW;
  const timers = { setTimeout: () => 0, clearTimeout: () => {} };
  const room = new Room('CROW-TEST2', { profiles, now: () => t, timers });
  const join = async (name, extra = {}) => {
    const c = { inbox: [], send: (s) => c.inbox.push(JSON.parse(s)), close: () => {} };
    c.last = (type) => [...c.inbox].reverse().find((m) => m.t === type);
    room.connect(c);
    await room.message(c, JSON.stringify({ t: 'hello', name, character: 'paddy', create: true, ...extra }));
    return c;
  };
  return { room, store, join, tick: (ms) => { t += ms; } };
}

test('a hand-made save message can\'t give you money, records or a crown', async () => {
  const { room, join } = lobby();
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(b, JSON.stringify({ t: 'save', progress: { moneyEarned: 99999999, swingJump: 500, stars: 99999 }, equipped: ['crown'] }));
  const p = [...room.players.values()].find((x) => x.name === 'Guest 2'); // (Ben: the second guest in)
  assert.equal(p.profile.progress.moneyEarned, 0);
  assert.equal(p.profile.progress.swingJump, undefined);
  assert.equal(p.profile.progress.stars, 0, 'online, stars only come as fast as anyone earns them');
  assert.deepEqual(p.profile.equipped, []);
  // and Ann's leaderboard never sees it
  const rec = a.last('rec');
  assert.ok(!rec || !rec.rec.swingJump);
  assert.ok(!rec || !rec.eq.includes('crown'));
});

test('a cheated profile already in storage is cleaned when it loads', async () => {
  const { store, join } = lobby();
  const token = 'a'.repeat(32);
  store.set(token, { progress: { moneyEarned: 5e6, skateAir: 300 }, equipped: ['crown'] });
  const c = await join('Ann', { token });
  const w = c.last('welcome');
  assert.equal(w.profile.progress.moneyEarned, maxEarned(NOW)); // £50,000 → what a few days' work could pay
  assert.equal(w.profile.progress.skateAir, undefined);
  assert.deepEqual(w.profile.equipped, []);
});

test('saying you\'re in a car without one doesn\'t give car speed', async () => {
  const { room, join, tick } = lobby();
  const a = await join('Ann');
  await join('Ben');
  await room.message(a, JSON.stringify({ t: 'st', p: [0, 0, 0], f: 0, s: 0 }));
  tick(1000);
  await room.message(a, JSON.stringify({ t: 'st', p: [35, 0, 0], f: 0, s: 35, m: 'car' })); // no v
  assert.deepEqual(a.last('fix').p, [0, 0, 0]);
  tick(1000);
  await room.message(a, JSON.stringify({ t: 'st', p: [35, 0, 0], f: 0, s: 35, m: 'car', v: 7 })); // really driving
  assert.equal([...room.players.values()][0].p[0], 35);
});

test('online, progress only grows by what the server saw earned', async () => {
  const { witnessed, evidenceOf } = await import('./fairplay.js');
  const claim = { swingJump: 80, slideSpeed: 20, stars: 500, crowBits: 2 ** 24 - 1, onceBounceWins: 50, keeperBeaten: 9 };
  // just joined, never on anything: nothing new counts (what was kept before stays)
  const out = witnessed(claim, { now: NOW, base: { stars: 2, crowBits: 1 }, before: { slideSpeed: 9 }, minutes: 0 });
  assert.equal(out.swingJump, undefined);
  assert.equal(out.slideSpeed, 9);
  assert.equal(out.stars, 2);
  assert.equal(out.crowBits, 1);
  assert.equal(out.onceBounceWins, 0);
  assert.equal(out.keeperBeaten, 0);
  // ten minutes in, just off a swing, one showdown won: the swing jump, 40 stars, 20 crows, 10 wins, 1 keeper
  const later = witnessed(claim, { now: NOW, base: { crowBits: 1 }, seen: { swing: NOW - 5000 }, minutes: 10, wins: 1 });
  assert.equal(later.swingJump, 80);
  assert.equal(later.slideSpeed, undefined, 'never seen on the slide');
  assert.equal(later.stars, 40);
  assert.equal(popCount(later.crowBits), 21);
  assert.equal(later.onceBounceWins, 10);
  assert.equal(later.keeperBeaten, 1);
  assert.equal(evidenceOf('swing:2/1'), 'swing');
  assert.equal(evidenceOf('p:Slide'), 'slide');
  assert.equal(evidenceOf('roundabout:0/3'), 'roundabout');
  assert.equal(evidenceOf(null, true), 'drive');
  assert.equal(evidenceOf('p:Hang'), null);
});
