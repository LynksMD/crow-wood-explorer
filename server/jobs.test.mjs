// Money online is only what the server saw earned (server/jobs.js, GitHub #115): a lobby watches each job
// and pays the job's own wages for what it saw done, there and then. node --test server/jobs.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from './room.js';
import { AccountService, MemoryStore } from './accounts.js';
import { JOBS, PEDAL, fairRoute, useSpots, spotIndex, realSpot } from './jobs.js';
import jobSpots from '../shared/jobSpots.json' with { type: 'json' };
import { START_POUNDS } from '../src/game/money.js';
import { PAPER, roundPay } from '../src/game/jobs/paperRules.js';
import { LEAFLETS, leafletPay } from '../src/game/jobs/leafletRules.js';
import { WASH, washPay, pickCars } from '../src/game/jobs/carWashRules.js';
import { frontDoors, pickRound } from '../src/game/jobs/doors.js';

const START = Date.UTC(2026, 11, 17, 12);
const PW = 'correct horse battery';
const BIKE = [...PEDAL][0];
const SURRON = 2901; // (location.config.json: the corner shop's Sur-Ron)
assert.ok(!PEDAL.has(SURRON));

// a street of terraces either side of a road along x, the shop's door at the origin (as in jobs.test.mjs)
const terrace = (x, side) => ({
  style: 'house', kind: 'terrace', area: 120, rings: [],
  front: side > 0 ? { ax: x, az: 10, bx: x + 18, bz: 10, len: 18, nx: 0, nz: -1, doors: [3, 9, 15] } : { ax: x + 18, az: -10, bx: x, bz: -10, len: 18, nx: 0, nz: 1, doors: [3, 9, 15] },
});
const street = [];
for (let x = -220; x < 220; x += 22) street.push(terrace(x, 1), terrace(x, -1));
const DOORS = frontDoors(street);
const CARS = [];
for (let x = -150; x <= 150; x += 12) CARS.push({ x, z: 4, rot: 0 }, { x, z: -4, rot: Math.PI });
const SHOP = { x: 0, z: 0 };
// the server's list of real doors and cars is this street's (shared/jobSpots.json is the real map's)
useSpots({ doors: DOORS.flatMap((d) => [d.x, d.z]), cars: CARS.flatMap((c) => [c.x, c.z]) });
const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const route = (kind, seed = 7) => (kind === 'wash' ? pickCars(CARS, SHOP, () => true, rng(seed)) : pickRound(DOORS, SHOP, kind === 'paper' ? PAPER : LEAFLETS, rng(seed)));
const SPACE = { paper: 'shop:w1', wash: 'shop:w1', leaflets: 'takeaway:w2' };
const PAY = { paper: roundPay(), leaflets: leafletPay(), wash: washPay() };

/** A lobby on a fake clock, wired like server/worker.js: token profiles, and accounts when `svc` is given. */
function world({ svc = null } = {}) {
  let t = START;
  const clock = { now: () => (svc ? svc.now() : t), advance: (ms) => (svc ? svc.advance(ms) : (t += ms)) };
  const profiles = new Map();
  const room = new Room('CROW-WAGES', {
    profiles: { load: async (k) => profiles.get(k) ?? null, save: async (k, d) => { profiles.set(k, structuredClone(d)); } },
    accounts: svc ? { load: async (id) => svc.loadProfile(id), save: async (id, p) => svc.saveProfile(id, p) } : null,
    now: () => clock.now(),
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
  });
  const send = (b, msg) => room.message(b.conn, JSON.stringify(msg));
  /** A player's browser: its own progress (like Profile in src/net/Online.js), where it is, and what it's riding. */
  const browser = ({ accountId = null } = {}) => {
    const b = { accountId, token: null, progress: {}, conn: null, x: 0, z: -3, v: null };
    b.join = async () => {
      const c = { inbox: [], send: (s) => c.inbox.push(JSON.parse(s)), close: () => {} };
      b.conn = c;
      room.connect(c, { accountId });
      await room.message(c, JSON.stringify({ t: 'hello', character: 'paddy', create: true, ...(b.token ? { token: b.token } : {}) }));
      const w = c.inbox.findLast((m) => m.t === 'welcome');
      b.token = w.token;
      for (const [k, v] of Object.entries(w.profile.progress)) if (typeof v === 'number') b.progress[k] = Math.max(b.progress[k] || 0, v);
      await b.save(); // (Online.onWelcome saves straight away)
      await b.st();
      return w;
    };
    b.save = () => send(b, { t: 'save', progress: b.progress, equipped: [] });
    b.st = () => send(b, { t: 'st', p: [b.x, 0, b.z], f: 0, s: 0, ...(b.v !== null ? { m: 'car', v: b.v } : {}) });
    /** Goes to (x, z) at `speed` m/s, sending a position every 0.2 s (as the game does, 15 a second). */
    b.go = async (x, z, speed = 8) => {
      for (;;) {
        const d = Math.hypot(x - b.x, z - b.z), step = speed * 0.2;
        clock.advance(200);
        if (d <= step) { b.x = x; b.z = z; await b.st(); return; }
        b.x += ((x - b.x) / d) * step; b.z += ((z - b.z) / d) * step;
        await b.st();
      }
    };
    b.into = async (space) => { clock.advance(300); await send(b, { t: 'in', s: space, p: [600, 0, 0] }); };
    b.out = async () => { clock.advance(300); await send(b, { t: 'in', s: null, p: [SHOP.x, 0, SHOP.z - 1] }); b.x = SHOP.x; b.z = SHOP.z - 1; await b.st(); };
    b.job = (msg) => send(b, { t: 'job', ...msg });
    b.leave = () => room.disconnect(b.conn, true);
    b.me = () => [...room.players.values()].find((p) => p.conn === b.conn);
    b.money = () => b.me()?.profile.progress.moneyEarned ?? 0;
    b.paid = () => b.conn.inbox.filter((m) => m.t === 'job' && m.a === 'paid').reduce((s, m) => s + m.n, 0);
    /** The game's own count goes up as it pays (Money.earn), and it saves. */
    b.earn = async (n) => { b.progress.moneyEarned = (b.progress.moneyEarned || 0) + n; await b.save(); };
    b.spend = async (n) => { b.progress.moneySpent = (b.progress.moneySpent || 0) + n; await b.save(); };
    return b;
  };
  /**
   * A job done honestly: in at the counter, take it, out, (on a push bike), round every stop at `speed`,
   * close enough, then done. `order`: which stop when (any order's fine), `stand`: how far from each.
   */
  const work = async (b, kind, { stops = route(kind), speed = kind === 'paper' ? 10 : 7, order = stops.map((_, i) => i), stand = 1, bike = BIKE, quick = true } = {}) => {
    await b.go(SHOP.x, SHOP.z - 1); // (back to the shop)
    await b.into(SPACE[kind]);
    clock.advance(3000); // (a word with Raj)
    await b.job({ a: 'start', k: kind, from: [SHOP.x, SHOP.z], at: stops.map((s) => [s.x, s.z]) });
    await b.out();
    if (kind === 'paper') { b.v = bike; clock.advance(1000); await b.st(); }
    for (const i of order) {
      const s = stops[i];
      await b.go(s.x, s.z - stand, speed);
      if (kind === 'wash') for (let side = 0; side < 4; side++) { clock.advance(WASH.scrub * 1000 + 300); await b.st(); }
      await b.job({ a: 'do', i });
      if (kind !== 'paper') await b.earn(JOBS[kind].per);
    }
    if (kind === 'paper') { clock.advance(600); await b.earn(PAPER.perPaper * stops.length); } // (they land)
    await b.job({ a: 'done', q: quick ? 1 : 0 });
    if (quick) await b.earn(JOBS[kind].bonus);
    if (kind === 'paper') { b.v = null; await b.st(); }
  };
  return { room, profiles, clock, browser, work };
}

async function account(username) {
  let t = START;
  const svc = new AccountService({ store: new MemoryStore(), now: () => t, iterations: 1000, legacy: { take: async () => null } });
  svc.advance = (ms) => { t += ms; };
  const res = await svc.handle(new Request('https://crow.example/api/auth/signup', {
    method: 'POST', headers: { origin: 'https://crow.example', 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify({ username, password: PW }),
  }));
  const { user } = await res.json();
  return { svc, id: user.id };
}

test('the routes the games pick keep to the rules the server checks', () => {
  for (let s = 1; s < 40; s++) {
    for (const kind of ['paper', 'leaflets', 'wash']) assert.ok(fairRoute(route(kind, s * 7919), SHOP, JOBS[kind]), `${kind} ${s}`);
  }
});

for (const kind of ['paper', 'leaflets', 'wash']) {
  test(`guest: an honest ${kind} round is paid in full, each stop the moment it's done`, async () => {
    const w = world();
    const a = w.browser();
    await a.join();
    const stops = route(kind);
    let seen = 0;
    const orig = a.job;
    a.job = async (msg) => {
      await orig(msg);
      if (msg.a === 'do') { seen += JOBS[kind].per; assert.equal(a.money(), seen, `paid at once for stop ${msg.i}`); }
    };
    await w.work(a, kind, { stops });
    assert.equal(a.money(), PAY[kind], 'the whole round, bonus and all');
    assert.equal(a.paid(), PAY[kind], 'and they were told');
    assert.equal(a.progress.moneyEarned, PAY[kind], '(the game paid itself the same)');
    a.leave();
    assert.equal(w.profiles.get(a.token).progress.moneyEarned, PAY[kind], 'kept');
    const back = await a.join();
    assert.equal(back.profile.progress.moneyEarned, PAY[kind]);
  });
}

test('guest: stops can be done in any order, and two rounds back to back are both paid in full', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  const stops = route('leaflets', 3);
  await w.work(a, 'leaflets', { stops, order: [...stops.keys()].reverse(), quick: false }); // (the long way round: no bonus)
  assert.equal(a.money(), LEAFLETS.houses * LEAFLETS.perLeaflet);
  await w.work(a, 'paper');
  await w.work(a, 'paper', { stops: route('paper', 99) });
  assert.equal(a.money(), LEAFLETS.houses * LEAFLETS.perLeaflet + 2 * roundPay());
});

test('account: an honest round goes into verified and their own save at once, every round (it used to freeze)', async () => {
  const { svc, id } = await account('Rounder');
  const w = world({ svc });
  const a = w.browser({ accountId: id });
  await a.join();
  for (let r = 1; r <= 3; r++) {
    await w.work(a, 'paper', { stops: route('paper', r) });
    w.clock.advance(21000); // (a lobby writes at most every 20 s)
    await a.save();
    assert.equal(svc.store.verified(id).progress.moneyEarned, 250 * r, `verified after round ${r}`);
    assert.equal(svc.store.save(id).data.profile.progress.moneyEarned, 250 * r, `own save after round ${r}`);
  }
  await w.work(a, 'wash');
  a.leave(); // (written straight away on leaving)
  assert.equal(svc.store.verified(id).progress.moneyEarned, 750 + washPay());
});

test('account: what a lobby saw them earn follows them to another device', async () => {
  const { svc, id } = await account('Traveller');
  const w = world({ svc });
  const a = w.browser({ accountId: id });
  await a.join();
  await w.work(a, 'paper');
  await w.work(a, 'leaflets');
  a.leave();
  const other = w.browser({ accountId: id }); // nothing in this browser
  const back = await other.join();
  assert.equal(back.profile.progress.moneyEarned, roundPay() + leafletPay());
  assert.equal(other.progress.moneyEarned, roundPay() + leafletPay(), 'their game takes it on');
  assert.equal(svc.store.verified(id).progress.moneyEarned, roundPay() + leafletPay());
});

test('cheat: deliveries from somewhere else (a teleport, a stop you\'re not at) are refused', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  const stops = route('paper');
  await a.into('shop:w1');
  await a.job({ a: 'start', k: 'paper', from: [0, 0], at: stops.map((s) => [s.x, s.z]) });
  await a.out();
  a.v = BIKE;
  await a.st();
  // straight to the last house in one message: the position's refused ('fix'), so the paper is too
  w.clock.advance(200);
  a.x = stops[7].x; a.z = stops[7].z;
  await a.st();
  assert.ok(a.conn.inbox.some((m) => m.t === 'fix'));
  await a.job({ a: 'do', i: 7 });
  assert.equal(a.money(), 0);
  // ride to the first, then claim one down the street
  a.x = 0; a.z = -1;
  await a.go(stops[0].x, stops[0].z - 1, 10);
  await a.job({ a: 'do', i: 5 });
  assert.equal(a.money(), 0);
  await a.job({ a: 'do', i: 0 });
  assert.equal(a.money(), PAPER.perPaper);
  // and a done that isn't done pays no bonus
  await a.job({ a: 'done', q: 1 });
  assert.equal(a.money(), PAPER.perPaper);
});

test('cheat: the same stop twice, a stop that isn\'t on the round, or a made-up amount pay nothing more', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  const stops = route('leaflets');
  await a.into('takeaway:w2');
  await a.job({ a: 'start', k: 'leaflets', from: [0, 0], at: stops.map((s) => [s.x, s.z]) });
  await a.out();
  await a.go(stops[0].x, stops[0].z - 1);
  await a.job({ a: 'do', i: 0, n: 5000, pay: 5000 });
  assert.equal(a.money(), LEAFLETS.perLeaflet, 'the job\'s pay, not what the message says');
  for (const i of [0, 0, -1, 12, 99, 1.5, '1', null]) await a.job({ a: 'do', i });
  assert.equal(a.money(), LEAFLETS.perLeaflet);
  await a.job({ a: 'paid', n: 9999 });
  await a.job({ a: 'done', q: 1, bonus: 9999 });
  assert.equal(a.money(), LEAFLETS.perLeaflet);
});

test('cheat: faster than a push bike goes is refused, even with car speed', async () => {
  // eight doors 22 m apart down one side of the street (it keeps to the rules)
  const stops = [];
  for (const d of DOORS.filter((q) => q.z > 0 && q.x >= 40).sort((a, b) => a.x - b.x)) if (stops.length < PAPER.houses && (!stops.length || d.x - stops.at(-1).x >= 22)) stops.push(d);
  assert.ok(fairRoute(stops, SHOP, JOBS.paper));
  const w = world();
  const a = w.browser();
  await a.join();
  // 35 m/s on the push bike's id (the server allows car speed for anything you ride): not a paper
  await w.work(a, 'paper', { stops, speed: 35 });
  assert.equal(a.money(), 0);
  // and at a push bike's speed, every one
  const b = w.browser();
  await b.join();
  await w.work(b, 'paper', { stops, speed: 11 });
  assert.equal(b.money(), roundPay());
});

test('cheat: papers only count from a push bike, leaflets and washing only on foot', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  await w.work(a, 'paper', { bike: SURRON });
  assert.equal(a.money(), 0, 'on the Sur-Ron');
  const b = w.browser();
  await b.join();
  const stops = route('paper');
  await b.into('shop:w1');
  await b.job({ a: 'start', k: 'paper', from: [0, 0], at: stops.map((s) => [s.x, s.z]) });
  await b.out();
  await b.go(stops[0].x, stops[0].z - 1);
  await b.job({ a: 'do', i: 0 });
  assert.equal(b.money(), 0, 'on foot');
  const c = w.browser();
  await c.join();
  const doors = route('leaflets');
  await c.into('takeaway:w2');
  await c.job({ a: 'start', k: 'leaflets', from: [0, 0], at: doors.map((s) => [s.x, s.z]) });
  await c.out();
  c.v = BIKE;
  await c.go(doors[0].x, doors[0].z - 1);
  await c.job({ a: 'do', i: 0 });
  assert.equal(c.money(), 0, 'leaflets from a bike');
});

test('cheat: no start, no pay: a delivery or a finished round out of nowhere', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  const stops = route('paper');
  a.v = BIKE;
  await a.st();
  await a.go(stops[0].x, stops[0].z - 1);
  await a.job({ a: 'do', i: 0 });
  await a.job({ a: 'done', q: 1 });
  assert.equal(a.money(), 0);
});

test('cheat: a job taken anywhere but the counter, or a route that breaks the rules, isn\'t watched', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  const stops = route('paper'), at = stops.map((s) => [s.x, s.z]);
  const tryStart = async (msg, space) => {
    if (space) await a.into(space);
    w.clock.advance(2500);
    await a.job({ a: 'start', ...msg });
    const ok = !!a.me().job;
    if (space) await a.out();
    await a.job({ a: 'end' });
    return ok;
  };
  assert.equal(await tryStart({ k: 'paper', from: [0, 0], at }, null), false, 'out in the street');
  assert.equal(await tryStart({ k: 'paper', from: [0, 0], at }, 'pub:w3'), false, 'in the pub');
  assert.equal(await tryStart({ k: 'leaflets', from: [0, 0], at: route('leaflets').map((s) => [s.x, s.z]) }, 'shop:w1'), false, 'leaflets from the corner shop');
  assert.equal(await tryStart({ k: 'paper', from: [200, 0], at }, 'shop:w1'), false, 'a shop door miles from the one they went in');
  assert.equal(await tryStart({ k: 'paper', from: [0, 0], at: at.slice(0, 4) }, 'shop:w1'), false, 'half a round');
  assert.equal(await tryStart({ k: 'paper', from: [0, 0], at: [at[0], ...at.slice(1).reverse()] }, 'shop:w1'), false, 'out of order: stops not next to each other');
  assert.equal(await tryStart({ k: 'paper', from: [0, 0], at: at.map(() => at[0]) }, 'shop:w1'), false, 'one door eight times');
  const close = Array.from({ length: 8 }, (_, i) => [PAPER.first[0] + i * 3, 0]);
  assert.equal(await tryStart({ k: 'paper', from: [0, 0], at: close }, 'shop:w1'), false, 'doors closer together than any round');
  assert.equal(await tryStart({ k: 'lottery', from: [0, 0], at }, 'shop:w1'), false, 'no such job');
  assert.equal(await tryStart({ k: 'paper', from: [0, 0], at }, 'shop:w1'), true, '(and the real one is)');
});

test('cheat: the bonus needs the server\'s clock to agree, and no map travel', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  await w.work(a, 'leaflets', { speed: 0.6 }); // a dawdle: their game says quick, the server's clock doesn't
  assert.equal(a.money(), leafletPay() - LEAFLETS.bonus);
  const b = w.browser();
  await b.join();
  const stops = route('paper');
  await b.into('shop:w1');
  await b.job({ a: 'start', k: 'paper', from: [0, 0], at: stops.map((s) => [s.x, s.z]) });
  await b.out();
  b.v = BIKE;
  await b.st();
  for (const [i, s] of stops.entries()) {
    if (i === 4) { w.clock.advance(3500); await w.room.message(b.conn, JSON.stringify({ t: 'tp', p: [b.x, 0, b.z] })); }
    await b.go(s.x, s.z - 1, 10);
    await b.job({ a: 'do', i });
  }
  await b.job({ a: 'done', q: 1 });
  assert.equal(b.money(), PAPER.houses * PAPER.perPaper, 'travelled: no bonus');
});

test('cheat: money in a save is ignored, online the server keeps the count', async () => {
  const w = world();
  const a = w.browser();
  await a.join();
  w.clock.advance(3600000); // (an hour in the lobby: no wages for that)
  await w.room.message(a.conn, JSON.stringify({ t: 'save', progress: { moneyEarned: 1e8, moneySpent: 0 }, equipped: [] }));
  assert.equal(a.money(), 0);
  await w.work(a, 'paper');
  await w.room.message(a.conn, JSON.stringify({ t: 'save', progress: { moneyEarned: 1e8 }, equipped: [] }));
  assert.equal(a.money(), roundPay());
  a.leave();
  assert.equal(w.profiles.get(a.token).progress.moneyEarned, roundPay());
});

test('solo money stays in their own game; online only the lobby\'s wages count, and they\'re not lost', async () => {
  const w = world();
  const a = w.browser();
  a.progress = { moneyEarned: 1500, moneySpent: 300 }; // a fortnight's rounds on their own, and some sweets
  const welcome = await a.join();
  assert.equal(welcome.profile.progress.moneyEarned ?? 0, 0);
  assert.equal(a.progress.moneyEarned, 1500, 'their game keeps it');
  await w.work(a, 'paper');
  assert.equal(a.money(), roundPay(), 'the server: just the round it saw');
  assert.equal(a.progress.moneyEarned, 1500 + roundPay(), 'their game: both');
});

test('spending: what they spend in a lobby comes off; spent on their own before, or more than it saw them have, doesn\'t', async () => {
  const w = world();
  const a = w.browser();
  a.progress = { moneyEarned: 5000, moneySpent: 6000 }; // (on their own: £20 + £50, £60 of it spent)
  await a.join();
  const spent = () => a.me().profile.progress.moneySpent ?? 0;
  assert.equal(spent(), 0, 'spending before they joined is from money the server never saw');
  await w.work(a, 'paper');
  await a.spend(120); // a pasty
  assert.equal(spent(), 120);
  assert.equal(START_POUNDS * 100 + a.money() - spent(), START_POUNDS * 100 + roundPay() - 120);
  await a.spend(1e6); // (their game had money the server didn't see)
  assert.equal(START_POUNDS * 100 + a.money() - spent(), 0, 'never below nothing');
  await a.save();
  await a.spend(0);
  assert.equal(START_POUNDS * 100 + a.money() - spent(), 0);
  // and it's never wound back
  a.progress.moneySpent = 0;
  await a.save();
  assert.equal(START_POUNDS * 100 + a.money() - spent(), 0);
  await w.work(a, 'paper');
  assert.equal(START_POUNDS * 100 + a.money() - spent(), roundPay(), 'the next round\'s theirs to spend');
  a.leave();
  const back = await a.join();
  assert.equal(back.profile.progress.moneySpent, spent());
});

test('cheat: a round of made-up doors (bunched up, all in reach of one spot) earns nothing', async () => {
  // a ring of five "doors" 14 m apart round a spot, and three more: it keeps to the rules, but they aren't doors
  const ring = Array.from({ length: 5 }, (_, i) => ({ x: 60 + 11.9 * Math.cos((i * 2 * Math.PI) / 5), z: 40 + 11.9 * Math.sin((i * 2 * Math.PI) / 5) }));
  const stops = [...ring, ...Array.from({ length: 3 }, (_, i) => ({ x: ring[4].x, z: ring[4].z - 14 * (i + 1) }))];
  assert.ok(fairRoute(stops, SHOP, JOBS.paper));
  const w = world();
  const a = w.browser();
  await a.join();
  await w.work(a, 'paper', { stops });
  assert.equal(a.money(), 0);
  // one made-up door in a real round: that one, and the bonus, aren't paid
  const real = route('paper', 11), fake = real.map((q, i) => (i === 7 ? { x: q.x, z: q.z + Math.sign(q.z) * 2 } : q)); // (2 m into the house)
  assert.ok(fairRoute(fake, SHOP, JOBS.paper));
  const b = w.browser();
  await b.join();
  await w.work(b, 'paper', { stops: fake });
  assert.equal(b.money(), (PAPER.houses - 1) * PAPER.perPaper);
});

test('the server\'s list of doors and cars (shared/jobSpots.json) is the real map\'s, and its rounds are all on it', () => {
  try {
    useSpots(jobSpots);
    assert.ok(jobSpots.doors.length / 2 > 500 && jobSpots.cars.length / 2 > 100, `${jobSpots.doors.length / 2} doors, ${jobSpots.cars.length / 2} cars`);
    const doors = [], cars = [];
    for (let i = 0; i < jobSpots.doors.length; i += 2) doors.push({ x: jobSpots.doors[i], z: jobSpots.doors[i + 1] });
    for (let i = 0; i < jobSpots.cars.length; i += 2) cars.push({ x: jobSpots.cars[i], z: jobSpots.cars[i + 1], rot: 0 });
    let rounds = 0;
    for (let s = 1; s < 30; s++) {
      const from = doors[(s * 7919) % doors.length];
      const shop = { x: from.x + 20, z: from.z + 20 };
      for (const r of [pickRound(doors, shop, PAPER, rng(s)), pickRound(doors, shop, LEAFLETS, rng(s)), pickCars(cars, shop, () => true, rng(s))]) {
        if (!r) continue;
        rounds++;
        assert.ok(r.every((q) => realSpot(cars.includes(q) ? 'cars' : 'doors', q)));
      }
    }
    assert.ok(rounds > 20, `${rounds} rounds`);
    assert.equal(realSpot('doors', { x: doors[0].x + 0.7, z: doors[0].z }), true, '(to within a metre)');
    assert.equal(realSpot('doors', { x: 9999, z: 9999 }), false);
    assert.ok(spotIndex({}).doors instanceof Map);
  } finally {
    useSpots({ doors: DOORS.flatMap((d) => [d.x, d.z]), cars: CARS.flatMap((c) => [c.x, c.z]) });
  }
});
