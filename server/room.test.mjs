// Lobby rules: node --test server/   (or npm test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from './room.js';
import { GRACE_MS, MAX_PLAYERS, makeRoomCode, normaliseCode, ROOM_CODE } from '../shared/protocol.js';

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
  const room = new Room('CROW-TEST2', { profiles, now: clock.now, timers: clock });
  const conn = () => {
    const c = { inbox: [], closed: null, send: (s) => c.inbox.push(JSON.parse(s)), close: (code) => { c.closed = code; } };
    c.last = (type) => [...c.inbox].reverse().find((m) => m.t === type);
    room.connect(c);
    return c;
  };
  const join = async (name, extra = {}) => {
    const c = conn();
    await room.message(c, JSON.stringify({ t: 'hello', name, character: 'paddy', create: true, ...extra }));
    return c;
  };
  return { room, clock, store, conn, join };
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
  assert.deepEqual(wb.players.map((p) => p.name), ['Ann']);
  assert.equal(a.last('join').player.name, 'Ben');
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

test('progress and equipped items are saved and come back next time', async () => {
  const h = harness();
  const a = await h.join('Ann');
  const token = a.last('welcome').token;
  await h.room.message(a, JSON.stringify({ t: 'save', progress: { onceBounceWins: 3, 'bad key!': 1 }, equipped: ['pistol', 'BAD ID'] }));
  h.room.disconnect(a, true);
  const saved = h.store.get(token);
  assert.equal(saved.progress.onceBounceWins, 3);
  assert.equal(saved.progress['bad key!'], undefined);
  assert.deepEqual(saved.equipped, ['pistol']);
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
