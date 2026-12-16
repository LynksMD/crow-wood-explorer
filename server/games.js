import * as Rules from '../src/game/onceBounceRules.js';
import { GAME, GAME_KINDS, MAP_LIMIT, cleanPos, cleanVec, round } from '../shared/protocol.js';
import { nearPoly, nearAnyPoly } from '../shared/arena.js';

/**
 * Games for everyone in a lobby, refereed here (see docs/online.md → "Lobby games").
 * The browsers still do the physics and the moving about; the server owns who plays, whose
 * turn it is, the score and the clock, and checks each claim (a tag, a checkpoint, a goal,
 * a keepy-uppy) against what it knows before it counts.
 *
 *  - bounce  Once Bounce, player against player. Two play, the rest queue; winner stays on.
 *  - tag     tag in The Bongs. Whoever is "it" the least time when the clock runs out wins.
 *  - race    a car race through checkpoints between landmarks.
 *  - cage    football in the cage, 2v2 (or 1v1, 2v1), first to 5 goals.
 *  - hide    hide and seek in The Bongs and Crowy: a random seeker counts, everyone else hides.
 *
 * One game at a time; the lobby host starts and stops it.
 */
export class Games {
  constructor(room) {
    this.room = room;
    this.g = null;
  }

  /** What late joiners get in their welcome. */
  state() {
    return this.g ? this.g.view() : null;
  }

  message(p, msg) {
    const a = msg.a;
    if (a === 'start') return this.start(p, msg);
    if (a === 'stop') {
      if (p.id === this.room.hostId && this.g) this.g.end('stopped');
      return;
    }
    if (!this.g) return;
    if (a === 'quit') {
      // (a finished game is only showing its results: leaving it mustn't start another match)
      if (this.g.phase === 'over' || !this.g.plays(p)) return;
      // the host's game watches the cage goals, so the host can't sit cage football out
      if (this.g.kind === 'cage' && p.id === this.room.hostId) {
        return this.room.send(p.conn, { t: 'gno', why: 'You keep the score in cage football, so you can\'t sit out. Stop the game to end it.' });
      }
      return this.g.remove(p.id, 'quit');
    }
    this.g.event(p, msg);
  }

  start(p, msg) {
    const room = this.room;
    if (p.id !== room.hostId) return;
    const refuse = (why) => room.send(p.conn, { t: 'gno', why });
    if (this.g && this.g.phase !== 'over') return refuse('A game is already on. Stop it first.');
    const kind = GAME_KINDS.includes(msg.k) ? msg.k : null;
    if (!kind) return;
    const ids = [...room.players.values()].filter((o) => !o.away && o.conn).sort((x, y) => x.id - y.id).map((o) => o.id);
    const need = kind === 'race' ? 1 : 2;
    if (ids.length < need) return refuse('You need at least 2 people in the lobby for that.');
    const setup = msg.setup && typeof msg.setup === 'object' ? msg.setup : {};
    let g;
    try {
      if (kind === 'bounce') g = new Bounce(this, ids);
      else if (kind === 'tag') g = new Tag(this, ids, setup);
      else if (kind === 'race') g = new Race(this, ids, setup);
      else if (kind === 'hide') g = new Hide(this, ids, setup);
      else g = new Cage(this, ids, setup);
    } catch (err) {
      return refuse(err.message);
    }
    this.g?.clearTimers();
    this.g = g;
    g.begin();
    this.sync();
  }

  sync() {
    this.room.broadcast({ t: 'g', g: this.state() });
  }

  event(e) {
    this.room.broadcast({ t: 'ge', ...e });
  }

  clear() {
    this.g?.clearTimers();
    this.g = null;
    this.sync();
  }

  /* hooks from Room */

  joined(p) {
    this.g?.joined(p.id);
  }

  removed(p) {
    if (this.g && this.g.phase !== 'over' && this.g.plays(p)) this.g.remove(p.id, 'left');
  }

  /** The ball host changed. Only the host's game watches the cage goals, so cage football can't
   * go on with a host who isn't playing in it: nobody would ever score. */
  hostChanged() {
    const g = this.g;
    if (g && g.kind === 'cage' && g.phase !== 'over' && !g.ids.includes(this.room.hostId)) g.end('host-left');
  }

  /** May this player use map travel now? (A game's own warp always goes through.) */
  blocksTravel(p) {
    return !!this.g && this.g.phase !== 'over' && this.g.plays(p) && this.g.blocksTravel;
  }

  /** Is this position update allowed by the game? (false: the server puts them back) */
  allows(p, pos, mode) {
    return !this.g || !this.g.plays(p) || this.g.phase === 'over' ? true : this.g.allows(p, pos, mode);
  }
}

/* ------------------------------------------------------------------- common */

class Base {
  constructor(games, kind, ids) {
    this.games = games;
    this.room = games.room;
    this.kind = kind;
    this.ids = [...ids];
    this.phase = 'ready';
    this.timers = new Set();
    this.result = null;
    this.blocksTravel = true;
    this.why = null;
  }

  get now() {
    return this.room.now();
  }

  plays(p) {
    return this.ids.includes(p.id);
  }

  player(id) {
    return this.room.players.get(id) || null;
  }

  after(ms, fn) {
    const t = this.room.timers.setTimeout(() => {
      this.timers.delete(t);
      if (this.games.g === this) fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  cancel(t) {
    if (t == null) return;
    this.room.timers.clearTimeout(t);
    this.timers.delete(t);
  }

  clearTimers() {
    for (const t of this.timers) this.room.timers.clearTimeout(t);
    this.timers.clear();
  }

  /** Lets each of these players make one map jump (to their spot) straight away. */
  warp(ids = this.ids) {
    for (const id of ids) {
      const p = this.player(id);
      if (p) p.warpUntil = this.now + 8000;
    }
  }

  sync() {
    this.games.sync();
  }

  emit(e) {
    this.games.event(e);
  }

  /** The game is over: results stay up for a while, then the lobby goes back to free play. */
  end(why = null) {
    if (this.phase === 'over') return;
    this.clearTimers();
    this.phase = 'over';
    this.why = why;
    this.result = this.results();
    this.emit({ e: 'end', k: this.kind, why });
    this.sync();
    this.after(GAME.overMs, () => this.games.clear());
  }

  view() {
    return { k: this.kind, phase: this.phase, ids: this.ids, why: this.why, result: this.result };
  }

  begin() {}
  joined() {}
  event() {}
  allows() { return true; }
  results() { return null; }

  remove(id) {
    this.ids = this.ids.filter((x) => x !== id);
  }
}

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[a.length === 3 ? 2 : 1] - b[b.length === 3 ? 2 : 1]);

/** [x, z] inside the map, or null. */
function cleanXZ(q) {
  if (!Array.isArray(q) || q.length < 2) return null;
  const x = Number(q[0]), z = Number(q[q.length === 3 ? 2 : 1]);
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > MAP_LIMIT || Math.abs(z) > MAP_LIMIT) return null;
  return [round(x), round(z)];
}

/* ------------------------------------------------------------- Once Bounce */

/**
 * Once Bounce between two players, with the rules from src/game/onceBounceRules.js run here.
 * Seat 0 and seat 1 are the rules' players 0 and 1. Whoever's turn it is simulates the ball
 * and streams it to everyone; they report their own keepy-uppies, returns and where the ball
 * lands, and the rules decide. The turn order, score and timing are kept here.
 *
 * Where the ball landed is the one thing only a browser knows, so the other player's game is a
 * witness: it watches the same ball and says where it saw it land (`seen`). A landing that would
 * win the point for the player reporting it waits up to GAME.bounceWitnessMs for that; if the two
 * games saw it differently the point is played again. A witness who keeps disagreeing (more than
 * GAME.bounceDisputes times a match) is taken to be lying and isn't asked again that match.
 */
class Bounce extends Base {
  constructor(games, ids) {
    super(games, 'bounce', ids);
    this.seats = this.ids.slice(0, 2);
    this.queue = this.ids.slice(2);
    this.wins = {};
    this.matchNo = 0;
    this.lastTap = [0, 0];
    this.ballAt = 0;
    this.stuck = null;
    this.next = null;
    this.pending = null; // a landing that wins its reporter the point, waiting for the other game's word
    this.seen = null; // what the other game last saw: { s, in, h, fence, at }
    this.disputes = {}; // seat id → times their game disagreed this match
    this.gbAt = 0;
    this.lastGb = null;
    this.gbJumpAt = -Infinity;
  }

  begin() {
    this.newMatch();
  }

  newMatch() {
    this.matchNo++;
    this.pending = null;
    this.seen = null;
    this.disputes = {};
    this.m = Rules.createMatch();
    this.m.firstServer = this.m.server = (this.matchNo - 1) % 2;
    this.phase = 'ready';
    this.warp(this.seats);
    this.readyAt = this.now + GAME.readyMs;
    this.after(GAME.readyMs, () => {
      Rules.startPoint(this.m);
      this.phase = 'play';
      this.armStuck();
      this.sync();
    });
  }

  /** Whose game simulates the ball right now (the server holding it, or whoever's turn it is). */
  owner() {
    const m = this.m;
    if (m.phase === 'serve') return this.seats[m.server];
    if (m.phase === 'juggle' || m.phase === 'flight') return this.seats[m.turn];
    return null;
  }

  armStuck() {
    this.cancel(this.stuck);
    const m = this.m;
    if (m.phase === 'serve') {
      this.stuck = this.after(GAME.bounceServeMs, () => {
        const res = Rules.fault(m, m.server, 'forfeit');
        if (res) this.point(res);
      });
    } else if (m.phase === 'juggle' || m.phase === 'flight') {
      this.stuck = this.after(GAME.bounceStuckMs, () => {
        Rules.startPoint(m);
        this.emit({ e: 'replay' });
        this.armStuck();
        this.sync();
      });
    }
  }

  event(p, msg) {
    const s = this.seats.indexOf(p.id);
    if (s < 0 || this.phase !== 'play') return;
    const m = this.m, t = this.now;
    switch (msg.a) {
      case 'ball': {
        if (this.owner() !== p.id || t - this.ballAt < 25) return;
        const pos = cleanPos(msg.p), v = cleanVec(msg.v, 60);
        if (!pos || !v) return;
        // (a ball that jumps further than it can fly was teleported: its landing doesn't count for a moment)
        if (this.lastGb && dist3(pos, this.lastGb) > 60 * Math.max(0.05, (t - this.gbAt) / 1000) + 2) this.gbJumpAt = t;
        this.lastGb = pos;
        this.gbAt = t;
        this.ballAt = t;
        this.room.broadcast({ t: 'gb', p: pos, v }, p.id);
        return;
      }
      case 'seen': {
        // the other player's game saw the ball land (or hit the fence)
        if (this.owner() === p.id) return;
        if ((this.disputes[p.id] || 0) > GAME.bounceDisputes) return; // (not trusted any more this match)
        this.seen = { s, in: msg.in === 1 || msg.in === true, h: msg.h === 1 ? 1 : 0, fence: !!msg.fence, at: t };
        this.settle(false);
        return;
      }
      case 'serve':
        if (!Rules.release(m, s).ok) return;
        this.emit({ e: 'serve', s });
        break;
      case 'tap': {
        if (t - this.lastTap[s] < 250) return; // a real keepy-uppy takes longer than this
        const r = Rules.tap(m, s);
        if (!r.ok) return;
        this.lastTap[s] = t;
        const q = ['perfect', 'early', 'late'].includes(msg.q) ? msg.q : 'early';
        this.emit({ e: 'tap', s, q, n: m.touches, bonus: !!r.bonus });
        if (r.over) return this.matchOver();
        break;
      }
      case 'kick': {
        const pos = cleanPos(msg.p), v = cleanVec(msg.v, 30);
        if (!pos || !v) return;
        if (p.p && dist2(pos, p.p) > 4) return; // the ball must be by the kicker
        if (!Rules.kick(m, s).ok) return;
        this.ballAt = 0;
        this.emit({ e: 'kick', s, p: pos, v });
        break;
      }
      case 'land':
      case 'fence': {
        if (this.owner() !== p.id || this.pending) return;
        if (t - this.gbJumpAt < GAME.ballJumpMs) return; // (teleported there: the stuck timer replays the point)
        const c = msg.a === 'fence' ? { fence: true } : { where: { inCourt: !!msg.in, half: msg.h === 1 ? 1 : 0 } };
        return this.claim(s, c);
      }
      default:
        return;
    }
    this.armStuck();
    this.sync();
  }

  /** A landing (or fence) from the player whose ball it is. One that wins them the point waits for the witness. */
  claim(s, c) {
    const preview = structuredClone(this.m);
    const res = c.fence ? Rules.hitFence(preview) : Rules.landed(preview, c.where);
    if (!res || res.winner !== s) return this.apply(c);
    this.pending = { s, c, at: this.now, timer: this.after(GAME.bounceWitnessMs, () => this.settle(true)) };
    this.settle(false);
  }

  /** The witness has spoken (or the wait ran out: then the reporter's word stands). */
  settle(timeout) {
    const pd = this.pending;
    if (!pd) return;
    const v = this.seen && this.seen.s !== pd.s && Math.abs(this.seen.at - pd.at) <= GAME.bounceWitnessMs ? this.seen : null;
    if (!v && !timeout) return;
    this.cancel(pd.timer);
    this.pending = null;
    this.seen = null;
    if (!v) return this.apply(pd.c);
    const agree = pd.c.fence ? v.fence : !v.fence && v.in === pd.c.where.inCourt && v.h === pd.c.where.half;
    if (agree) return this.apply(pd.c);
    // the two games saw it differently: play the point again
    const witness = this.seats[1 - pd.s];
    this.disputes[witness] = (this.disputes[witness] || 0) + 1;
    this.cancel(this.stuck);
    Rules.startPoint(this.m);
    this.emit({ e: 'replay', why: 'disputed' });
    this.armStuck();
    this.sync();
  }

  apply(c) {
    const m = this.m;
    this.seen = null;
    const res = c.fence ? Rules.hitFence(m) : Rules.landed(m, c.where);
    if (res) return this.point(res);
    if (c.fence) return;
    if (m.phase === 'flight' && m.bounced) this.emit({ e: 'bounce', s: m.turn });
    this.armStuck();
    this.sync();
  }

  point(res) {
    this.cancel(this.stuck);
    if (this.m.phase === 'over') return this.matchOver(res);
    this.emit({ e: 'point', w: res.winner, why: res.reason });
    this.after(2600, () => {
      Rules.startPoint(this.m);
      this.armStuck();
      this.sync();
    });
    this.sync();
  }

  /** Winner stays on; the loser goes to the back of the queue and the next one in plays. */
  matchOver(res = null) {
    this.cancel(this.stuck);
    const m = this.m, w = m.winner, winner = this.seats[w], loser = this.seats[1 - w];
    this.wins[winner] = (this.wins[winner] || 0) + 1;
    this.phase = 'between';
    this.emit({ e: 'over', w, id: winner, score: [...m.score], why: res?.reason || null });
    this.sync();
    this.next = this.after(6000, () => this.rotate(loser));
  }

  rotate(loser) {
    if (this.queue.length) {
      const i = this.seats.indexOf(loser);
      this.seats[i] = this.queue.shift();
      this.queue.push(loser);
    }
    this.newMatch();
    this.sync();
  }

  joined(id) {
    if (!this.ids.includes(id)) {
      this.ids.push(id);
      this.queue.push(id);
      this.sync();
    }
  }

  remove(id, why) {
    super.remove(id);
    this.queue = this.queue.filter((x) => x !== id);
    if (this.ids.length < 2) return this.end('not-enough');
    const s = this.seats.indexOf(id);
    if (s < 0) return this.sync();
    // a player walked off: the other one wins this match, and the next in the queue sits in
    const other = this.seats[1 - s];
    if (this.phase === 'play' || this.phase === 'ready') {
      this.wins[other] = (this.wins[other] || 0) + 1;
      this.emit({ e: 'over', w: 1 - s, id: other, score: [...this.m.score], why });
    }
    this.clearTimers();
    this.seats[s] = this.queue.shift(); // (everyone in the game is seated or queued, so someone is there)
    this.phase = 'between';
    this.after(3000, () => { this.newMatch(); this.sync(); });
    this.sync();
  }

  results() {
    return { wins: { ...this.wins } };
  }

  view() {
    const m = this.m;
    return {
      ...super.view(), seats: this.seats, queue: this.queue, wins: this.wins, match: this.matchNo,
      left: this.phase === 'ready' ? Math.max(0, this.readyAt - this.now) : null,
      m: m && {
        score: m.score, phase: m.phase, server: m.server, turn: m.turn, touches: m.touches, bounced: m.bounced,
        bonusTaken: m.bonusTaken, lastKicker: m.lastKicker, rally: m.rally, winner: m.winner, best: m.best,
        winScore: m.winScore, minTouches: m.minTouches, bonusTouches: m.bonusTouches,
        lastPoint: m.lastPoint && { winner: m.lastPoint.winner, loser: m.lastPoint.loser, reason: m.lastPoint.reason },
      },
    };
  }
}

/* --------------------------------------------------------------------- tag */

/**
 * Tag in an arena (The Bongs): one player is "it"; touching someone passes it on, with no
 * tag-backs for a few seconds. The time each player spends as "it" is kept here; least wins.
 * Cars aren't allowed, and nobody can leave the arena once they're in it.
 */
class Tag extends Base {
  constructor(games, ids, setup) {
    super(games, 'tag', ids);
    const arena = Array.isArray(setup.arena) ? setup.arena.slice(0, 64).map(cleanXZ) : [];
    if (arena.length < 3 || arena.some((q) => !q)) throw new Error('No arena for tag.');
    this.arena = arena;
    this.it = this.ids[Math.floor(Math.random() * this.ids.length)];
    this.itMs = Object.fromEntries(this.ids.map((id) => [id, 0]));
    this.tags = Object.fromEntries(this.ids.map((id) => [id, 0]));
    this.immune = {};
    this.itSince = 0;
    this.endsAt = 0;
  }

  begin() {
    this.warp();
    this.readyAt = this.now + GAME.readyMs + 1000;
    this.after(GAME.readyMs + 1000, () => {
      this.phase = 'play';
      this.itSince = this.now;
      this.endsAt = this.now + GAME.tagMs;
      this.after(GAME.tagMs, () => this.end('time'));
      this.sync();
    });
  }

  event(p, msg) {
    if (msg.a !== 'tag' || this.phase !== 'play' || p.id !== this.it) return;
    const id = Number(msg.id), t = this.now;
    if (id === p.id || !this.ids.includes(id) || (this.immune[id] || 0) > t) return;
    const q = this.player(id);
    if (!q || q.away || !q.p || !p.p) return;
    if (dist2(p.p, q.p) > GAME.tagReach) return;
    this.itMs[p.id] += t - this.itSince;
    this.itSince = t;
    this.it = id;
    this.tags[p.id]++;
    this.immune = { [p.id]: t + GAME.tagImmuneMs };
    this.emit({ e: 'tag', by: p.id, to: id });
    this.sync();
  }

  /** Once you're in the arena you stay in it (on foot). */
  allows(p, pos, mode) {
    if (this.phase !== 'play') return true;
    if (mode === 'car') return false;
    if (!p.p || !nearPoly(p.p[0], p.p[2], this.arena, GAME.arenaMargin)) return true; // not in yet
    return nearPoly(pos[0], pos[2], this.arena, GAME.arenaMargin);
  }

  joined(id) {
    if (this.ids.includes(id)) return;
    this.ids.push(id);
    this.itMs[id] = Math.max(0, ...Object.values(this.itMs)); // no head start for turning up late
    this.tags[id] = 0;
    this.warp([id]);
    this.sync();
  }

  remove(id) {
    super.remove(id);
    if (this.ids.length < 2) return this.end('not-enough');
    if (this.it === id) {
      this.it = this.ids[Math.floor(Math.random() * this.ids.length)];
      this.itSince = this.now;
      this.emit({ e: 'tag', by: null, to: this.it });
    }
    this.sync();
  }

  results() {
    if (this.phase === 'play' || this.itSince) this.itMs[this.it] = (this.itMs[this.it] || 0) + this.now - this.itSince;
    this.itSince = 0;
    const order = this.ids.map((id) => ({ id, ms: Math.round(this.itMs[id] || 0), tags: this.tags[id] || 0 })).sort((a, b) => a.ms - b.ms);
    return { order, winner: order[0]?.id ?? null };
  }

  view() {
    const t = this.now;
    const itMs = { ...this.itMs };
    if (this.phase === 'play') itMs[this.it] += t - this.itSince;
    return {
      ...super.view(), arena: this.arena, it: this.it, itMs, tags: this.tags,
      left: this.phase === 'play' ? Math.max(0, this.endsAt - t) : this.phase === 'ready' ? Math.max(0, this.readyAt - t) : null,
      immune: Object.fromEntries(Object.entries(this.immune).filter(([, until]) => until > t).map(([id, until]) => [id, until - t])), // id → ms left
    };
  }
}

/* -------------------------------------------------------------------- race */

/**
 * A car race: the route is a start and checkpoints at landmarks, the last one the finish.
 * Each racer's game says when they pass a checkpoint; it only counts in order, and if the
 * server last saw them near it. Map travel is off for racers until it's over.
 */
class Race extends Base {
  constructor(games, ids, setup) {
    super(games, 'race', ids);
    const route = Array.isArray(setup.route) ? setup.route.slice(0, 10) : [];
    this.route = route.map((c) => {
      const p = cleanXZ(c?.p);
      return p && { p, n: String(c.n || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 40) };
    });
    if (this.route.length < 2 || this.route.some((c) => !c)) throw new Error('No route for the race.');
    for (let i = 1; i < this.route.length; i++) if (dist2(this.route[i].p, this.route[i - 1].p) < 30) throw new Error('Checkpoints too close together.');
    this.racers = Object.fromEntries(this.ids.map((id, slot) => [id, { slot, next: 1, ms: null, place: null, gridded: false }]));
    this.startAt = 0;
    this.finished = 0;
  }

  begin() {
    this.phase = 'grid';
    this.warp();
    this.goAt = this.now + GAME.raceGridMs;
    this.after(GAME.raceGridMs, () => {
      this.phase = 'go';
      this.startAt = this.now;
      this.after(GAME.raceMaxMs, () => this.end('time'));
      this.sync();
    });
  }

  event(p, msg) {
    const r = this.racers[p.id];
    if (msg.a !== 'cp' || !r || this.phase !== 'go' || r.ms !== null) return;
    const i = Number(msg.i);
    if (i !== r.next || !p.p || !r.gridded) return;
    if (dist2(p.p, this.route[i].p) > GAME.raceCpR + 10) return; // not where we last saw them
    r.next++;
    if (r.next < this.route.length) {
      this.emit({ e: 'cp', id: p.id, i });
    } else {
      r.ms = this.now - this.startAt;
      r.place = ++this.finished;
      this.emit({ e: 'finish', id: p.id, ms: r.ms, place: r.place });
      if (Object.values(this.racers).every((x) => x.ms !== null)) return this.end('done');
      if (r.place === 1) this.after(GAME.raceAfterFirstMs, () => this.end('time'));
    }
    this.sync();
  }

  /** On the grid, once you're at the start you stay there till the lights go green (no head start). */
  allows(p, pos) {
    const [sx, sz] = this.route[0].p;
    const near = (q) => Math.hypot(q[0] - sx, q[2] - sz) <= GAME.raceGridR;
    const r = this.racers[p.id];
    if (r && near(pos)) r.gridded = true; // (checkpoints only count for someone who started from the start)
    if (this.phase !== 'grid') return true;
    if (!p.p || !near(p.p)) return true; // not there yet
    return near(pos);
  }

  remove(id) {
    super.remove(id);
    delete this.racers[id];
    const left = Object.values(this.racers);
    if (!left.length) return this.end('not-enough');
    if (this.phase === 'go' && left.every((x) => x.ms !== null)) return this.end('done');
    this.sync();
  }

  results() {
    const order = Object.entries(this.racers).map(([id, r]) => ({ id: Number(id), ms: r.ms, place: r.place, cps: r.next - 1 }))
      .sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity) || b.cps - a.cps);
    return { order, winner: order[0]?.ms != null ? order[0].id : null };
  }

  view() {
    return {
      ...super.view(), route: this.route, racers: this.racers,
      clock: this.phase === 'go' ? this.now - this.startAt : null,
      left: this.phase === 'grid' ? Math.max(0, this.goAt - this.now) : null,
    };
  }
}

/* -------------------------------------------------------------------- cage */

/**
 * Football in the cage, two teams. The ball host's game (it already simulates the shared
 * ball) says when the ball goes in; the server checks the last ball position it relayed
 * was at that goal, keeps the score and the clock, and calls the kick-offs.
 * Team 0 defends goal 0 and attacks goal 1.
 */
class Cage extends Base {
  constructor(games, ids, setup) {
    super(games, 'cage', ids);
    const goals = Array.isArray(setup.goals) ? setup.goals.slice(0, 2).map(cleanXZ) : [];
    if (goals.length !== 2 || goals.some((g) => !g)) throw new Error('No goals for cage football.');
    const d = dist2(goals[0], goals[1]);
    if (d < 10 || d > 80) throw new Error('Those goals are not a cage.');
    this.goals = goals;
    this.teams = [[], []];
    this.ids.forEach((id, i) => this.teams[i % 2].push(id));
    this.score = [0, 0];
    this.endsAt = 0;
    this.goalAt = 0;
    this.lastGoal = null;
    this.blocksTravel = true;
  }

  begin() {
    this.kickoff(GAME.readyMs);
    this.endsAt = this.now + GAME.readyMs + GAME.cageMs;
    this.after(GAME.readyMs + GAME.cageMs, () => this.end('time'));
  }

  kickoff(ms = GAME.cageKickoffMs) {
    this.phase = 'kickoff';
    this.warp();
    this.after(ms, () => {
      this.phase = 'play';
      this.sync();
    });
  }

  teamOf(id) {
    return this.teams[0].includes(id) ? 0 : this.teams[1].includes(id) ? 1 : -1;
  }

  event(p, msg) {
    if (msg.a !== 'goal' || this.phase !== 'play' || p.id !== this.room.hostId) return;
    const g = msg.g === 1 ? 1 : msg.g === 0 ? 0 : -1;
    const ball = this.room.lastBall;
    if (g < 0 || !ball || dist2(ball, this.goals[g]) > 4.5 || this.now - this.goalAt < 2000) return;
    if (this.now - (this.room.ballJumpAt ?? -Infinity) < GAME.ballJumpMs) return; // (the ball was teleported there)
    this.goalAt = this.now;
    const team = 1 - g; // goal 0 is team 0's: a goal there is team 1's
    this.score[team]++;
    this.lastGoal = { team, g };
    this.emit({ e: 'goal', team, g, score: [...this.score] });
    if (this.score[team] >= GAME.cageGoals) return this.end('goals');
    this.kickoff();
    this.sync();
  }

  joined(id) {
    if (this.ids.includes(id)) return;
    this.ids.push(id);
    this.teams[this.teams[0].length <= this.teams[1].length ? 0 : 1].push(id);
    this.warp([id]);
    this.sync();
  }

  remove(id) {
    super.remove(id);
    this.teams = this.teams.map((t) => t.filter((x) => x !== id));
    if (!this.teams[0].length || !this.teams[1].length) return this.end('not-enough');
    this.sync();
  }

  results() {
    const [a, b] = this.score;
    return { score: [a, b], winner: a === b ? null : a > b ? 0 : 1 };
  }

  view() {
    return {
      ...super.view(), goals: this.goals, teams: this.teams, score: this.score, lastGoal: this.lastGoal,
      left: this.phase === 'over' ? null : Math.max(0, this.endsAt - this.now),
    };
  }
}


/* ------------------------------------------------------------ hide and seek */

/**
 * Hide and seek in The Bongs and Crowy. One player, picked at random, is the seeker: they
 * count with their eyes shut at the meeting point (The Den) while everyone else hides, then
 * look. A seeker's game says when they've found someone (touched them out in the open, or
 * looked in the den they're in); it counts if the server last saw the two of them close
 * together. Whoever's found joins the seekers. Every so often each hider shouts "Coo-ee!" and
 * the seekers are told roughly where from. The seekers win if they find everyone before the
 * clock runs out; otherwise whoever's still hidden wins.
 * Cars aren't allowed, and nobody can leave the area once they're in it.
 */
class Hide extends Base {
  constructor(games, ids, setup) {
    super(games, 'hide', ids);
    const areas = Array.isArray(setup.areas) ? setup.areas.slice(0, 2) : [];
    this.areas = areas.map((a) => (Array.isArray(a) ? a.slice(0, 64).map(cleanXZ) : []));
    if (!this.areas.length || this.areas.some((a) => a.length < 3 || a.some((q) => !q))) throw new Error('No play area for hide and seek.');
    this.start = cleanXZ(setup.start);
    if (!this.start || !nearAnyPoly(this.start[0], this.start[1], this.areas, 10)) throw new Error('No meeting point for hide and seek.');
    this.seeker = this.ids[Math.floor(Math.random() * this.ids.length)];
    this.seekers = [this.seeker];
    this.found = {}; // id → ms into the seeking when they were found
    this.foundBy = {};
    this.countAt = null;
    this.seekAt = 0;
    this.endsAt = 0;
  }

  get hiders() {
    return this.ids.filter((id) => !this.seekers.includes(id));
  }

  begin() {
    this.warp();
    this.readyAt = this.now + GAME.readyMs;
    this.after(GAME.readyMs, () => {
      this.phase = 'hide';
      this.hideEnds = this.now + GAME.hideMs;
      const s = this.player(this.seeker);
      this.countAt = s?.p ? [s.p[0], s.p[2]] : null;
      this.after(GAME.hideMs, () => this.seek());
      this.sync();
    });
  }

  seek() {
    this.phase = 'seek';
    this.seekAt = this.now;
    this.endsAt = this.now + GAME.seekMs;
    this.after(GAME.seekMs, () => this.end('time'));
    this.shoutLater();
    this.sync();
  }

  /** "Coo-ee!": roughly where each hider is, blurred so it's a clue rather than a pin. */
  shoutLater() {
    this.after(GAME.hideShoutMs, () => {
      const blur = () => (Math.random() - 0.5) * GAME.hideShoutBlur;
      const at = [];
      for (const id of this.hiders) {
        const q = this.player(id);
        if (q?.p && !q.away) at.push([round(q.p[0] + blur()), round(q.p[2] + blur())]);
      }
      if (at.length) this.emit({ e: 'shout', at });
      this.shoutLater();
    });
  }

  event(p, msg) {
    if (msg.a !== 'find' || this.phase !== 'seek' || !this.seekers.includes(p.id)) return;
    const id = Number(msg.id);
    if (!this.ids.includes(id) || this.seekers.includes(id)) return;
    const q = this.player(id);
    if (!q || q.away || !q.p || !p.p) return;
    if (dist2(p.p, q.p) > GAME.findReach) return;
    this.found[id] = this.now - this.seekAt;
    this.foundBy[id] = p.id;
    this.seekers.push(id);
    this.emit({ e: 'found', by: p.id, id });
    if (!this.hiders.length) return this.end('all-found');
    this.sync();
  }

  /** On foot, and once in The Bongs or Crowy you stay there; the seeker stays put while counting. */
  allows(p, pos, mode) {
    if (this.phase !== 'hide' && this.phase !== 'seek') return true;
    if (mode === 'car') return false;
    if (this.phase === 'hide' && p.id === this.seeker && this.countAt && Math.hypot(pos[0] - this.countAt[0], pos[2] - this.countAt[1]) > GAME.countRoam) return false;
    if (!p.p || !nearAnyPoly(p.p[0], p.p[2], this.areas, GAME.arenaMargin)) return true; // not in yet
    return nearAnyPoly(pos[0], pos[2], this.areas, GAME.arenaMargin);
  }

  /** Turning up late: you help look. */
  joined(id) {
    if (this.ids.includes(id)) return;
    this.ids.push(id);
    this.seekers.push(id);
    this.warp([id]);
    this.sync();
  }

  remove(id) {
    super.remove(id);
    this.seekers = this.seekers.filter((x) => x !== id);
    delete this.found[id];
    delete this.foundBy[id];
    if (this.ids.length < 2) return this.end('not-enough');
    if (!this.seekers.length) {
      // the seeker went: someone else counts (or, mid-search, someone still hidden takes over)
      const pick = this.ids[Math.floor(Math.random() * this.ids.length)];
      this.seekers = [pick];
      if (this.seeker === id) this.seeker = pick;
      if (this.phase === 'hide') { const s = this.player(pick); this.countAt = s?.p ? [s.p[0], s.p[2]] : null; }
      this.emit({ e: 'seeker', id: pick });
    }
    if (this.phase === 'seek' && !this.hiders.length) return this.end('all-found');
    this.sync();
  }

  results() {
    const order = this.ids.filter((id) => id !== this.seeker)
      .map((id) => ({ id, ms: this.found[id] ?? null, by: this.foundBy[id] ?? null }))
      .filter((o) => o.ms !== null || !this.seekers.includes(o.id)) // (late joiners were never hiding)
      .sort((a, b) => (b.ms ?? Infinity) - (a.ms ?? Infinity));
    const hidden = order.filter((o) => o.ms === null).map((o) => o.id);
    return { seeker: this.seeker, order, hidden, seekersWon: !hidden.length };
  }

  view() {
    const t = this.now;
    return {
      ...super.view(), areas: this.areas, start: this.start, seeker: this.seeker, seekers: this.seekers, found: this.found,
      left: this.phase === 'seek' ? Math.max(0, this.endsAt - t) : this.phase === 'hide' ? Math.max(0, this.hideEnds - t) : this.phase === 'ready' ? Math.max(0, this.readyAt - t) : null,
    };
  }
}
