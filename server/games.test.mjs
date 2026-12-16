// Lobby games refereed by the server: node --test server/   (or npm test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room } from './room.js';
import { GAME, parkClock, CAR_RESET } from '../shared/protocol.js';
import { pointInPoly, nearPoly } from '../shared/arena.js';

function harness() {
  let t = 1000;
  const timers = new Map();
  let nextT = 1;
  const clock = {
    now: () => t,
    setTimeout: (fn, ms) => { const id = nextT++; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimeout: (id) => timers.delete(id),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        // run due timers in time order (a timer may set another)
        const due = [...timers].filter(([, tm]) => tm.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
      }
      t = end;
    },
  };
  const room = new Room('CROW-GAME2', { now: clock.now, timers: clock });
  const join = async (name) => {
    const c = { inbox: [], closed: null, send: (s) => c.inbox.push(JSON.parse(s)), close: (code) => { c.closed = code; } };
    c.last = (type) => [...c.inbox].reverse().find((m) => m.t === type);
    c.all = (type) => c.inbox.filter((m) => m.t === type);
    c.ev = (e) => c.inbox.filter((m) => m.t === 'ge' && m.e === e);
    room.connect(c);
    await room.message(c, JSON.stringify({ t: 'hello', name, character: 'paddy', create: true }));
    c.id = c.last('welcome').id;
    c.say = (msg) => room.message(c, JSON.stringify(msg));
    c.g = (msg) => room.message(c, JSON.stringify({ t: 'g', ...msg }));
    c.at = (x, z) => room.message(c, JSON.stringify({ t: 'st', p: [x, 0, z], f: 0, s: 0 }));
    return c;
  };
  return { room, clock, join };
}

const ARENA = [[-60, -70], [-20, -70], [-20, -20], [-60, -20]];

test('only the lobby host can start or stop a game, and it needs two players', async () => {
  const { join } = harness();
  const a = await join('Ann');
  await a.g({ a: 'start', k: 'tag', setup: { arena: ARENA } });
  assert.match(a.last('gno').why, /at least 2/);
  const b = await join('Ben');
  await b.g({ a: 'start', k: 'tag', setup: { arena: ARENA } });
  assert.equal(b.last('g'), undefined);
  await a.g({ a: 'start', k: 'nope' });
  assert.equal(a.last('g'), undefined);
  await a.g({ a: 'start', k: 'tag', setup: { arena: [[1, 2]] } });
  assert.match(a.last('gno').why, /arena/);
  await a.g({ a: 'start', k: 'tag', setup: { arena: ARENA } });
  assert.equal(b.last('g').g.k, 'tag');
  await a.g({ a: 'start', k: 'cage', setup: { goals: [[0, 0], [30, 0]] } });
  assert.match(a.last('gno').why, /already/);
  await b.g({ a: 'stop' });
  assert.equal(b.last('g').g.phase, 'ready');
  await a.g({ a: 'stop' });
  assert.equal(b.last('g').g.phase, 'over');
  assert.equal(b.last('g').g.why, 'stopped');
});

test('Once Bounce: the server keeps turn order and the score, and checks each claim', async () => {
  const { clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cat');
  await a.g({ a: 'start', k: 'bounce' });
  let g = c.last('g').g;
  assert.deepEqual(g.seats, [a.id, b.id]);
  assert.deepEqual(g.queue, [c.id]);
  assert.equal(g.phase, 'ready');
  clock.advance(GAME.readyMs);
  g = c.last('g').g;
  assert.equal(g.phase, 'play');
  assert.equal(g.m.phase, 'serve');
  assert.equal(g.m.server, 0); // Ann serves first
  // only the server can serve; the queued player can't do anything
  await b.g({ a: 'serve' });
  await c.g({ a: 'serve' });
  assert.equal(a.last('g').g.m.phase, 'serve');
  await a.g({ a: 'serve' });
  assert.equal(a.last('g').g.m.phase, 'juggle');
  // Ben can't tap on Ann's turn; Ann can't return before two keepy-uppies, or tap too fast
  await b.g({ a: 'tap', q: 'perfect' });
  await a.g({ a: 'kick', p: [0, 0, 0], v: [5, 3, 0] });
  assert.equal(a.last('g').g.m.turn, 0);
  await a.g({ a: 'tap', q: 'perfect' });
  await a.g({ a: 'tap', q: 'perfect' }); // 0 ms later: ignored
  assert.equal(a.last('g').g.m.touches, 1);
  clock.advance(600);
  await a.g({ a: 'tap', q: 'perfect' });
  assert.equal(a.last('g').g.m.touches, 2);
  // the ball stream comes only from whoever's turn it is
  await b.g({ a: 'ball', p: [1, 1, 1], v: [0, 0, 0] });
  assert.equal(c.last('gb'), undefined);
  await a.g({ a: 'ball', p: [1, 1, 1], v: [0, 0, 0] });
  assert.deepEqual(c.last('gb').p, [1, 1, 1]);
  // a return from somewhere Ann isn't is refused
  await a.at(0, 0);
  await a.g({ a: 'kick', p: [50, 0, 50], v: [5, 3, 0] });
  assert.equal(a.last('g').g.m.phase, 'juggle');
  await a.g({ a: 'kick', p: [0.5, 1, 0], v: [5, 3, 0] });
  g = a.last('g').g;
  assert.equal(g.m.phase, 'flight');
  assert.equal(g.m.turn, 1);
  assert.deepEqual(b.ev('kick').at(-1).v, [5, 3, 0]);
  // Ann can't say where Ben's ball landed; Ben's game can: in his half, the one bounce
  await a.g({ a: 'land', in: 1, h: 0 });
  assert.equal(b.last('g').g.m.bounced, false);
  await b.g({ a: 'land', in: 1, h: 1 });
  assert.equal(b.last('g').g.m.bounced, true);
  // then a second bounce: Ann's point
  await b.g({ a: 'land', in: 1, h: 1 });
  g = c.last('g').g;
  assert.deepEqual(g.m.score, [1, 0]);
  assert.equal(g.m.phase, 'point');
  assert.equal(c.ev('point').at(-1).why, 'two-bounces');
  clock.advance(2600);
  assert.equal(c.last('g').g.m.phase, 'serve');
  assert.equal(c.last('g').g.m.server, 1); // serve alternates
});

test('Once Bounce: winner stays on, the loser queues, a ball left alone replays the point', async () => {
  const { clock, join, room } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cat');
  await a.g({ a: 'start', k: 'bounce' });
  clock.advance(GAME.readyMs);
  // nobody serves for 20 s: the point goes to the receiver
  clock.advance(GAME.bounceServeMs);
  assert.deepEqual(c.last('g').g.m.score, [0, 1]);
  clock.advance(2600);
  // Ben serves, then lets it sit: replayed after 10 s
  await b.g({ a: 'serve' });
  clock.advance(GAME.bounceStuckMs);
  assert.equal(c.ev('replay').length, 1);
  assert.equal(c.last('g').g.m.phase, 'serve');
  // fast-forward: Ann drops everything
  const m = room.games.g.m;
  m.score = [0, 6];
  await b.g({ a: 'serve' });
  clock.advance(300);
  await b.g({ a: 'land', in: 1, h: 1 }); // Ben dropped it: Ann's point... no, the server is Ben
  const g = c.last('g').g;
  assert.deepEqual(g.m.score, [1, 6]);
  m.score = [1, 6];
  clock.advance(2600);
  await a.g({ a: 'serve' });
  clock.advance(300);
  await a.g({ a: 'land', in: 1, h: 0 }); // Ann drops it: Ben wins 7–1
  assert.equal(c.ev('over').at(-1).id, b.id);
  assert.equal(c.last('g').g.phase, 'between');
  clock.advance(6000);
  const next = c.last('g').g;
  assert.deepEqual(next.seats, [c.id, b.id]); // Cat takes Ann's place
  assert.deepEqual(next.queue, [a.id]);
  assert.equal(next.wins[b.id], 1);
  // the winner leaves mid-match: Cat wins it, Ann comes back in
  clock.advance(GAME.readyMs);
  await b.say({ t: 'bye' });
  room.disconnect(b, true);
  assert.equal(c.ev('over').at(-1).id, c.id);
  clock.advance(3000);
  assert.deepEqual(c.last('g').g.seats, [c.id, a.id]);
});

test('tag: tags only count close up, no tag-backs, out of the arena is put back, least time as "it" wins', async () => {
  const { clock, join, room } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await a.at(-40, -40);
  await b.at(-40, -45);
  await a.g({ a: 'start', k: 'tag', setup: { arena: ARENA } });
  const g0 = b.last('g').g;
  assert.ok([a.id, b.id].includes(g0.it));
  clock.advance(GAME.readyMs + 1000);
  assert.equal(b.last('g').g.phase, 'play');
  room.games.g.it = a.id; // make Ann it
  // too far: 5 m
  await a.g({ a: 'tag', id: b.id });
  assert.equal(room.games.g.it, a.id);
  clock.advance(100);
  await b.at(-40, -42);
  clock.advance(5000);
  await a.g({ a: 'tag', id: b.id });
  assert.equal(b.last('g').g.it, b.id);
  assert.equal(b.ev('tag').at(-1).by, a.id);
  // straight back: not allowed
  await b.g({ a: 'tag', id: a.id });
  assert.equal(room.games.g.it, b.id);
  clock.advance(GAME.tagImmuneMs);
  await b.g({ a: 'tag', id: a.id });
  assert.equal(room.games.g.it, a.id);
  // running out of the Bongs: put back
  await b.at(-40, -30);
  clock.advance(2000);
  await b.at(-40, -10); // 6 m north of the edge
  assert.deepEqual(b.last('fix').p, [-40, 0, -30]);
  // no cars in tag
  await room.message(b, JSON.stringify({ t: 'st', p: [-40, 0, -31], f: 0, s: 0, m: 'car', v: 3 }));
  assert.deepEqual(b.last('fix').p, [-40, 0, -30]);
  // map travel is off
  await b.say({ t: 'tp', p: [100, 0, 100] });
  assert.deepEqual(b.last('fix').p, [-40, 0, -30]);
  clock.advance(GAME.tagMs);
  const g = b.last('g').g;
  assert.equal(g.phase, 'over');
  assert.equal(g.result.winner, b.id); // Ann was it for much longer
  assert.ok(g.result.order[1].ms > g.result.order[0].ms);
  clock.advance(GAME.overMs);
  assert.equal(b.last('g').g, null);
});

test('tag: the game warps everyone in once, even right after a map jump', async () => {
  const { join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await b.say({ t: 'tp', p: [200, 0, 200] });
  await a.g({ a: 'start', k: 'tag', setup: { arena: ARENA } });
  await b.say({ t: 'tp', p: [-40, 0, -40] });
  assert.equal(a.last('pl').tp, 1);
  assert.deepEqual(a.last('pl').p, [-40, 0, -40]);
  await b.say({ t: 'tp', p: [200, 0, 200] }); // the warp is used up
  assert.deepEqual(b.last('fix').p, [-40, 0, -40]);
});

test('race: checkpoints in order, only where the racer is, results by time', async () => {
  const { clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const route = [{ p: [0, 0], n: 'Start' }, { p: [100, 0], n: 'Church' }, { p: [100, 100], n: 'Finish' }];
  await a.g({ a: 'start', k: 'race', setup: { route: [{ p: [0, 0] }, { p: [5, 0] }] } });
  assert.match(a.last('gno').why, /too close/);
  await a.g({ a: 'start', k: 'race', setup: { route } });
  assert.equal(b.last('g').g.phase, 'grid');
  await a.at(0, 0);
  await b.at(0, 4);
  await a.g({ a: 'cp', i: 1 }); // before the start
  clock.advance(GAME.raceGridMs);
  assert.equal(b.last('g').g.phase, 'go');
  await a.g({ a: 'cp', i: 1 }); // not there yet
  assert.equal(a.ev('cp').length, 0);
  const drive = async (c, x, z) => { clock.advance(3000); await room_st(c, x, z); };
  const room_st = (c, x, z) => c.say({ t: 'st', p: [x, 0, z], f: 0, s: 30, m: 'car', v: c.id });
  await drive(a, 95, 0);
  await a.g({ a: 'cp', i: 2 }); // skipping one
  assert.equal(a.ev('cp').length, 0);
  await a.g({ a: 'cp', i: 1 });
  assert.equal(b.ev('cp').at(-1).id, a.id);
  await drive(a, 100, 95);
  await a.g({ a: 'cp', i: 2 });
  assert.equal(b.ev('finish').at(-1).place, 1);
  assert.equal(b.ev('finish').at(-1).ms, 6000);
  // the rest get 45 s
  clock.advance(GAME.raceAfterFirstMs);
  const g = b.last('g').g;
  assert.equal(g.phase, 'over');
  assert.equal(g.result.winner, a.id);
  assert.equal(g.result.order[1].ms, null);
});

test('cage: teams alternate, goals only from the ball host with the ball at that goal, first to 5', async () => {
  const { clock, join, room } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cat');
  await a.g({ a: 'start', k: 'cage', setup: { goals: [[0, 0], [30, 0]] } });
  let g = c.last('g').g;
  assert.deepEqual(g.teams, [[a.id, c.id], [b.id]]);
  clock.advance(GAME.readyMs);
  assert.equal(c.last('g').g.phase, 'play');
  // the ball host's ball, rolled there a few metres at a time (≤ 40 updates/s; a jump further than it can fly is a teleport)
  let bp = null;
  const ball = async (x, z) => {
    const [fx, fz] = bp || [x, z], n = Math.max(1, Math.ceil(Math.hypot(x - fx, z - fz) / 3));
    for (let i = 1; i <= n; i++) { clock.advance(30); await a.say({ t: 'ball', p: [fx + ((x - fx) * i) / n, 0.2, fz + ((z - fz) * i) / n], v: [0, 0, 0] }); }
    bp = [x, z];
  };
  await ball(15, 0);
  await a.g({ a: 'goal', g: 1 }); // the ball is in the middle
  assert.deepEqual(room.games.g.score, [0, 0]);
  await ball(30.5, 0);
  await b.g({ a: 'goal', g: 1 }); // not the ball host
  assert.deepEqual(room.games.g.score, [0, 0]);
  await a.g({ a: 'goal', g: 1 });
  assert.deepEqual(c.ev('goal').at(-1).score, [1, 0]);
  assert.equal(c.last('g').g.phase, 'kickoff');
  await a.g({ a: 'goal', g: 1 }); // during kick-off
  assert.deepEqual(room.games.g.score, [1, 0]);
  for (let i = 0; i < 4; i++) {
    clock.advance(GAME.cageKickoffMs);
    await ball(30.5, 0);
    await a.g({ a: 'goal', g: 1 });
  }
  g = c.last('g').g;
  assert.equal(g.phase, 'over');
  assert.deepEqual(g.result, { score: [5, 0], winner: 0 });
  // Dan turns up after: nothing to join; a new game puts him on a team
  const d = await join('Dan');
  await a.g({ a: 'start', k: 'cage', setup: { goals: [[0, 0], [30, 0]] } });
  assert.deepEqual(d.last('g').g.teams, [[a.id, c.id], [b.id, d.id]]);
});

test('arena geometry', () => {
  assert.equal(pointInPoly(-40, -40, ARENA), true);
  assert.equal(pointInPoly(0, 0, ARENA), false);
  assert.equal(nearPoly(-17, -40, ARENA, 4), true);
  assert.equal(nearPoly(-15, -40, ARENA, 4), false);
});

test('a stopped game stays stopped when a player leaves during the results', async () => {
  const { room, clock, join } = harness();
  const a = await join('Ann'), b = await join('Ben'), c = await join('Cat');
  await a.g({ a: 'start', k: 'bounce' });
  clock.advance(5000);
  await a.g({ a: 'stop' });
  assert.equal(room.games.g.phase, 'over');
  await b.g({ a: 'quit' });
  room.disconnect(c, true);
  assert.equal(room.games.g.phase, 'over');
  clock.advance(GAME.overMs + 5000);
  assert.equal(room.games.g, null);
  await a.g({ a: 'start', k: 'tag', setup: { arena: ARENA } });
  assert.equal(room.games.g.kind, 'tag');
});

test('cage: the host keeps the score, so they can\'t sit out, and the game ends if the host stops playing', async () => {
  const { room, join } = harness();
  const a = await join('Ann'), b = await join('Ben'), c = await join('Cat');
  await join('Dan'); // (four, so a team still has someone when Ben sits out)
  await a.g({ a: 'start', k: 'cage', setup: { goals: [[0, 0], [30, 0]] } });
  await a.g({ a: 'quit' });
  assert.match(a.last('gno').why, /keep the score/);
  assert.ok(room.games.g.ids.includes(a.id));
  await b.g({ a: 'quit' }); // anyone else may sit out
  assert.ok(!room.games.g.ids.includes(b.id));
  assert.notEqual(room.games.g.phase, 'over');
  // the host drops, and Ben (not playing) becomes host: nobody would watch the goals, so it ends
  room.disconnect(a, false);
  assert.equal(room.hostId, b.id);
  assert.equal(room.games.g.phase, 'over');
  assert.equal(room.games.g.why, 'host-left');
  assert.ok(c.ev('end').length);
});

const PARK = [[-20, -70], [20, -70], [20, -20], [-20, -20]]; // Crowy, next to the Bongs (ARENA)

test('hide and seek: a random seeker counts in place, finds only count close up, found players seek, all found ends it', async () => {
  const { clock, join, room } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cat');
  for (const p of [a, b, c]) await p.at(-40, -40);
  await a.g({ a: 'start', k: 'hide', setup: { areas: [[[1, 2]]], start: [-40, -40] } });
  assert.match(a.last('gno').why, /play area/);
  await a.g({ a: 'start', k: 'hide', setup: { areas: [ARENA, PARK], start: [300, 300] } });
  assert.match(a.last('gno').why, /meeting point/);
  // the seeker is picked at random
  const seen = new Set();
  for (let i = 0; i < 40 && seen.size < 3; i++) {
    await a.g({ a: 'start', k: 'hide', setup: { areas: [ARENA, PARK], start: [-40, -40] } });
    seen.add(a.last('g').g.seeker);
    await a.g({ a: 'stop' });
    clock.advance(GAME.overMs);
  }
  assert.equal(seen.size, 3);
  await a.g({ a: 'start', k: 'hide', setup: { areas: [ARENA, PARK], start: [-40, -40] } });
  room.games.g.seeker = a.id; room.games.g.seekers = [a.id]; // Ann seeks
  assert.equal(b.last('g').g.phase, 'ready');
  clock.advance(GAME.readyMs);
  assert.equal(b.last('g').g.phase, 'hide');
  // counting: Ann stays put, the others run off (Crowy counts as in)
  await a.at(-40, -50);
  assert.deepEqual(a.last('fix').p, [-40, 0, -40]);
  clock.advance(3000);
  await b.at(-25, -40);
  clock.advance(3000);
  await c.at(-10, -40); // in Crowy
  assert.equal(c.last('fix'), undefined);
  // no finding before the seeking starts
  await a.g({ a: 'find', id: b.id });
  assert.equal(b.ev('found').length, 0);
  clock.advance(GAME.hideMs);
  assert.equal(b.last('g').g.phase, 'seek');
  // too far (15 m), then close
  await a.g({ a: 'find', id: b.id });
  assert.equal(b.ev('found').length, 0);
  await a.at(-36, -40);
  clock.advance(1000);
  await a.at(-28, -40);
  await a.g({ a: 'find', id: b.id });
  assert.deepEqual(b.ev('found').at(-1), { t: 'ge', e: 'found', by: a.id, id: b.id });
  assert.deepEqual(b.last('g').g.seekers, [a.id, b.id]);
  // a hider can't find anyone; a found player helps look
  await c.g({ a: 'find', id: b.id });
  assert.equal(b.ev('found').length, 1);
  // hiders shout every so often, roughly where they are
  clock.advance(GAME.hideShoutMs);
  const shout = a.ev('shout').at(-1);
  assert.equal(shout.at.length, 1);
  assert.ok(Math.abs(shout.at[0][0] + 10) <= GAME.hideShoutBlur / 2 && Math.abs(shout.at[0][1] + 40) <= GAME.hideShoutBlur / 2);
  // running out of the area: put back; cars and map travel are off
  await c.at(-10, -25);
  clock.advance(2000);
  await c.at(-10, -12);
  assert.deepEqual(c.last('fix').p, [-10, 0, -25]);
  await room.message(c, JSON.stringify({ t: 'st', p: [-10, 0, -26], f: 0, s: 0, m: 'car', v: 3 }));
  assert.deepEqual(c.last('fix').p, [-10, 0, -25]);
  await c.say({ t: 'tp', p: [100, 0, 100] });
  assert.deepEqual(c.last('fix').p, [-10, 0, -25]);
  // Ben (found) finds Cat: everyone's found, the seekers win
  await b.at(-20, -40); clock.advance(2000); await b.at(-12, -32); clock.advance(2000); await b.at(-10, -27);
  await b.g({ a: 'find', id: c.id });
  const g = c.last('g').g;
  assert.equal(g.phase, 'over');
  assert.equal(g.why, 'all-found');
  assert.equal(g.result.seekersWon, true);
  assert.deepEqual(g.result.order.map((o) => o.id), [c.id, b.id]); // found last first
  assert.equal(g.result.order[0].by, b.id);
});

test('hide and seek: still hidden when time runs out wins; the seeker leaving hands it on; late joiners seek', async () => {
  const { clock, join, room } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const c = await join('Cat');
  for (const p of [a, b, c]) await p.at(-40, -40);
  await a.g({ a: 'start', k: 'hide', setup: { areas: [ARENA, PARK], start: [-40, -40] } });
  room.games.g.seeker = c.id; room.games.g.seekers = [c.id];
  clock.advance(GAME.readyMs);
  // the seeker drops out while counting: someone else counts
  room.disconnect(c, true);
  let g = a.last('g').g;
  assert.ok(g.phase === 'hide' || g.phase === 'seek');
  assert.equal(g.seekers.length, 1);
  assert.ok([a.id, b.id].includes(g.seekers[0]));
  const seeker = g.seekers[0], hider = seeker === a.id ? b : a;
  // a late joiner helps look
  const d = await join('Dan');
  g = a.last('g').g;
  assert.ok(g.seekers.includes(d.id));
  clock.advance(GAME.hideMs + GAME.seekMs);
  g = a.last('g').g;
  assert.equal(g.phase, 'over');
  assert.equal(g.result.seekersWon, false);
  assert.deepEqual(g.result.hidden, [hider.id]);
  assert.ok(!g.result.order.some((o) => o.id === d.id));
});

test('race abuse: no head start off the grid, and no warping straight to a checkpoint', async () => {
  const { clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const route = [{ p: [0, 0], n: 'Start' }, { p: [100, 0], n: 'Church' }, { p: [100, 100], n: 'Finish' }];
  await a.g({ a: 'start', k: 'race', setup: { route } });
  await a.at(0, 0);
  // Ann tries to drive off before the lights
  clock.advance(2000);
  await a.say({ t: 'st', p: [60, 0, 0], f: 0, s: 30, m: 'car', v: 1 });
  assert.deepEqual(a.last('fix').p, [0, 0, 0]);
  // Ben uses the game's warp to jump to the first checkpoint instead of the grid
  await b.say({ t: 'tp', p: [100, 0, 0] });
  clock.advance(GAME.raceGridMs);
  await b.say({ t: 'st', p: [100, 0, 1], f: 0, s: 0, m: 'car', v: 2 });
  await b.g({ a: 'cp', i: 1 });
  assert.equal(a.ev('cp').length, 0, 'never started from the start');
});

test('cage abuse: a ball teleported into the goal does not score', async () => {
  const { clock, join, room } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await a.g({ a: 'start', k: 'cage', setup: { goals: [[0, 0], [30, 0]] } });
  clock.advance(GAME.readyMs);
  await a.say({ t: 'ball', p: [15, 0.2, 0], v: [0, 0, 0] });
  clock.advance(30);
  await a.say({ t: 'ball', p: [30.5, 0.2, 0], v: [0, 0, 0] }); // 15 m in 30 ms
  await a.g({ a: 'goal', g: 1 });
  assert.deepEqual(room.games.g.score, [0, 0]);
  clock.advance(GAME.ballJumpMs);
  await a.say({ t: 'ball', p: [30.5, 0.2, 0], v: [0, 0, 0] });
  await a.g({ a: 'goal', g: 1 }); // (sat there long enough: it counts)
  assert.deepEqual(room.games.g.score, [1, 0]);
});

test('Once Bounce abuse: calling the other player\'s good shot "out" needs their game to agree', async () => {
  const { clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  await a.g({ a: 'start', k: 'bounce' });
  clock.advance(GAME.readyMs);
  await a.at(0, 0);
  // Ann serves and returns: the ball's in flight to Ben, whose game says where it lands
  const rally = async () => {
    await a.g({ a: 'serve' });
    for (let i = 0; i < 2; i++) { clock.advance(600); await a.g({ a: 'tap', q: 'perfect' }); }
    await a.g({ a: 'kick', p: [0.5, 1, 0], v: [5, 3, 0] });
    assert.equal(a.last('g').g.m.phase, 'flight');
  };
  await rally();
  // Ben says it went out (his point); Ann's game saw it land in, in his half: played again
  await b.g({ a: 'land', in: 0, h: 1 });
  assert.deepEqual(a.last('g').g.m.score, [0, 0], 'waiting for the witness');
  await a.g({ a: 'seen', in: 1, h: 1 });
  assert.equal(a.ev('replay').at(-1).why, 'disputed');
  assert.deepEqual(a.last('g').g.m.score, [0, 0]);
  // an out that Ann's game saw too counts
  await rally();
  await a.g({ a: 'seen', in: 0, h: 1 });
  await b.g({ a: 'land', in: 0, h: 1 });
  assert.deepEqual(a.last('g').g.m.score, [0, 1]);
  clock.advance(2600);
  // (Ben serves now) and with no word from the other game (an old one), the report stands after a moment
  const g = a.last('g').g;
  assert.equal(g.m.server, 1);
});

test('showdown abuse: a win needs the hits to floor him, landed no faster than anyone can throw them', async () => {
  const { room, clock, join } = harness();
  room.clockShift = 21 * 60 - parkClock(clock.now());
  const a = await join('Ann');
  const b = await join('Ben');
  const bid = b.last('welcome').id;
  const caught = async () => {
    clock.advance(5000);
    await room.message(a, JSON.stringify({ t: 'kp', p: [10, 20], f: 0, h: 0, s: 7, g: 0, c: bid }));
    clock.advance(2100); // (he's only just turned up: a moment before he can catch anyone)
    await room.message(a, JSON.stringify({ t: 'kp', p: [10, 20], f: 0, h: 0, s: 7, g: 0, c: bid }));
    await room.message(b, JSON.stringify({ t: 'st', p: [11, 0, 20] }));
    await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
    await room.message(b, JSON.stringify({ t: 'sd', a: 'start' }));
    assert.equal(a.last('sd').a, 'start');
  };
  // no hits at all (or an old game that doesn't send them): no win
  await caught();
  clock.advance(30000);
  await room.message(b, JSON.stringify({ t: 'sd', a: 'end', won: true }));
  assert.equal(a.last('sd').won, false);
  // fifteen kicks fired off in one go: the damage is there, but not the time it takes to throw them
  await caught();
  clock.advance(3000);
  for (let i = 0; i < 15; i++) await room.message(b, JSON.stringify({ t: 'sd', a: 'hit', k: 'kick' }));
  clock.advance(1100);
  await room.message(b, JSON.stringify({ t: 'sd', a: 'end', won: true }));
  assert.equal(a.last('sd').won, false);
  // a real fight: fifteen kicks, a kick's cooldown apart
  await caught();
  clock.advance(3000);
  for (let i = 0; i < 15; i++) { clock.advance(560); await room.message(b, JSON.stringify({ t: 'sd', a: 'hit', k: 'kick' })); }
  await room.message(b, JSON.stringify({ t: 'sd', a: 'end', won: true }));
  assert.equal(a.last('sd').won, true);
});

test('a showdown on a laggy link or a busy server: an honest win still counts, cheats still don\'t', async () => {
  const { room, clock, join } = harness();
  room.clockShift = 21 * 60 - parkClock(clock.now());
  const a = await join('Ann');
  const b = await join('Ben');
  const bid = b.last('welcome').id;
  const sd = (who, m) => room.message(who, JSON.stringify({ t: 'sd', ...m }));
  const kick = (who) => sd(who, { a: 'hit', k: 'kick' });
  // he catches Ben (kc goes out now); `delay` ms later Ben's start gets through
  const caught = async (delay = 0) => {
    clock.advance(5000);
    await room.message(a, JSON.stringify({ t: 'kp', p: [10, 20], f: 0, h: 0, s: 7, g: 0, c: bid }));
    clock.advance(2100);
    await room.message(a, JSON.stringify({ t: 'kp', p: [10, 20], f: 0, h: 0, s: 7, g: 0, c: bid }));
    await room.message(b, JSON.stringify({ t: 'st', p: [11, 0, 20] }));
    await room.message(a, JSON.stringify({ t: 'kc', id: bid }));
    assert.ok(b.last('kc'));
    b.inbox.length = 0;
    clock.advance(delay);
    await sd(b, { a: 'start' });
    assert.equal(a.last('sd').a, 'start');
  };
  const won = async () => { await sd(b, { a: 'end', won: true }); return a.last('sd').won; };

  // Ben's game starts the fight the moment he's caught, kicks from FIGHT! (2.6 s) a cooldown apart, and floors him
  // with the 15th. The server stalls for 3 s just as he's caught: his start and first kicks reach it all at once.
  await caught(3000);
  await kick(b); await kick(b); // (sent at 2.6 s and 3.16 s, both held up till 3 s)
  for (let i = 2; i < 15; i++) { clock.advance(560); await kick(b); }
  assert.equal(await won(), true, 'every kick counted, and the fight timed from the catch, not the late start');
  room.clockShift += 24 * 60; // (the next night: he's out for the rest of this one)

  // cheats, timed from the catch: kicks during the intro don't count, however late the start arrives…
  await caught(100);
  for (let i = 0; i < 15; i++) await kick(b);
  clock.advance(30000);
  assert.equal(await won(), false, 'kicks during the intro');
  // …nor does an instant win once it's on
  await caught(0);
  clock.advance(2100);
  for (let i = 0; i < 15; i++) await kick(b);
  assert.equal(await won(), false, 'fifteen kicks in one go, then the win');
  // and holding the start back buys no time: the clock ran from the catch
  await caught(3900);
  for (let i = 0; i < 15; i++) await kick(b);
  clock.advance(1100);
  assert.equal(await won(), false, 'start held back 3.9 s, then everything at once');
  // a start too long after the catch is still refused
  await caught(0); await sd(b, { a: 'end', won: false });
  clock.advance(4100);
  b.inbox.length = 0;
  a.inbox.length = 0;
  await sd(b, { a: 'start' });
  assert.equal(a.last('sd'), undefined, 'start 4.1 s after the catch');
  // kicks from out of the ring don't count
  await caught(0);
  clock.advance(2000);
  await room.message(b, JSON.stringify({ t: 'st', p: [30, 0, 20] })); // (19 m off, at a believable run)
  assert.deepEqual(room.players.get(bid).p, [30, 0, 20]);
  for (let i = 0; i < 15; i++) { clock.advance(560); await kick(b); }
  clock.advance(5000);
  assert.equal(await won(), false, 'kicks from 19 m away');

  // the host's own catch (no kc): the fight is timed from their start, but a few kicks bunched up with a late start
  // (here 3 with it and 2 more in the next 2 s) still count…
  const host = async () => {
    clock.advance(5000);
    await room.message(a, JSON.stringify({ t: 'kp', p: [10, 20], f: 0, h: 0, s: 7, g: 0, c: a.id }));
    await room.message(a, JSON.stringify({ t: 'st', p: [11, 0, 20] }));
    b.inbox.length = 0;
    await sd(a, { a: 'start' });
    assert.equal(b.last('sd').a, 'start');
  };
  await host();
  await kick(a); await kick(a); await kick(a);
  for (let i = 3; i < 15; i++) { clock.advance(700); await kick(a); }
  clock.advance(500);
  await sd(a, { a: 'end', won: true });
  assert.equal(b.last('sd').won, true, 'host: five kicks in the intro window after a late start still counted');
  // …but only a few: fifteen with the start leaves him standing, however long they wait
  room.clockShift += 24 * 60; // (the next night: he was out for the rest of that one)
  await host();
  for (let i = 0; i < 15; i++) await kick(a);
  clock.advance(30000);
  await sd(a, { a: 'end', won: true });
  assert.equal(b.last('sd').won, false, 'host: fifteen kicks with the start');
});

test('car reset (R) during a lobby game: allowed (it isn\'t map travel), but only where the game allows', async () => {
  const { clock, join } = harness();
  const a = await join('Ann');
  const b = await join('Ben');
  const route = [{ p: [0, 0], n: 'Start' }, { p: [100, 0], n: 'Church' }, { p: [100, 100], n: 'Finish' }];
  await a.g({ a: 'start', k: 'race', setup: { route } });
  await a.say({ t: 'st', p: [0, 0, 0], f: 0, s: 0, m: 'car', v: 1 });
  clock.advance(CAR_RESET.every);
  // on the grid: a reset that leaves it is refused (no head start)
  await a.say({ t: 'st', p: [GAME.raceGridR - 2, 0, 0], f: 0, s: 0, m: 'car', v: 1 });
  clock.advance(CAR_RESET.every);
  a.inbox.length = 0;
  await a.say({ t: 'rs', v: 1, p: [GAME.raceGridR + 8, 0, 0], f: 0 });
  assert.deepEqual(a.last('fix')?.p, [GAME.raceGridR - 2, 0, 0]);
  // racing: map travel's blocked, but R still works
  clock.advance(GAME.raceGridMs);
  await a.say({ t: 'st', p: [40, 0, 2], f: 0, s: 0, m: 'car', v: 1 });
  clock.advance(100);
  a.inbox.length = 0;
  await a.say({ t: 'tp', p: [45, 0, 0] });
  assert.deepEqual(a.last('fix')?.p, [40, 0, 2], 'map travel in a race');
  a.inbox.length = 0;
  await a.say({ t: 'rs', v: 1, p: [45, 0, 0], f: 0 });
  assert.equal(a.last('fix'), undefined);
  assert.deepEqual(b.last('pl').p, [45, 0, 0]);
});
