// Lobby rules: node --test server/   (or npm test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from './room.js';
import { GRACE_MS, MAX_PLAYERS, makeRoomCode, normaliseCode, parkClock, ROOM_CODE, WEEK, CAR_RESET } from '../shared/protocol.js';

/** Fake clock + timers so the 30 s grace period runs instantly. */
function harness() {
  let t = 1000;
  const timers = new Map();
  let nextT = 1;
  const clock = {
    now: () => t,
    setTimeout: (fn, ms) => { const id = nextT++; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimeout: (id) => timers.delete(id),
    advance(ms) {
      t += ms;
      for (const [id, tm] of [...timers]) if (tm.at <= t) { timers.delete(id); tm.fn(); }
    },
  };
  const store = new Map();
  const profiles = { load: async (k) => store.get(k) ?? null, save: async (k, d) => { store.set(k, structuredClone(d)); } };
  // signed-in players (the Worker resolves the cookie to an accountId: server/accounts.js): id → { username, profile }
  const accounts = new Map();
  const room = new Room('CROW-TEST2', {
    profiles, now: clock.now, timers: clock,
    accounts: { load: async (id) => accounts.get(id) ?? null, save: async () => {} },
  });
  const conn = (accountId = null) => {
    const c = { inbox: [], closed: null, send: (s) => c.inbox.push(JSON.parse(s)), close: (code) => { c.closed = code; } };
    c.last = (type) => [...c.inbox].reverse().find((m) => m.t === type);
    room.connect(c, { accountId });
    return c;
  };
  /** extra.accountId: join signed in as that account (put it in `accounts` first). */
  const join = async (name, { accountId = null, ...extra } = {}) => {
    const c = conn(accountId);
    await room.message(c, JSON.stringify({ t: 'hello', name, character: 'paddy', create: true, ...extra }));
    return c;
  };
  return { room, clock, store, accounts, conn, join };
}

test('room codes', () => {
  const code = makeRoomCode();
  assert.match(code, ROOM_CODE);
  assert.equal(normaliseCode('crow-ab2cd'), 'CROW-AB2CD');
  assert.equal(normaliseCode('ab2cd'), 'CROW-AB2CD');
  assert.equal(normaliseCode('nope'), null);
});

test('players see each other join and move', async () => {
  const { join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const wa = a.last('welcome'), wb = b.last('welcome');
  assert.equal(wa.host, wa.id);
  // (no accounts here: the server calls them Guest 1 and Guest 2, whatever names they sent)
  assert.equal(wa.name, 'Guest 1');
  assert.equal(wb.name, 'Guest 2');
  assert.deepEqual(wb.players.map((p) => p.name), ['Guest 1']);
  assert.equal(a.last('join').player.name, 'Guest 2');
});

test('movement is relayed, impossible moves are corrected', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(a, JSON.stringify({ t: 'st', p: [0, 0, 0], f: 1, s: 4 }));
  assert.deepEqual(b.last('pl').p, [0, 0, 0]);
  clock.advance(100);
  await room.message(a, JSON.stringify({ t: 'st', p: [1, 0, 0], f: 1, s: 4 }));
  assert.deepEqual(b.last('pl').p, [1, 0, 0]);
  clock.advance(100);
  await room.message(a, JSON.stringify({ t: 'st', p: [200, 0, 0], f: 1, s: 4 })); // 2 km/s
  assert.deepEqual(a.last('fix').p, [1, 0, 0]);
  assert.deepEqual(b.last('pl').p, [1, 0, 0]);
  await room.message(a, JSON.stringify({ t: 'st', p: [1e9, 0, 0] })); // outside the map: ignored
  assert.deepEqual(b.last('pl').p, [1, 0, 0]);
  // map travel is allowed, but not more often than every 3 s
  await room.message(a, JSON.stringify({ t: 'tp', p: [300, 0, 50] }));
  assert.equal(b.last('pl').tp, 1);
  await room.message(a, JSON.stringify({ t: 'tp', p: [-300, 0, 50] }));
  assert.deepEqual(a.last('fix').p, [300, 0, 50]);
});

test(`lobby is full at ${MAX_PLAYERS}`, async () => {
  const { join } = harness();
  for (let i = 0; i < MAX_PLAYERS; i++) await join(`P${i}`);
  const extra = await join('Late');
  assert.equal(extra.last('full').max, MAX_PLAYERS);
  assert.equal(extra.closed, 4003);
});

test('joining a code nobody is using says so', async () => {
  const { join } = harness();
  const c = await join('Ann', { create: false });
  assert.ok(c.last('nolobby'));
  assert.equal(c.closed, 4004);
});

test('dropped players keep their slot for the grace period, then leave', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const token = b.last('welcome').token, id = b.last('welcome').id;
  room.disconnect(b);
  assert.equal(a.last('away').id, id);
  clock.advance(GRACE_MS - 1000);
  const b2 = await join('Ben', { token });
  assert.equal(b2.last('welcome').id, id, 'same player id after reconnecting');
  assert.equal(a.last('back').id, id);
  room.disconnect(b2);
  clock.advance(GRACE_MS + 10);
  assert.equal(a.last('leave').id, id);
  assert.equal(room.size, 1);
});

test('leaving on purpose frees the slot at once', async () => {
  const { room, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  room.disconnect(b, true);
  assert.equal(a.last('leave').why, 'left');
  assert.equal(room.size, 1);
});

test('the ball host moves on when the host drops, and kicks go to the host', async () => {
  const { room, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(b, JSON.stringify({ t: 'st', p: [5, 0, 5] }));
  await room.message(b, JSON.stringify({ t: 'kick', v: [3, 2, 1], p: [5, 0, 5] }));
  assert.deepEqual(a.last('kick').v, [3, 2, 1]);
  await room.message(b, JSON.stringify({ t: 'ball', p: [0, 1, 0], v: [0, 0, 0] })); // not the host: ignored
  assert.equal(a.last('ball'), undefined);
  room.disconnect(a);
  assert.equal(b.last('host').id, b.last('welcome').id);
});

test('kicks and punches are passed on; a hit only names someone right next to you', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cat');
  const ida = a.last('welcome').id, idb = b.last('welcome').id, idc = c.last('welcome').id;
  await room.message(a, JSON.stringify({ t: 'st', p: [0, 0, 0] }));
  await room.message(b, JSON.stringify({ t: 'st', p: [1.2, 0, 0] }));
  await room.message(c, JSON.stringify({ t: 'st', p: [20, 0, 0] }));
  // a punch at Ben, who's next to Ann: everyone else sees it, and that it hit Ben
  await room.message(a, JSON.stringify({ t: 'act', a: 'p', to: idb }));
  assert.deepEqual(b.last('act'), { t: 'act', id: ida, a: 'p', to: idb });
  assert.deepEqual(c.last('act'), { t: 'act', id: ida, a: 'p', to: idb });
  assert.equal(a.last('act'), undefined); // (not sent back to Ann)
  // a kick "at" Cat, 20 m away: seen, but it hits nobody
  await room.message(a, JSON.stringify({ t: 'act', a: 'k', to: idc }));
  assert.deepEqual(c.last('act'), { t: 'act', id: ida, a: 'k' });
  // a swing at nobody; yourself; junk
  await room.message(a, JSON.stringify({ t: 'act', a: 'k' }));
  assert.equal(b.last('act').to, undefined);
  clock.advance(1100);
  await room.message(a, JSON.stringify({ t: 'act', a: 'p', to: ida }));
  assert.equal(b.last('act').to, undefined);
  const n = b.inbox.length;
  await room.message(a, JSON.stringify({ t: 'act', a: 'headbutt', to: idb }));
  assert.equal(b.inbox.length, n);
  // no more than 4 a second
  clock.advance(1100);
  for (let i = 0; i < 6; i++) await room.message(a, JSON.stringify({ t: 'act', a: 'p', to: idb }));
  assert.equal(b.inbox.length - n, 4);
});

test('progress and equipped items are saved and come back next time', async () => {
  const h = harness();
  const a = await h.join('Ann');
  const token = a.last('welcome').token;
  h.clock.advance(3 * 60000); // (three Once Bounce wins take a few minutes: fairplay.js RATE_PER_MIN)
  await h.room.message(a, JSON.stringify({ t: 'save', progress: { onceBounceWins: 3, 'bad key!': 1 }, equipped: ['medal', 'BAD ID'] }));
  h.room.disconnect(a, true);
  const saved = h.store.get(token);
  assert.equal(saved.progress.onceBounceWins, 3);
  assert.equal(saved.progress['bad key!'], undefined);
  assert.deepEqual(saved.equipped, ['medal']);
  const room2 = new Room('CROW-OTHER', { profiles: { load: async (k) => h.store.get(k) ?? null, save: async () => {} } });
  const c = { inbox: [], send: (s) => c.inbox.push(JSON.parse(s)), close() {} };
  room2.connect(c);
  await room2.message(c, JSON.stringify({ t: 'hello', name: 'Ann', token, create: true }));
  assert.equal(c.inbox.find((m) => m.t === 'welcome').profile.progress.onceBounceWins, 3);
});

test('floods are dropped and junk is ignored', async () => {
  const { room, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(a, '{not json');
  await room.message(a, JSON.stringify({ t: 'say', text: 'x'.repeat(5000) }));
  await room.message(a, JSON.stringify({ t: 'say', text: '<b>hi</b>\u0007' }));
  assert.equal(b.last('say').text, '<b>hi</b>'); // shown with textContent, never as HTML
  let relayed = 0;
  const before = b.inbox.length;
  for (let i = 0; i < 300; i++) await room.message(a, JSON.stringify({ t: 'st', p: [0, 0, i * 0.001] }));
  relayed = b.inbox.length - before;
  assert.ok(relayed <= 41, `relayed ${relayed} of 300 in one instant`);
});

test('cars: driving is relayed, one driver per car, and where a car was left is shared', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(a, JSON.stringify({ t: 'st', p: [0, 0, 0], f: 0, s: 0 }));
  await room.message(b, JSON.stringify({ t: 'st', p: [5, 0, 0], f: 0, s: 0 }));
  // Ann drives car 7 at 25 m/s: far too fast on foot, fine in a car
  clock.advance(1000);
  await room.message(a, JSON.stringify({ t: 'st', p: [25, 0, 0], f: 1, s: 25, m: 'car', v: 7 }));
  const pl = b.last('pl');
  assert.deepEqual([pl.m, pl.v, pl.p[0]], ['car', 7, 25]);
  assert.equal(a.last('fix'), undefined);
  // Ben tries to take the same car: refused
  clock.advance(100);
  await room.message(b, JSON.stringify({ t: 'st', p: [6, 0, 0], f: 0, s: 1, m: 'car', v: 7 }));
  assert.deepEqual(b.last('carx'), { t: 'carx', i: 7 });
  assert.equal(a.last('pl').v, null);
  // Ann gets out and leaves it; Ben hears where, and so does someone joining later
  clock.advance(100);
  await room.message(a, JSON.stringify({ t: 'st', p: [26, 0, 0], f: 1, s: 0 }));
  await room.message(a, JSON.stringify({ t: 'car', i: 7, p: [27, 0, 1], r: 1.5 }));
  assert.deepEqual(b.last('car'), { t: 'car', i: 7, p: [27, 0, 1], r: 1.5 });
  const c = await join('Cat');
  assert.deepEqual(c.last('welcome').cars, [{ i: 7, p: [27, 0, 1], r: 1.5 }]);
  // now it's free, Ben can drive it
  clock.advance(500);
  await room.message(b, JSON.stringify({ t: 'st', p: [8, 0, 0], f: 0, s: 2, m: 'car', v: 7 }));
  assert.equal(a.last('pl').v, 7);
  // junk and far-away parking reports are ignored
  const before = c.inbox.length;
  await room.message(a, JSON.stringify({ t: 'car', i: -1, p: [0, 0, 0], r: 0 }));
  clock.advance(300);
  await room.message(a, JSON.stringify({ t: 'car', i: 3, p: [400, 0, 0], r: 0 }));
  assert.equal(c.inbox.filter((m) => m.t === 'car').length, 0);
  assert.equal(c.inbox.length, before);
  // a parked car Ann shunted (k: still locked) stays locked for everyone, late joiners too
  clock.advance(300);
  await room.message(a, JSON.stringify({ t: 'car', i: 12, p: [20, 0, 3], r: 0.5, u: [3, 0], k: 1 }));
  assert.deepEqual(c.last('car'), { t: 'car', i: 12, p: [20, 0, 3], r: 0.5, k: 1, u: [3, 0] });
  const d = await join('Dee');
  assert.deepEqual(d.last('welcome').cars.find((x) => x.i === 12), { i: 12, p: [20, 0, 3], r: 0.5, k: 1 });
});

test('passengers: friends ride along in a seat, one per seat, and the driver keeps the wheel', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cat');
  for (const [k, x] of [[a, 0], [b, 2], [c, 3]]) await room.message(k, JSON.stringify({ t: 'st', p: [x, 0, 0], f: 0, s: 0 }));
  clock.advance(1000);
  await room.message(a, JSON.stringify({ t: 'st', p: [1, 0, 0], f: 0, s: 1, m: 'car', v: 7 }));
  // Ben gets in the passenger seat: allowed, and everyone hears which seat
  await room.message(b, JSON.stringify({ t: 'st', p: [1, 0, 0], f: 0, s: 1, m: 'car', v: 7, ps: 1 }));
  assert.equal(b.last('carx'), undefined);
  assert.deepEqual([c.last('pl').v, c.last('pl').ps], [7, 1]);
  // riding along at the car's speed isn't refused as running too fast
  clock.advance(1000);
  await room.message(a, JSON.stringify({ t: 'st', p: [26, 0, 0], f: 0, s: 25, m: 'car', v: 7 }));
  await room.message(b, JSON.stringify({ t: 'st', p: [26, 0, 0], f: 0, s: 25, m: 'car', v: 7, ps: 1 }));
  assert.equal(b.last('fix'), undefined);
  // Cat wants the same seat: refused; another seat is fine
  await room.message(c, JSON.stringify({ t: 'st', p: [4, 0, 0], f: 0, s: 1, m: 'car', v: 7, ps: 1 }));
  assert.deepEqual(c.last('carx'), { t: 'carx', i: 7, ps: 1 });
  clock.advance(100);
  await room.message(c, JSON.stringify({ t: 'st', p: [5, 0, 0], f: 0, s: 1, m: 'car', v: 7, ps: 2 }));
  assert.equal(a.last('pl').ps, 2);
  // a passenger can't take the wheel while Ann has it
  clock.advance(100);
  await room.message(b, JSON.stringify({ t: 'st', p: [26, 0, 0], f: 0, s: 0, m: 'car', v: 7 }));
  assert.deepEqual(b.last('carx'), { t: 'carx', i: 7 });
  // a late joiner sees who's sat where
  const d = await join('Dee');
  const seen = d.last('welcome').players;
  assert.equal(seen.find((p) => p.name === 'Guest 3').ps, 2); // (Cat)
  assert.equal(seen.find((p) => p.name === 'Guest 1').ps, undefined); // (Ann)
  // seats out of range are just riding nowhere: no passenger seat 4
  clock.advance(100);
  await room.message(d, JSON.stringify({ t: 'st', p: [6, 0, 0], f: 0, s: 1, m: 'car', v: 9, ps: 4 }));
  assert.equal(a.last('pl').ps, undefined);
});

test('a wheelie on a bike rides with the position; nothing else does in a car', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(a, JSON.stringify({ t: 'st', p: [0, 0, 0], f: 0, s: 0 }));
  clock.advance(1000);
  await room.message(a, JSON.stringify({ t: 'st', p: [12, 0, 0], f: 0, s: 12, m: 'car', v: 2905, r: 'bike', ra: [0.62, -0.21] }));
  let pl = b.last('pl');
  assert.deepEqual([pl.m, pl.v, pl.r, pl.ra], ['car', 2905, 'bike', [0.62, -0.21]]); // (how far up, and its lean)
  clock.advance(100);
  await room.message(a, JSON.stringify({ t: 'st', p: [13, 0, 0], f: 0, s: 12, m: 'car', v: 2905, r: 'swing:2/1', ra: [0.4] }));
  pl = b.last('pl');
  assert.equal(pl.r, undefined);
  assert.equal(pl.ra, undefined);
});

test('play equipment: what you are on rides with your position, shared state is relayed and checked', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(a, JSON.stringify({ t: 'st', p: [1, 0.5, 1], f: 0, s: 0, r: 'swing:2/1', ra: [0.42] }));
  let pl = b.last('pl');
  assert.equal(pl.r, 'swing:2/1');
  assert.deepEqual(pl.ra, [0.42]);
  clock.advance(100);
  await room.message(a, JSON.stringify({ t: 'st', p: [1, 0.5, 1], f: 0, s: 0, r: '<script>', ra: ['x'] }));
  pl = b.last('pl');
  assert.equal(pl.r, undefined);
  assert.equal(pl.ra, undefined);
  await room.message(a, JSON.stringify({ t: 'play', id: 'seesaw:0', s: [0.26, -1.3] }));
  assert.deepEqual(b.last('play'), { t: 'play', id: 'seesaw:0', s: [0.26, -1.3] });
  assert.equal(a.last('play'), undefined);
  b.inbox.length = 0;
  await room.message(a, JSON.stringify({ t: 'play', id: 'seesaw:0', s: [0.1, 0] })); // too soon after the last one
  await room.message(a, JSON.stringify({ t: 'play', id: 'Bad Id', s: [1] }));
  clock.advance(200);
  await room.message(a, JSON.stringify({ t: 'play', id: 'roundabout:1', s: ['spin', 1] }));
  await room.message(a, JSON.stringify({ t: 'play', id: 'roundabout:1', s: [1, 2, 3, 4, 5] }));
  assert.equal(b.last('play'), undefined);
});

test('records and cosmetics reach the others (friends leaderboard), only when they change', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  // (online, the server has to see records earned: on a swing just now, and time enough for 3 crows and 3 stars)
  clock.advance(2 * 60000);
  const onSwing = () => room.message(a, JSON.stringify({ t: 'st', p: [0, 0, 0], f: 0, s: 0, r: 'swing:0/0' }));
  await onSwing();
  await room.message(a, JSON.stringify({ t: 'save', progress: { swingJump: 4.2, crowBits: 0b111, stars: 3, day: '2026-12-14|1,0,0' }, equipped: ['cap'] }));
  clock.advance(100);
  const b = await join('Ben');
  const ann = b.last('welcome').players.find((p) => p.name === 'Guest 1');
  assert.deepEqual(ann.rec, { swingJump: 4.2, crows: 3, stars: 3 });
  assert.deepEqual(ann.eq, ['cap']);
  await onSwing();
  await room.message(a, JSON.stringify({ t: 'save', progress: { swingJump: 5, crowBits: 0b111, stars: 3 }, equipped: ['cap'] }));
  assert.deepEqual(b.last('rec'), { t: 'rec', id: ann.id, rec: { swingJump: 5, crows: 3, stars: 3 }, eq: ['cap'] });
  const n = b.inbox.length;
  clock.advance(100);
  await room.message(a, JSON.stringify({ t: 'save', progress: { swingJump: 5, crowBits: 0b111, stars: 3, day: 'x' }, equipped: ['cap'] }));
  assert.equal(b.inbox.length, n, 'nothing on the leaderboard changed: no message');
  assert.equal(a.inbox.filter((m) => m.t === 'rec').length, 0, 'not sent back to yourself');
});

test('going into a shop or pub and coming back out', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const say = (c, m) => room.message(c, JSON.stringify(m));
  await say(a, { t: 'st', p: [180, 0, -20], f: 0, s: 0 });
  clock.advance(300);
  // in: the jump to the room (past the map edge) is allowed and everyone hears which building
  await say(a, { t: 'in', s: 'shop:w1354519470-0', p: [598, 0, -36] });
  assert.equal(b.last('pl').in, 'shop:w1354519470-0');
  assert.equal(b.last('pl').tp, 1);
  assert.deepEqual(b.last('pl').p, [598, 0, -36]);
  // walking about inside is relayed with the building attached
  clock.advance(100);
  await say(a, { t: 'st', p: [598.5, 0, -36.5], f: 0, s: 2 });
  assert.equal(b.last('pl').in, 'shop:w1354519470-0');
  // an inside position that isn't in the rooms zone, a bad id: ignored
  clock.advance(300);
  const before = b.inbox.length;
  await say(a, { t: 'in', s: 'pub:w1', p: [100, 0, 0] });
  await say(a, { t: 'in', s: 'castle:w1', p: [600, 0, 40] });
  assert.equal(b.inbox.length, before);
  // a street position while still inside is corrected
  await say(a, { t: 'st', p: [180, 0, -20], f: 0, s: 0 });
  assert.deepEqual(a.last('fix').p, [598.5, 0, -36.5]);
  // out: back by the door, no building
  clock.advance(300);
  await say(a, { t: 'in', s: null, p: [181, 0, -19] });
  assert.equal(b.last('pl').in, undefined);
  assert.deepEqual(b.last('pl').p, [181, 0, -19]);
  // coming out somewhere else entirely puts you back at the door you went in by
  clock.advance(300);
  await say(a, { t: 'in', s: 'pub:w350342616', p: [600, 0, 44] });
  clock.advance(300);
  await say(a, { t: 'in', s: null, p: [-400, 0, 300] });
  assert.deepEqual(a.last('fix').p, [181, 0, -19]);
  assert.deepEqual(b.last('pl').p, [181, 0, -19]);
  // late joiners see who's inside where
  clock.advance(300);
  await say(a, { t: 'in', s: 'takeaway:w1354519470-1', p: [600, 0, 2] });
  const c = await join('Cat');
  assert.equal(c.last('welcome').players.find((p) => p.name === 'Guest 1').in, 'takeaway:w1354519470-1');
  // map travel takes you out
  clock.advance(3500);
  await say(a, { t: 'tp', p: [0, 0, 0] });
  assert.equal(b.last('pl').in, undefined);
  clock.advance(100);
  await say(a, { t: 'st', p: [0.5, 0, 0], f: 0, s: 3 });
  assert.equal(b.last('pl').in, undefined);
});

test('the park clock: one for every lobby, from real time, and nobody can move it', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann', { clk: 21 * 60 }); // (old clients sent their own time: it doesn't count)
  const at = (c) => room.welcome(room.players.get(c.last('welcome').id)).clock;
  assert.equal(a.last('welcome').clock, Math.round(parkClock(clock.now()) * 100) / 100);
  clock.advance(60000); // a real minute: six on the park clock
  const b = await join('Ben');
  assert.ok(Math.abs(b.last('welcome').clock - a.last('welcome').clock - 6) < 0.02);
  await room.message(a, JSON.stringify({ t: 'clk', m: 4 * 60 + 50 })); // not even the host can wait online
  assert.equal(b.last('clk'), undefined);
  assert.ok(Math.abs(at(b) - parkClock(clock.now())) < 0.01);
  // another lobby at the same moment has the same time
  const other = new Room('CROW-OTHR', { now: clock.now, timers: clock });
  assert.equal(other.parkClock(), room.parkClock());
  // a server started with PARK_CLOCK_AT (server/dev.mjs) is shifted, and still wraps round the week
  const shifted = new Room('CROW-SHFT', { now: clock.now, timers: clock, clockShift: WEEK - 1 });
  assert.ok(Math.abs(shifted.parkClock() - ((room.parkClock() - 1 + WEEK) % WEEK)) < 1e-9);
});

test('parkClock: an hour every 10 real minutes, in minutes since Monday 00:00', () => {
  assert.equal(parkClock(0), 3 * 1440, '1 Jan 1970 was a Thursday');
  assert.equal(parkClock(10 * 60000) - parkClock(0), 60);
  assert.equal(parkClock(Date.UTC(2026, 4, 22, 12)) % 1440 >= 0, true);
  const week = (7 * 1440 / 6) * 60000; // a park week is 28 real hours
  assert.ok(Math.abs(parkClock(12345 + week) - parkClock(12345)) < 1e-6);
  for (const ms of [0, 1, 1e12, 1.8e12, -5e9]) { const m = parkClock(ms); assert.ok(m >= 0 && m < WEEK, `${ms} -> ${m}`); }
});

test('the park keeper comes from the host, is passed on, and catches only someone next to him', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const bid = b.last('welcome').id;
  const kp = { t: 'kp', p: [10, 20], f: 1.2, h: 1.5, s: 7, g: 3, v: [40, 80, 0.5], c: bid, u: [[bid, 0.8], [999, 1]] };
  await room.message(b, JSON.stringify(kp)); // only the host runs him
  assert.equal(a.last('kp'), undefined);
  await room.message(a, JSON.stringify(kp));
  const got = b.last('kp');
  assert.deepEqual(got.p, [10, 20]);
  assert.equal(got.c, bid);
  assert.deepEqual(got.u, [[bid, 0.8]], 'unknown players dropped');
  await room.message(a, JSON.stringify({ ...kp, s: 99 })); // junk state: ignored
  // what he says (by number) and how far into his prayers he is are passed on; junk is dropped
  clock.advance(100);
  await room.message(a, JSON.stringify({ ...kp, s: 8, l: [3, 12], w: 41.25, y: 1.1 }));
  assert.deepEqual(b.last('kp').l, [3, 12]);
  assert.equal(b.last('kp').w, 41.25);
  assert.equal(b.last('kp').y, 1.1, 'how high he is, climbing a fence');
  clock.advance(100);
  await room.message(a, JSON.stringify({ ...kp, l: [4, 500], w: 'x', y: 40 }));
  assert.equal(b.last('kp').l, undefined);
  assert.equal(b.last('kp').w, undefined);
  assert.equal(b.last('kp').y, undefined);
  // late joiners see him straight away
  clock.advance(200);
  const c = await join('Cat');
  assert.deepEqual(c.last('welcome').keeper.p, [10, 20]);
  // a catch counts only near where he is
  await room.message(b, JSON.stringify({ t: 'st', p: [40, 0, 20] }));
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  assert.equal(b.last('kc'), undefined, 'too far away');
  clock.advance(5000);
  await room.message(b, JSON.stringify({ t: 'st', p: [12, 0, 21] }));
  await room.message(b, JSON.stringify({ t: 'kc', id: bid })); // not the host
  assert.equal(b.last('kc'), undefined);
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  assert.ok(b.last('kc'));
  // walked out of the park: that move is allowed even straight after a map travel (normally one per 3 s)
  clock.advance(5000);
  await room.message(b, JSON.stringify({ t: 'tp', p: [11, 0, 20] }));
  clock.advance(500);
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  clock.advance(100);
  await room.message(b, JSON.stringify({ t: 'tp', p: [60, 0, 90] }));
  assert.deepEqual(room.players.get(bid).p, [60, 0, 90]);
  // (an ordinary second map travel that soon is still refused)
  clock.advance(100);
  await room.message(b, JSON.stringify({ t: 'tp', p: [70, 0, 90] }));
  assert.deepEqual(room.players.get(bid).p, [60, 0, 90]);
});

test('a showdown with the keeper: only just after he caught you; won, he is out for the night', async () => {
  const { room, clock, join } = harness();
  room.clockShift = 20.5 * 60 - parkClock(clock.now()); // (8:30 pm)
  const a = await join('Ann');
  const b = await join('Ben');
  const bid = b.last('welcome').id;
  await room.message(a, JSON.stringify({ t: 'kp', p: [10, 20], f: 0, h: 0, s: 7, g: 63, c: bid }));
  // not caught: no showdown, and no ending one that never started
  await room.message(b, JSON.stringify({ t: 'sd', a: 'start' }));
  await room.message(b, JSON.stringify({ t: 'sd', a: 'end', won: true }));
  assert.equal(a.last('sd'), undefined);
  // caught: it starts, everyone hears
  clock.advance(5000);
  await room.message(b, JSON.stringify({ t: 'st', p: [11, 0, 20] }));
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  await room.message(b, JSON.stringify({ t: 'sd', a: 'start' }));
  assert.deepEqual(a.last('sd'), { t: 'sd', a: 'start', id: bid });
  // a win quicker than he could be beaten doesn't count (lost, so put outside the park)
  clock.advance(1000);
  await room.message(b, JSON.stringify({ t: 'sd', a: 'end', won: true }));
  assert.deepEqual(a.last('sd'), { t: 'sd', a: 'end', id: bid, won: false });
  assert.equal(room.keeperDownTonight(), false);
  // caught again, and beat him properly
  clock.advance(5000);
  await room.message(b, JSON.stringify({ t: 'st', p: [11, 0, 20] }));
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  await room.message(b, JSON.stringify({ t: 'sd', a: 'start' }));
  clock.advance(3000);
  for (let i = 0; i < 15; i++) { clock.advance(600); await room.message(b, JSON.stringify({ t: 'sd', a: 'hit', k: 'kick' })); }
  await room.message(b, JSON.stringify({ t: 'sd', a: 'end', won: true }));
  assert.deepEqual(a.last('sd'), { t: 'sd', a: 'end', id: bid, won: true });
  // late joiners hear the park's open, till 8 in the morning
  const c = await join('Cat');
  assert.equal(c.last('welcome').down, true);
  clock.advance((12 * 60 / 6) * 60000); // (12 park hours: 8:30 am)
  const d = await join('Dan');
  assert.equal(d.last('welcome').down, undefined);
  // the host's own game can be caught by him (no kc): its showdown still counts
  room.clockShift += 12 * 60; // (8:30 pm again, the next night)
  await room.message(a, JSON.stringify({ t: 'sd', a: 'start' }));
  assert.equal(b.last('sd').a, 'start');
});

test('skipping time online: anyone can skip the night or the day, the whole lobby jumps, once every 3 s', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const day = () => room.parkClock() % 1440;
  // wind the real clock on till it's 23:00 on the park clock
  clock.advance((((23 * 60 - day()) + 1440) % 1440) * 10000);
  assert.ok(Math.abs(day() - 23 * 60) < 0.05, `at ${day()}`);
  await room.message(b, JSON.stringify({ t: 'wait', m: 7 * 60 })); // 6 am is still dark: refused
  assert.equal(a.last('clock'), undefined);
  await room.message(b, JSON.stringify({ t: 'wait', m: 9 * 60 })); // Ben (not the host) waits till 8 am
  const got = a.last('clock');
  assert.ok(got, 'everyone is told');
  assert.equal(got.id, b.last('welcome').id);
  assert.ok(Math.abs(got.clock % 1440 - 8 * 60) < 0.05, `now ${got.clock % 1440}`);
  assert.ok(b.last('clock'), 'the one who waited too');
  // a second press straight after doesn't skip again (nor one 2.5 s later)
  await room.message(a, JSON.stringify({ t: 'wait', m: 60 }));
  clock.advance(2500);
  await room.message(a, JSON.stringify({ t: 'wait', m: 60 }));
  assert.ok(Math.abs(day() - 8 * 60) < 0.3, `at ${day()}`); // (2.5 real s: a quarter of a park minute)
  // 3 s on: the day can be skipped too, to just before 8 pm (by the host this time)
  clock.advance(500);
  const toDusk = 19 * 60 + 55 - day();
  await room.message(a, JSON.stringify({ t: 'wait', m: toDusk }));
  assert.ok(Math.abs(day() - (19 * 60 + 55)) < 0.05, `at ${day()}`);
  assert.equal(b.last('clock').id, a.last('welcome').id);
  // a wait that lands in neither the morning nor the early evening, backwards, or too long is ignored
  clock.advance(3000);
  const before = room.parkClock();
  for (const m of [6 * 60, -60, 20 * 60, 'x', 8 * 60 + 5, 1]) await room.message(a, JSON.stringify({ t: 'wait', m })); // (1: 19:56 → 19:57 is fine...; 8 h 5: 4 am, dark)
  assert.ok(Math.abs(room.parkClock() - before - 1) < 0.02, 'only the one-minute wait, which still lands before 8 pm');
  clock.advance(3000);
  const later = room.parkClock();
  await room.message(a, JSON.stringify({ t: 'wait', m: 10 })); // (…but not past 8 pm into the night)
  assert.ok(Math.abs(room.parkClock() - later) < 0.01);
  // someone joining afterwards gets the lobby's clock, skips included
  const c = await join('Cat');
  assert.ok(Math.abs(c.last('welcome').clock - room.parkClock()) < 0.02);
});

/* --------------------------------------------------- abuse: a cheater's toolkit, each one refused */

test('abuse: a lobby turns away a flood of sockets that never say hello', () => {
  const { room, conn } = harness();
  const socks = Array.from({ length: 20 }, () => conn());
  assert.equal(room.conns.size, 12);
  assert.equal(socks.filter((c) => c.closed === 4009).length, 8);
});

test('abuse: going quiet then "walking" across the map in one message is still a teleport', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const say = (m) => room.message(a, JSON.stringify(m));
  await say({ t: 'st', p: [0, 0, 0] });
  clock.advance(60000); // a minute of silence
  await say({ t: 'st', p: [500, 0, 0], m: 'car', v: 1 });
  assert.deepEqual(a.last('fix').p, [0, 0, 0]);
  // a car really can cover a few seconds' worth after a hiccup
  await say({ t: 'st', p: [100, 0, 0], m: 'car', v: 1 });
  assert.deepEqual(room.players.get(a.last('welcome').id).p, [100, 0, 0]);
});

test('abuse: the host can\'t drop the keeper on someone and catch them, or do it in the day', async () => {
  const { room, clock, join } = harness();
  room.clockShift = 21 * 60 - parkClock(clock.now()); // (9 pm)
  const a = await join('Ann'); // host
  const b = await join('Ben');
  const bid = b.last('welcome').id;
  const kp = (p, extra = {}) => room.message(a, JSON.stringify({ t: 'kp', p, f: 0, h: 0, s: 7, g: 0, c: bid, ...extra }));
  await room.message(b, JSON.stringify({ t: 'st', p: [200, 0, 200] }));
  await kp([0, 0]);
  clock.advance(3000);
  await kp([0, 0]); // (he's been about a while)
  clock.advance(100);
  await kp([200, 200]); // 280 m in a tenth of a second
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  assert.equal(b.last('kc'), undefined, 'jumped onto them');
  // patrolling, not chasing them: no catch either
  clock.advance(3000);
  await kp([200, 200], { s: 5, c: undefined });
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  assert.equal(b.last('kc'), undefined, 'not chasing them');
  // a real chase (he ran there) counts
  clock.advance(100);
  await kp([200.5, 200]);
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  assert.ok(b.last('kc'));
  // in the daytime he isn't there at all
  b.inbox.length = 0;
  room.clockShift += 13 * 60; // (10 am)
  clock.advance(5000);
  await kp([200.5, 200]);
  clock.advance(100);
  await kp([200.5, 200]);
  await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
  assert.equal(b.last('kc'), undefined, 'daytime');
  // nor can a showdown be started (or won) in the day, host or not
  await room.message(a, JSON.stringify({ t: 'sd', a: 'start' }));
  assert.equal(b.last('sd'), undefined);
});

test('abuse: the host can\'t start a showdown with a keeper who isn\'t after them', async () => {
  const { room, clock, join } = harness();
  room.clockShift = 21 * 60 - parkClock(clock.now());
  const a = await join('Ann');
  const b = await join('Ben');
  await room.message(a, JSON.stringify({ t: 'kp', p: [0, 0], f: 0, h: 0, s: 5, g: 0 })); // patrolling
  await room.message(a, JSON.stringify({ t: 'sd', a: 'start' }));
  assert.equal(b.last('sd'), undefined);
  clock.advance(100);
  await room.message(a, JSON.stringify({ t: 'kp', p: [0, 0], f: 0, h: 0, s: 11, g: 0 })); // fighting
  await room.message(a, JSON.stringify({ t: 'sd', a: 'start' }));
  assert.equal(b.last('sd').a, 'start');
});

test('abuse: asking for the ball back over and over only reaches the host once every few seconds', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  for (let i = 0; i < 4; i++) await room.message(b, JSON.stringify({ t: 'kick', reset: 1 }));
  assert.equal(a.inbox.filter((m) => m.t === 'kick').length, 1);
  clock.advance(3000);
  await room.message(b, JSON.stringify({ t: 'kick', reset: 1 }));
  assert.equal(a.inbox.filter((m) => m.t === 'kick').length, 2);
});

test('abuse: the name a client sends is ignored; invisible, backwards and zalgo text is cleaned out of chat', async () => {
  const { room, join } = harness();
  const a = await join('Pa\u200bdd\u202ey\u0301\u0301\u0301\u0301\u0301\u0301');
  const b = await join('Admin');
  assert.equal(a.last('welcome').name, 'Guest 1');
  assert.equal(b.last('welcome').players[0].name, 'Guest 1', 'nobody can call themselves anything: the server names guests');
  assert.equal(a.last('join').player.name, 'Guest 2');
  await room.message(a, JSON.stringify({ t: 'say', text: '\u202egg ez\u2066  hi\ufeff \u{1f468}\u200d\u{1f469}\u200d\u{1f467}' }));
  assert.equal(b.last('say').text, 'gg ez hi \u{1f468}\u200d\u{1f469}\u200d\u{1f467}');
  await room.message(a, JSON.stringify({ t: 'say', text: '\u200b\u200b\u200b' })); // nothing left: not sent
  assert.equal(b.inbox.filter((m) => m.t === 'say').length, 1);
});

test('abuse: a save can\'t sneak in prototype keys', async () => {
  const h = harness();
  const a = await h.join('Ann');
  await h.room.message(a, '{"t":"save","progress":{"__proto__":5,"constructor":1,"stars":2},"equipped":[]}');
  const prog = h.room.players.get(a.last('welcome').id).profile.progress;
  assert.deepEqual(Object.keys(prog), ['stars']);
});

test('abuse: nobody can drag cars about on foot, only ones they drove or just shunted', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const say = (m) => room.message(a, JSON.stringify(m));
  await say({ t: 'st', p: [0, 0, 0] });
  clock.advance(300);
  await say({ t: 'car', i: 40, p: [10, 0, 0], r: 0 }); // on foot, never drove it
  assert.equal(b.last('car'), undefined);
  await say({ t: 'st', p: [1, 0, 0], m: 'car', v: 40 }); // drives it…
  clock.advance(300);
  await say({ t: 'st', p: [2, 0, 0] }); // …gets out
  await say({ t: 'car', i: 40, p: [5, 0, 0], r: 0 });
  assert.equal(b.last('car').i, 40);
  clock.advance(300);
  await say({ t: 'car', i: 41, p: [8, 0, 0], r: 0, k: 1 }); // shunted a parked one on the way: close by, still locked
  assert.equal(b.last('car').i, 41);
  clock.advance(300);
  await say({ t: 'car', i: 42, p: [8, 0, 0], r: 0 }); // a car they never touched
  assert.equal(b.last('car').i, 41);
});

test('names: your username when signed in, otherwise the lowest free "Guest N", kept across a reconnect', async () => {
  const { room, clock, accounts, join } = harness();
  accounts.set('u1', { username: 'Bobby', profile: null });
  const g1 = await join('whatever');
  const bob = await join('Not Bobby', { accountId: 'u1' });
  const g2 = await join('Paddy');
  assert.deepEqual([g1, bob, g2].map((c) => c.last('welcome').name), ['Guest 1', 'Bobby', 'Guest 2']);
  // Guest 1 drops out and comes back into the same slot (same token): still Guest 1, even with another name sent
  const token = g1.last('welcome').token;
  room.disconnect(g1);
  const back = await join('Someone Else', { token });
  assert.equal(back.last('welcome').name, 'Guest 1');
  assert.equal(g2.last('back').name, 'Guest 1');
  // Guest 1 leaves for good: the next guest takes the lowest free number
  room.remove(room.players.get(back.last('welcome').id), 'left');
  clock.advance(100);
  assert.equal((await join('Newbie')).last('welcome').name, 'Guest 1');
  assert.equal((await join('Another')).last('welcome').name, 'Guest 3');
});

test('names: one account in two browsers at once can\'t share a name (uniqueName)', async () => {
  const { accounts, join } = harness();
  accounts.set('u1', { username: 'Paddy', profile: null });
  const a = await join('x', { accountId: 'u1' });
  const b = await join('y', { accountId: 'u1' });
  assert.deepEqual([a.last('welcome').name, b.last('welcome').name], ['Paddy', 'Paddy (2)']);
});

test('the gold admin name goes with the admin account, never with picking Patrick', async () => {
  const { accounts, join } = harness();
  accounts.set('u1', { username: 'Patrick', profile: null });
  accounts.set('u2', { username: 'Bobby', profile: null });
  const guest = await join('Patrick', { character: 'patrick', admin: 1 }); // (a guest playing Patrick, asking for it)
  const bob = await join('x', { accountId: 'u2', character: 'patrick' });
  const pat = await join('y', { accountId: 'u1', character: 'friend' });
  assert.deepEqual([guest, bob, pat].map((c) => c.last('welcome').admin), [undefined, undefined, 1]);
  const others = pat.last('welcome').players;
  assert.ok(others.every((o) => !o.admin), 'nobody else is gold');
  assert.equal(guest.last('join').player.admin, 1, 'the others see the admin account gold');
  assert.equal(bob.last('join').player.admin, 1);
});

test('a guest token claimed into an account is spent: the browser gets a new token, and nothing is saved to the old one', async () => {
  const { store, join } = harness();
  const old = 'a'.repeat(32);
  store.set(old, { claimed: true }); // (what the Profiles DO loads for a claimed token)
  const g = await join('x', { token: old });
  const w = g.last('welcome');
  assert.notEqual(w.token, old);
  assert.match(w.token, /^[a-f0-9]{32}$/);
  assert.deepEqual(w.profile.progress, {});
});

test('car reset (R): a short announced jump onto the road is taken, and the others see it once', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const send = (c, m) => room.message(c, JSON.stringify(m));
  const aid = a.last('welcome').id;
  // Ann's car is stuck against the kerb, her game sending 15 times a second
  await send(a, { t: 'st', p: [10, 0, 10], f: 0, s: 1, m: 'car', v: 7 });
  clock.advance(66);
  await send(a, { t: 'st', p: [10.05, 0, 10], f: 0, s: 1, m: 'car', v: 7 });
  clock.advance(66);
  // without saying so, R's 8 m onto the road is more than the speed check believes: corrected, back to the kerb
  a.inbox.length = 0;
  await send(a, { t: 'st', p: [18, 0, 10], f: 1.5, s: 0, m: 'car', v: 7 });
  assert.deepEqual(a.last('fix').p, [10.05, 0, 10]);
  // said (rs): taken, and Ben sees her car jump there (tp: not sliding over)
  a.inbox.length = 0;
  await send(a, { t: 'rs', v: 7, p: [18, 0, 10], f: 1.5 });
  assert.equal(a.last('fix'), undefined);
  assert.deepEqual(room.players.get(aid).p, [18, 0, 10]);
  assert.deepEqual(b.last('pl'), { t: 'pl', id: aid, p: [18, 0, 10], f: 1.5, s: 0, m: 'car', v: 7, tp: 1 });
  // and she drives on from there without a correction
  clock.advance(66);
  await send(a, { t: 'st', p: [18.2, 0, 10], f: 1.5, s: 3, m: 'car', v: 7 });
  assert.equal(a.last('fix'), undefined);
  assert.deepEqual(b.last('pl').p, [18.2, 0, 10]);
});

test('abuse: a car reset can\'t go far, can\'t be done moving or over and over, and only by the driver', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const send = (c, m) => room.message(c, JSON.stringify(m));
  const aid = a.last('welcome').id;
  const at = () => room.players.get(aid).p;
  const refused = async (msg, why) => {
    a.inbox.length = 0;
    const before = at();
    await send(a, msg);
    assert.deepEqual(a.last('fix')?.p, before, why);
    assert.deepEqual(at(), before, why);
  };
  await send(a, { t: 'st', p: [0, 0, 0], f: 0, s: 0, m: 'car', v: 7 });
  clock.advance(100);
  // too far: a teleport, not a reset
  await refused({ t: 'rs', v: 7, p: [CAR_RESET.reach + 5, 0, 0], f: 0 }, 'too far');
  await refused({ t: 'rs', v: 7, p: [300, 0, 300], f: 0 }, 'across the map');
  // moving: not while it's going (her last update said 15 m/s)
  await send(a, { t: 'st', p: [1, 0, 0], f: 0, s: 15, m: 'car', v: 7 });
  clock.advance(66);
  await refused({ t: 'rs', v: 7, p: [9, 0, 0], f: 0 }, 'moving');
  await send(a, { t: 'st', p: [1.1, 0, 0], f: 0, s: 0.5, m: 'car', v: 7 });
  clock.advance(66);
  // not a car she's driving (or not in a car at all)
  await refused({ t: 'rs', v: 8, p: [9, 0, 0], f: 0 }, 'another car');
  // stopped, close by: taken
  await send(a, { t: 'rs', v: 7, p: [9, 0, 0], f: 0 });
  assert.deepEqual(at(), [9, 0, 0]);
  // again too soon: refused, again after the wait: taken
  clock.advance(CAR_RESET.every - 500);
  await refused({ t: 'rs', v: 7, p: [15, 0, 0], f: 0 }, 'too often');
  clock.advance(500);
  await send(a, { t: 'rs', v: 7, p: [15, 0, 0], f: 0 });
  assert.deepEqual(at(), [15, 0, 0]);
  // on foot: no reset
  clock.advance(CAR_RESET.every);
  await send(a, { t: 'st', p: [15, 0, 1], f: 0, s: 0 });
  clock.advance(66);
  await refused({ t: 'rs', v: 7, p: [20, 0, 1], f: 0 }, 'on foot');
  // a passenger can't reset the car they're riding in
  await send(a, { t: 'st', p: [15, 0, 1], f: 0, s: 0, m: 'car', v: 7 });
  await send(b, { t: 'st', p: [15, 0, 1], f: 0, s: 0, m: 'car', v: 7, ps: 1 });
  clock.advance(CAR_RESET.every);
  b.inbox.length = 0;
  await send(b, { t: 'rs', v: 7, p: [20, 0, 1], f: 0 });
  const bid = [...room.players.values()].find((p) => p.conn === b).id;
  assert.deepEqual(b.last('fix')?.p, [15, 0, 1], 'passenger');
  assert.deepEqual(room.players.get(bid).p, [15, 0, 1]);
  assert.deepEqual(at(), [15, 0, 1]);
});

test('car reset: passengers go with the car, and what they sent from the kerb isn\'t corrected', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cal');
  const send = (x, m) => room.message(x, JSON.stringify(m));
  const bid = [...room.players.values()].find((p) => p.conn === b).id;
  await send(a, { t: 'st', p: [0, 0, 0], f: 0, s: 0, m: 'car', v: 7 });
  await send(b, { t: 'st', p: [0, 0, 0], f: 0, s: 0, m: 'car', v: 7, ps: 1 });
  clock.advance(66);
  await send(a, { t: 'rs', v: 7, p: [10, 0, 0], f: 0 });
  // Ben's moved with it on the server, and Cal sees him there at once
  assert.deepEqual(room.players.get(bid).p, [10, 0, 0]);
  assert.deepEqual(c.inbox.filter((m) => m.t === 'pl' && m.id === bid).at(-1), { t: 'pl', id: bid, p: [10, 0, 0], f: 0, s: 0, m: 'car', v: 7, ps: 1, tp: 1 });
  // Ben's game sent one more from the kerb before it heard: dropped, not corrected
  b.inbox.length = 0;
  clock.advance(30);
  await send(b, { t: 'st', p: [0.05, 0, 0], f: 0, s: 0, m: 'car', v: 7, ps: 1 });
  assert.equal(b.last('fix'), undefined);
  assert.deepEqual(room.players.get(bid).p, [10, 0, 0]);
  // then from the road: taken
  clock.advance(66);
  await send(b, { t: 'st', p: [10, 0, 0], f: 0, s: 0, m: 'car', v: 7, ps: 1 });
  assert.equal(b.last('fix'), undefined);
  // (a moment later, an update from the kerb is just wrong again: corrected)
  clock.advance(1100);
  await send(b, { t: 'st', p: [10, 0, 0], f: 0, s: 0, m: 'car', v: 7, ps: 1 });
  clock.advance(30);
  await send(b, { t: 'st', p: [0, 0, 0], f: 0, s: 0, m: 'car', v: 7, ps: 1 });
  assert.deepEqual(b.last('fix')?.p, [10, 0, 0]);
});
