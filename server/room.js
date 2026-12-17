import {
  PROTOCOL_VERSION, MAX_PLAYERS, GRACE_MS, MAX_MSG_BYTES, MODE_SPEED, NAME_MAX,
  cleanText, cleanCharacter, cleanPos, cleanVec, cleanRide, cleanNums, PLAY_ID,
  ROOM_MIN_X, ROOM_EXIT_RANGE, cleanSpace, MAP_LIMIT,
  parkClock, WEEK, WAIT_LIMITS, CAR_RESET, KEEPER_STATES, KEEPER_REACH, KEEPER_LINES_MAX, nightOf, parkShutAt, FIGHT_MIN_MS, isAdminAccount,
} from '../shared/protocol.js';
import { recordsOf } from '../shared/records.js';
import { Games } from './games.js';
import { SHOWDOWN, hitOnHim } from '../src/game/dayNightRules.js';
import { STRIKES } from '../src/game/strike.js';
import { fairProgress, fairEquipped, witnessed, evidenceOf, onlineMoney } from './fairplay.js';
import { startJob, seen, indoors, travelled, deliver, finish, SLACK as JOB_SLACK } from './jobs.js';

/**
 * One online lobby (up to 4 players). Runs the same in the local Node server (server/dev.mjs)
 * and in a Cloudflare Durable Object (server/worker.js).
 *
 * The server is the referee, not a physics engine:
 *  - it owns who's in the lobby, names, the ball "host", saved progress and reconnection;
 *  - it checks every position update (inside the map, no faster than a person can move)
 *    and sends a correction back when one isn't believable;
 *  - it rate-limits messages, kicks and map travel.
 * Movement is simulated by each player's own game, the ball by the ball host's game.
 *
 * A connection (`conn`) is anything with send(string) and close(code, reason).
 */
const MAX_CARS = 4096; // car ids are indexes into the estate's parked cars
const MAX_CARS_KEPT = 256; // moved cars remembered per lobby
const MAX_SEAT = 3; // passenger seats: 1–3 (0 is the driver's); the game says how many a car has
const ACT_REACH = 3.5; // m: a kick or punch only reaches a player this close (as the server last saw you both)
// Fair play (see docs/online.md → "Fair play and abuse"):
const MAX_CONNS = 12; // sockets a lobby holds at once, joined or still saying hello (4 players + reconnects); more are turned away
const MAX_GAP_S = 3; // the speed check never allows more than this many seconds of movement in one update, so going
//                      quiet for a minute and then "walking" 600 m in one message is still a teleport
const KEEPER_JUMP = 12; // m/s: faster than he can run (dayNightRules NIGHT.RUN 6): a jump, so no catch for a moment
const KEEPER_JUMP_COOL = 2000; // ms after a jump before he can catch anyone
const KEEPER_CHASE = KEEPER_STATES.indexOf('chase');
const KEEPER_FIGHT = KEEPER_STATES.indexOf('fight');
const RESET_EVERY = 3000; // ms between one player's "ball back in the cage" requests
const SHEP_VAN_ID = 2990; // src/game/shepVan/ShepVan.js: Shep's van, placed by Shep's game, not driven there
const STALE_MS = 1000; // after a car's reset (rs), its passengers' updates from where it was before are dropped this long (not corrected)
const BALL_JUMP = 60; // m/s: the ball (cleanVec caps its speed here) moving further than this between updates teleported

export class Room {
  /**
   * @param {string} code
   * @param {{ profiles?: { load(token):Promise<object|null>, save(token, data):Promise<void> },
   *           accounts?: { load(userId):Promise<{ username, profile }|null>, save(userId, profile):Promise<void> },
   *           now?: () => number, timers?: { setTimeout, clearTimeout }, log?: Function, onEmpty?: Function }} opts
   *   accounts: signed-in players' progress lives in their account save (server/accounts.js), not the token profile
   */
  constructor(code, { profiles = null, accounts = null, now = () => Date.now(), timers = globalThis, log = () => {}, onEmpty = () => {}, clockShift = 0 } = {}) {
    this.code = code;
    this.profiles = profiles;
    this.accounts = accounts;
    this.now = now;
    this.timers = timers;
    this.log = log;
    this.onEmpty = onEmpty;
    this.players = new Map(); // id → player
    this.conns = new Map(); // conn → { player, bucket, last }
    this.nextId = 1;
    this.hostId = null;
    this.cars = new Map(); // car id → { p, r }: where someone last left it (late joiners get these)
    this.games = new Games(this); // the lobby games (server/games.js)
    this.lastBall = null; // the last ball position the ball host sent (cage goals are checked against it)
    // the park's clock is everyone's (shared/protocol.js parkClock, from this server's time); clockShift
    // (minutes, the dev server only: PARK_CLOCK_AT) moves it so night can be tested without waiting for it
    this.clockShift = clockShift;
    this.keeper = null; // the park keeper as the host last sent him (late joiners get it), and when
    this.keeperAt = 0;
  }

  get size() {
    return this.players.size;
  }

  /* ------------------------------------------------------------ connections */

  /**
   * A new socket. Returns false (and closes it) when the lobby already holds too many.
   * `accountId`: the signed-in account behind this connection, as the server resolved it from the session cookie (never from the client).
   */
  connect(conn, { accountId = null } = {}) {
    if (this.conns.size >= MAX_CONNS) {
      try { conn.close(4009, 'busy'); } catch { /* gone */ }
      return false;
    }
    const c = { player: null, tokens: 40, last: this.now(), strikes: 0, accountId: typeof accountId === 'string' && accountId ? accountId : null };
    this.conns.set(conn, c);
    c.helloTimer = this.timers.setTimeout(() => {
      if (!c.player) this.drop(conn, 4000, 'no hello');
    }, 10000);
    return true;
  }

  /** `left`: the player chose to leave (no reconnection grace period). */
  disconnect(conn, left = false) {
    const c = this.conns.get(conn);
    if (!c) return;
    this.conns.delete(conn);
    this.timers.clearTimeout(c.helloTimer);
    const p = c.player;
    if (!p || p.conn !== conn) return; // replaced by a newer connection
    p.conn = null;
    if (left) return this.remove(p, 'left');
    p.away = true;
    this.broadcast({ t: 'away', id: p.id }, p.id);
    if (this.hostId === p.id) this.pickHost();
    p.graceTimer = this.timers.setTimeout(() => this.remove(p, 'timeout'), GRACE_MS);
  }

  drop(conn, code, reason) {
    try { conn.close(code, reason); } catch { /* already closed */ }
    this.disconnect(conn);
  }

  /** Every message from a client. Bad input is ignored; floods close the connection. */
  async message(conn, raw) {
    const c = this.conns.get(conn);
    if (!c) return;
    // token bucket: ~40 messages/s sustained, bursts up to 40
    const t = this.now();
    c.tokens = Math.min(40, c.tokens + ((t - c.last) / 1000) * 40);
    c.last = t;
    if (c.tokens < 1) {
      if (++c.strikes > 200) this.drop(conn, 4008, 'too many messages');
      return;
    }
    c.tokens -= 1;
    if (typeof raw !== 'string' || raw.length > MAX_MSG_BYTES) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'hello') return this.hello(conn, c, msg);
    const p = c.player;
    if (!p || p.conn !== conn) return;
    switch (msg.t) {
      case 'st': return this.onState(p, msg);
      case 'tp': return this.onTravel(p, msg);
      case 'rs': return this.onCarReset(p, msg);
      case 'kick': return this.onKick(p, msg);
      case 'ball': return this.onBall(p, msg);
      case 'say': return this.onSay(p, msg);
      case 'act': return this.onAct(p, msg);
      case 'save': return this.onSave(p, msg);
      case 'ch': return this.onCharacter(p, msg);
      case 'gate': return this.onGate(p, msg);
      case 'play': return this.onPlay(p, msg);
      case 'car': return this.onCarParked(p, msg);
      case 'in': return this.onSpace(p, msg);
      case 'kp': return this.onKeeper(p, msg);
      case 'kc': return this.onCaught(p, msg);
      case 'sd': return this.onShowdown(p, msg);
      case 'wait': return this.onWait(p, msg);
      case 'job': return this.onJob(p, msg);
      case 'g': return this.games.message(p, msg);
      default: return undefined;
    }
  }

  async hello(conn, c, msg) {
    if (c.player || c.joining) return;
    // (names are the server's, not the client's: msg.name is ignored. See guestName and below.)
    const character = cleanCharacter(msg.character) || 'friend';
    let token = typeof msg.token === 'string' && /^[a-f0-9]{32}$/.test(msg.token) ? msg.token : randomToken();
    // (a token only gets back into a slot signed in as the same account, or as a guest for a guest's)
    if ([...this.players.values()].some((p) => p.token === token && (p.account?.id ?? null) !== c.accountId)) token = randomToken();

    // Coming back (dropped connection, reload, second tab): same slot, same id.
    const existing = [...this.players.values()].find((p) => p.token === token);
    if (existing) {
      // back into their slot: same name as before (a guest stays "Guest 2" across a reconnect)
      const { name } = existing;
      this.timers.clearTimeout(c.helloTimer);
      this.timers.clearTimeout(existing.graceTimer);
      if (existing.conn && existing.conn !== conn) {
        const old = existing.conn;
        existing.conn = null;
        this.conns.delete(old);
        try { old.close(4001, 'replaced'); } catch { /* gone */ }
      }
      existing.conn = conn;
      existing.away = false;
      existing.character = character;
      c.player = existing;
      if (this.hostId === null) this.pickHost();
      this.send(conn, this.welcome(existing));
      this.broadcast({ t: 'back', id: existing.id, name, character }, existing.id);
      return;
    }
    if (msg.create === false && this.players.size === 0) {
      this.send(conn, { t: 'nolobby' });
      return this.drop(conn, 4004, 'no such lobby');
    }
    if (this.players.size >= MAX_PLAYERS) {
      this.send(conn, { t: 'full', max: MAX_PLAYERS });
      return this.drop(conn, 4003, 'lobby full');
    }
    this.timers.clearTimeout(c.helloTimer);
    c.joining = true;
    let profile = null, account = null;
    try {
      const a = c.accountId && this.accounts ? await this.accounts.load(c.accountId) : null;
      if (a) { account = { id: c.accountId, username: a.username }; profile = a.profile; } else profile = this.profiles ? await this.profiles.load(token) : null;
    } catch (err) { this.log('profile load failed', err); }
    // a guest token already claimed into an account (sign-up): it's spent, so this browser plays on with a new one
    if (profile?.claimed === true) { profile = null; token = randomToken(); }
    c.joining = false;
    if (!this.conns.has(conn)) return; // left while we were loading
    if (this.players.size >= MAX_PLAYERS) {
      this.send(conn, { t: 'full', max: MAX_PLAYERS });
      return this.drop(conn, 4003, 'lobby full');
    }
    // signed in: their account's username; otherwise "Guest 1", "Guest 2"… (the lowest number free here).
    // uniqueName still covers one account in two browsers at once ("Crow_King (2)")
    const name = this.uniqueName(account ? account.username : this.guestName(), null);
    const p = {
      id: this.nextId++, token, account, name, character, conn, away: false,
      admin: !!account && isAdminAccount(account.username), // (the admin account: their name glows gold)
      p: null, f: 0, s: 0, m: 'walk', v: null, seat: 0, at: 0, travelAt: -Infinity, resetAt: -Infinity, kickAt: [], actAt: [], ballAt: 0, sayAt: 0,
      profile: fairProfile(profile, null, this.now()), dirty: false, savedAt: 0, graceTimer: null,
      joinedAt: this.now(), seen: {}, wins: 0, // what the server saw them earn here (server/fairplay.js witnessed)
      job: null, jobAt: -Infinity, spentMark: null, // the job it's watching them do (server/jobs.js), and money (fairplay.js onlineMoney)
    };
    p.base = { ...p.profile.progress }; // what they had when they joined: online progress only grows from here
    if (this.players.size === 0) { this.keeper = null; this.keeperDown = null; } // (a new lobby)
    this.players.set(p.id, p);
    c.player = p;
    if (this.hostId === null) this.hostId = p.id;
    this.send(conn, this.welcome(p));
    this.broadcast({ t: 'join', player: this.summary(p) }, p.id);
    this.games.joined(p);
    this.log(`[${this.code}] ${name} joined (${this.players.size}/${MAX_PLAYERS})`);
  }

  /** "Guest N" with the lowest N nobody in this lobby has (usernames can't look like it: "guest" is reserved, no spaces). */
  guestName() {
    const taken = new Set([...this.players.values()].map((o) => o.name.toLowerCase()));
    let n = 1;
    while (taken.has(`guest ${n}`)) n++;
    return `Guest ${n}`;
  }

  /** Two people can't go by the same name in one lobby (nobody else can be "Paddy" while Paddy's here). */
  uniqueName(name, selfId) {
    const taken = (n) => [...this.players.values()].some((o) => o.id !== selfId && o.name.toLowerCase() === n.toLowerCase());
    let out = name;
    for (let k = 2; taken(out); k++) out = `${name.slice(0, NAME_MAX - 4)} (${k})`;
    return out;
  }

  welcome(p) {
    return {
      t: 'welcome', v: PROTOCOL_VERSION, id: p.id, name: p.name, token: p.token, code: this.code, max: MAX_PLAYERS, host: this.hostId,
      players: [...this.players.values()].filter((o) => o.id !== p.id).map((o) => this.summary(o)),
      profile: p.profile, you: p.p,
      cars: [...this.cars].map(([i, c]) => ({ i, ...c })),
      game: this.games.state(),
      clock: Math.round(this.parkClock() * 100) / 100,
      keeper: this.keeper && this.now() - this.keeperAt < 5000 ? this.keeper : null,
      down: this.keeperDownTonight() || undefined,
      account: p.account ? { username: p.account.username } : null,
      admin: p.admin ? 1 : undefined,
    };
  }

  summary(p) {
    return {
      id: p.id, name: p.name, character: p.character, p: p.p, f: p.f, s: p.s, m: p.m, v: p.v, ...(p.seat ? { ps: p.seat } : {}), away: p.away, in: p.space || null,
      rec: recordsOf(p.profile?.progress), eq: p.profile?.equipped || [], ...(p.admin ? { admin: 1 } : {}),
    };
  }

  remove(p, why) {
    if (!this.players.has(p.id)) return;
    this.players.delete(p.id);
    this.persist(p, true);
    this.broadcast({ t: 'leave', id: p.id, why });
    this.games.removed(p);
    if (this.hostId === p.id) this.pickHost();
    this.log(`[${this.code}] ${p.name} left (${why})`);
    if (this.players.size === 0) this.onEmpty();
  }

  /** The ball host: the longest-present connected player. */
  pickHost() {
    const next = [...this.players.values()].filter((p) => !p.away).sort((a, b) => a.id - b.id)[0];
    this.hostId = next ? next.id : null;
    if (next) this.broadcast({ t: 'host', id: next.id });
    this.games.hostChanged();
  }

  /* ------------------------------------------------------------- messages */

  onState(p, msg) {
    const pos = cleanPos(msg.p);
    if (!pos) return;
    // car speed only in a car (st always says which one): 'car' on its own is walking
    const mode = msg.m === 'car' && Number.isInteger(msg.v) && msg.v >= 0 && msg.v < MAX_CARS ? 'car' : 'walk';
    const t = this.now();
    if (p.p) {
      const dt = Math.min(MAX_GAP_S, Math.max(0.05, (t - p.at) / 1000));
      const allowed = MODE_SPEED[mode] * dt + 1.5;
      const d = Math.hypot(pos[0] - p.p[0], pos[2] - p.p[2]);
      if (d > allowed) {
        // sent before the car they're riding in was put back on the road (onCarReset): out of date, so dropped
        const was = p.stale;
        if (was && t < was.until && Math.hypot(pos[0] - was.p[0], pos[2] - was.p[2]) <= allowed) return;
        // not believable: put them back where we last saw them
        this.send(p.conn, { t: 'fix', p: p.p });
        return;
      }
    }
    if (p.space && pos[0] < ROOM_MIN_X) {
      // still inside a building as far as we know (they come out with `in`)
      this.send(p.conn, { t: 'fix', p: p.p });
      return;
    }
    if (!this.games.allows(p, pos, mode)) {
      // a game says no (out of the tag arena, or in a car during tag)
      if (p.p) this.send(p.conn, { t: 'fix', p: p.p });
      return;
    }
    p.p = pos;
    p.f = Number.isFinite(+msg.f) ? Math.round(+msg.f * 1000) / 1000 : 0;
    p.s = Number.isFinite(+msg.s) ? Math.max(0, Math.min(60, Math.round(+msg.s * 10) / 10)) : 0;
    p.m = mode;
    p.at = t;
    // which car they're in, and which seat (0 drives, 1–3 ride along): one person per seat, first come first served
    let car = mode === 'car' && Number.isInteger(msg.v) && msg.v >= 0 && msg.v < MAX_CARS ? msg.v : null;
    let seat = car !== null && Number.isInteger(msg.ps) && msg.ps >= 1 && msg.ps <= MAX_SEAT ? msg.ps : 0;
    if (car !== null && (car !== p.v || seat !== p.seat) && this.inSeat(car, seat, p.id)) {
      this.send(p.conn, seat ? { t: 'carx', i: car, ps: seat } : { t: 'carx', i: car });
      car = null;
      seat = 0;
    }
    p.v = car;
    p.seat = seat;
    if (p.job) seen(p.job, p, t); // (where they've been, for the job's deliveries: server/jobs.js)
    const pl = { t: 'pl', id: p.id, p: p.p, f: p.f, s: p.s, m: p.m, v: p.v };
    if (seat) pl.ps = seat;
    if (p.space) pl.in = p.space;
    // on play equipment (a swing seat, a pose, the skateboard) and its angles
    // (in a car, only 'bike': a wheelie on a motor bike, its angle in ra)
    const ride = mode === 'walk' ? cleanRide(msg.r) : msg.r === 'bike' ? 'bike' : null;
    const kind = evidenceOf(ride, car !== null && seat === 0);
    if (kind) p.seen[kind] = t; // (records need the server to have seen them on the thing: fairplay.js)
    if (car !== null && seat === 0) p.drove = { i: car, at: t }; // (only cars they drove can be reported parked)
    if (ride) { pl.r = ride; const ra = cleanNums(msg.ra, 3, 10); if (ra) pl.ra = ra; }
    this.broadcast(pl, p.id);
  }

  /** The player (other than `exceptId`) currently driving car `i`, if any. */
  driverOf(i, exceptId = null) {
    return this.inSeat(i, 0, exceptId);
  }

  /** The player (other than `exceptId`) sat in seat `seat` of car `i` (0: driving it), if any. */
  inSeat(i, seat, exceptId = null) {
    for (const o of this.players.values()) if (o.id !== exceptId && !o.away && o.m === 'car' && o.v === i && (o.seat || 0) === seat) return o;
    return null;
  }

  /** Someone left a car here: tell everyone, and remember it for people who join later. */
  onCarParked(p, msg) {
    const i = Number(msg.i), pos = cleanPos(msg.p), r = Number(msg.r);
    if (!Number.isInteger(i) || i < 0 || i >= MAX_CARS || !pos || !Number.isFinite(r) || !p.p) return;
    const t = this.now();
    if (t - (p.carAt || 0) < 250) return;
    if (this.driverOf(i, p.id)) return; // someone's driving it; they say where it is
    const far = Math.hypot(pos[0] - p.p[0], pos[2] - p.p[2]);
    if (far > 60) return; // it rolls a bit after you jump out, not this far
    // only a car you drove lately, one you've just shunted while driving (close by, k: still locked), or
    // Shep's van if you're Shep: nobody on foot can drag the estate's cars about by hand
    const drove = p.drove && p.drove.i === i && t - p.drove.at < 120000;
    const shunted = msg.k === 1 && p.drove && t - p.drove.at < 20000 && far <= 30;
    const van = i === SHEP_VAN_ID && p.character === 'shep' && far <= 30;
    if (!drove && !shunted && !van) return;
    p.carAt = t;
    const c = { p: pos, r: Math.round(r * 1000) / 1000 };
    if (msg.k === 1) c.k = 1; // still locked (a parked car that got shunted, not one someone drove)
    this.cars.delete(i);
    this.cars.set(i, c);
    if (this.cars.size > MAX_CARS_KEPT) this.cars.delete(this.cars.keys().next().value);
    // u: still rolling when they got out (only relayed; the report when it stops is what's kept)
    const u = Array.isArray(msg.u) && msg.u.length === 2 ? cleanVec([msg.u[0], 0, msg.u[1]], 45) : null;
    this.broadcast({ t: 'car', i, ...c, ...(u ? { u: [u[0], u[2]] } : {}) }, p.id);
  }

  onTravel(p, msg) {
    const pos = cleanPos(msg.p);
    const t = this.now();
    if (!pos) return;
    if ((p.warpUntil || 0) > t) {
      // a game moved them to their spot (start line, their half of the cage…)
      p.warpUntil = 0;
    } else if (t - p.travelAt < 3000 || this.games.blocksTravel(p)) {
      if (p.p) this.send(p.conn, { t: 'fix', p: p.p });
      return;
    }
    p.travelAt = t;
    if (p.job) { if (p.space) indoors(p.job, false, t); travelled(p.job); }
    p.p = pos;
    p.at = t;
    p.space = null; // (the game takes them out of any shop first)
    this.broadcast({ t: 'pl', id: p.id, p: p.p, f: p.f, s: 0, m: p.m, tp: 1 }, p.id);
  }

  /**
   * R: the driver put their car back on the nearest road (src/game/Vehicles.js backOnRoad), a jump of a few metres
   * the speed check in onState would refuse and correct (back against the kerb it was stuck on). It's allowed on its
   * own terms (CAR_RESET): from whoever's driving that car, with it (nearly) stopped, close to where we last saw it,
   * not too often, and somewhere a lobby game in progress allows. The server has no map, so it can't check the spot
   * is a road: the reach and the wait are what stop it being a teleport. Everyone else sees the car jump there once,
   * and anyone riding in it goes with it. Refused: put back where we last saw them, like any other move.
   */
  onCarReset(p, msg) {
    const pos = cleanPos(msg.p);
    const t = this.now();
    if (!pos || !p.p) return;
    const i = msg.v;
    const ok = p.m === 'car' && Number.isInteger(i) && p.v === i && !p.seat && !p.space
      && p.s <= CAR_RESET.maxSpeed
      && t - p.resetAt >= CAR_RESET.every
      && Math.hypot(pos[0] - p.p[0], pos[2] - p.p[2]) <= CAR_RESET.reach
      && this.games.allows(p, pos, 'car');
    if (!ok) {
      this.send(p.conn, { t: 'fix', p: p.p });
      return;
    }
    p.resetAt = t;
    p.p = pos;
    p.f = Number.isFinite(+msg.f) ? Math.round(+msg.f * 1000) / 1000 : p.f;
    p.s = 0;
    p.at = t;
    if (p.job) seen(p.job, p, t);
    // tp: drawn there straight away, not sliding over from the kerb
    this.broadcast({ t: 'pl', id: p.id, p: pos, f: p.f, s: 0, m: 'car', v: i, tp: 1 }, p.id);
    for (const o of this.players.values()) {
      if (o === p || o.away || o.m !== 'car' || o.v !== i || !o.seat) continue;
      // their own game moves them with the car when it hears; what it sent before then is stale (onState drops it)
      o.stale = { p: o.p, until: t + STALE_MS };
      o.p = pos;
      o.s = 0;
      o.at = t;
      this.broadcast({ t: 'pl', id: o.id, p: pos, f: o.f, s: 0, m: 'car', v: i, ps: o.seat, tp: 1 }, o.id);
    }
  }

  /**
   * Into a shop, takeaway or pub (s), or back out onto the street (s null). Rooms are built past
   * the map's east edge, so inside positions must be there; coming out has to be near where they
   * went in (otherwise they're put back at that door). Not while a lobby game holds them in place.
   */
  onSpace(p, msg) {
    const pos = cleanPos(msg.p);
    const s = msg.s == null ? null : cleanSpace(msg.s);
    if (!pos || (msg.s != null && !s)) return;
    const t = this.now();
    if (t - (p.spaceAt || 0) < 250 || p.m === 'car') {
      if (p.p) this.send(p.conn, { t: 'fix', p: p.p });
      return;
    }
    let at = pos;
    if (s) {
      if (pos[0] < ROOM_MIN_X) return;
      if (this.games.blocksTravel(p)) {
        if (p.p) this.send(p.conn, { t: 'fix', p: p.p });
        return;
      }
      if (!p.space) p.door = p.p; // where they went in
    } else {
      if (!p.space) return; // already outside
      if (p.door && Math.hypot(pos[0] - p.door[0], pos[2] - p.door[2]) > ROOM_EXIT_RANGE) {
        at = p.door;
        this.send(p.conn, { t: 'fix', p: at });
      }
      p.door = null;
    }
    p.spaceAt = t;
    if (p.job) indoors(p.job, !!s, t);
    p.space = s;
    p.p = at;
    p.at = t;
    p.s = 0;
    p.v = null;
    p.seat = 0;
    p.m = 'walk';
    this.broadcast({ t: 'pl', id: p.id, p: p.p, f: p.f, s: 0, m: 'walk', tp: 1, ...(s ? { in: s } : {}) }, p.id);
  }

  onKick(p, msg) {
    const t = this.now();
    p.kickAt = p.kickAt.filter((k) => t - k < 1000);
    if (p.kickAt.length >= 4) return;
    p.kickAt.push(t);
    const host = this.players.get(this.hostId);
    if (!host || !host.conn || host.id === p.id) return;
    if (msg.reset) {
      if (t - (p.resetAt ?? -Infinity) < RESET_EVERY) return; // (one ask a few seconds: not a way to keep snatching the ball)
      p.resetAt = t;
      return this.send(host.conn, { t: 'kick', id: p.id, reset: 1 });
    }
    const v = cleanVec(msg.v, 30), pos = cleanPos(msg.p);
    if (!v || !pos) return;
    // the kicker must be roughly where we last saw them
    if (p.p && Math.hypot(pos[0] - p.p[0], pos[2] - p.p[2]) > 4) return;
    this.send(host.conn, { t: 'kick', id: p.id, v, p: pos });
  }

  onBall(p, msg) {
    if (p.id !== this.hostId) return;
    const t = this.now();
    if (t - p.ballAt < 25) return; // ≤ 40/s
    p.ballAt = t;
    const pos = cleanPos(msg.p), v = cleanVec(msg.v, 60);
    if (!pos || !v) return;
    // a ball that teleports (into a goal) can't score for a moment: cage goals are checked against it
    if (this.lastBall && Math.hypot(pos[0] - this.lastBall[0], pos[1] - this.lastBall[1], pos[2] - this.lastBall[2]) > BALL_JUMP * Math.max(0.05, (t - this.lastBallAt) / 1000) + 2) this.ballJumpAt = t;
    this.lastBall = pos;
    this.lastBallAt = t;
    this.broadcast({ t: 'ball', p: pos, v }, p.id);
  }

  /**
   * Someone skipped the night or the day (Z, src/game/DayNight.js wait): this lobby's clock jumps on to the
   * morning or the early evening for everyone in it. Only forwards, only into those (WAIT_LIMITS.land),
   * at most once every 3 s.
   */
  onWait(p, msg) {
    const m = Number(msg.m), t = this.now();
    if (!Number.isFinite(m) || m <= 0 || m > WAIT_LIMITS.max) return;
    if (t - (this.waitAt ?? -Infinity) < WAIT_LIMITS.every) return;
    const day = (this.parkClock() + m) % 1440;
    if (!WAIT_LIMITS.land.some(([from, to]) => day >= from && day < to)) return;
    this.waitAt = t;
    this.clockShift += m;
    this.broadcast({ t: 'clock', clock: Math.round(this.parkClock() * 100) / 100, id: p.id });
  }

  /** The park's clock now (everyone's: shared/protocol.js parkClock, plus any time skipped in this lobby). */
  parkClock() {
    return (((parkClock(this.now()) + this.clockShift) % WEEK) + WEEK) % WEEK;
  }

  /** The park keeper, simulated by the host's game: checked for sense, kept, and passed on (≤ 10/s). */
  onKeeper(p, msg) {
    if (p.id !== this.hostId) return;
    const t = this.now();
    if (t - (p.keeperAt || 0) < 80) return;
    const num = (v, max) => (Number.isFinite(+v) && Math.abs(+v) <= max ? Math.round(+v * 100) / 100 : null);
    const x = num(msg.p?.[0], MAP_LIMIT), z = num(msg.p?.[1], MAP_LIMIT), f = num(msg.f, 100), h = num(msg.h, 100);
    const st = Number(msg.s), g = Number(msg.g);
    if (!Array.isArray(msg.p) || x === null || z === null || f === null || h === null) return;
    if (!Number.isInteger(st) || st < 0 || st >= KEEPER_STATES.length || !Number.isInteger(g) || g < 0 || g > 255) return;
    const k = { t: 'kp', p: [x, z], f, h, s: st, g };
    if (Array.isArray(msg.v) && msg.v.length === 3) {
      const v = [num(msg.v[0], MAP_LIMIT), num(msg.v[1], MAP_LIMIT), num(msg.v[2], 100)];
      if (v.every((n) => n !== null)) k.v = v;
    }
    if (Number.isInteger(msg.c) && this.players.has(msg.c)) k.c = msg.c;
    if (Array.isArray(msg.u)) {
      const u = msg.u.slice(0, 8).filter((e) => Array.isArray(e) && this.players.has(e[0]) && Number.isFinite(+e[1]))
        .map(([id, sus]) => [id, Math.round(Math.max(0, Math.min(1, +sus)) * 100) / 100]);
      if (u.length) k.u = u;
    }
    // the last thing he said (each game shows and speaks it), and how far into his prayers he is
    if (Array.isArray(msg.l) && Number.isInteger(msg.l[0]) && msg.l[0] >= 0 && msg.l[0] < 1e7 && Number.isInteger(msg.l[1]) && msg.l[1] >= 0 && msg.l[1] < KEEPER_LINES_MAX) k.l = [msg.l[0], msg.l[1]];
    const w = num(msg.w, 900);
    if (w !== null && w >= 0) k.w = w;
    const y = num(msg.y, 3); // (how high he is, climbing a fence)
    if (y !== null && y > 0) k.y = Math.min(2.5, y);
    // he walks and runs: a jump further than that (the host's game moving him by hand) means no catch for a moment,
    // so a host can't drop him next to someone and catch them on the spot
    const was = this.keeper;
    if (was && t - this.keeperAt < 5000) {
      const dt = Math.max(0.1, (t - this.keeperAt) / 1000);
      if (Math.hypot(x - was.p[0], z - was.p[1]) > KEEPER_JUMP * dt + 2) this.keeperJumpAt = t;
    } else this.keeperJumpAt = t; // (just turned up: give him a moment)
    p.keeperAt = t;
    this.keeper = k;
    this.keeperAt = t;
    this.broadcast(k, p.id);
  }

  /** The keeper (the host's game) caught someone: only if they really are next to him. */
  onCaught(p, msg) {
    if (p.id !== this.hostId || !this.keeper) return;
    const target = this.players.get(msg.id), t = this.now();
    if (!target || !target.conn || !target.p || target.id === p.id || t - (target.caughtAt || 0) < 3000) return;
    // only at night, while he's chasing that very player, and not straight after he jumped there
    if (!parkShutAt(this.parkClock()) || this.keeper.s !== KEEPER_CHASE || this.keeper.c !== target.id) return;
    if (t - (this.keeperJumpAt ?? -Infinity) < KEEPER_JUMP_COOL) return;
    const [kx, kz] = this.keeper.p;
    if (Math.hypot(target.p[0] - kx, target.p[2] - kz) > KEEPER_REACH) return;
    target.caughtAt = t;
    target.warpUntil = t + 5000; // (their game walks them out of the park: that move is allowed, like a game's)
    this.send(target.conn, { t: 'kc' });
  }

  /**
   * A showdown with the keeper (src/game/Showdown.js), fought in the caught player's game: { a: 'start' }
   * just after he caught them (kc; the host, whose game runs him, can be caught by him too), then
   * { a: 'end', won }. Passed on to everyone; won, he's out for the night (late joiners: welcome.down).
   */
  onShowdown(p, msg) {
    const t = this.now();
    if (msg.a === 'start') {
      if (p.fightAt || (p.id !== this.hostId && (!p.caughtAt || t - p.caughtAt > 4000))) return;
      // only at night with him about (the host's own catch has no kc, but his game says he's chasing or fighting)
      if (!parkShutAt(this.parkClock()) || this.keeperDownTonight()) return;
      if (p.id === this.hostId && !p.caughtAt && ![KEEPER_CHASE, KEEPER_FIGHT].includes(this.keeper?.s)) return;
      p.fightAt = t;
      // timed from when their fight could first have begun: when we told them he'd caught them (kc: their game
      // starts it then), so a start held up by a slow link or a busy server doesn't eat their first hits. The host's
      // own catch has no kc: from now, but the first few hits in the intro window (a lag burst) still count.
      const from = p.caughtAt && t - p.caughtAt <= 4000 ? p.caughtAt : t;
      p.fight = { at: p.p, from, early: from === t ? 5 : 0, dmg: 0, hits: 0, minMs: 0 }; // (the hits their game says landed: a win needs enough of them)
      this.broadcast({ t: 'sd', a: 'start', id: p.id }, p.id);
    } else if (msg.a === 'hit') {
      // a punch or kick that landed on him, in their game: counted only after the intro and in the ring
      const f = p.fight, kind = msg.k === 'kick' || msg.k === 'punch' ? msg.k : null;
      if (!p.fightAt || !f || !kind || f.hits >= 200) return;
      if (t - f.from < SHOWDOWN.INTRO * 1000 * 0.8 && !(f.early-- > 0)) return;
      if (f.at && p.p && Math.hypot(p.p[0] - f.at[0], p.p[2] - f.at[2]) > SHOWDOWN.RING + 4) return;
      f.hits++;
      f.dmg += hitOnHim(kind, msg.b === 1);
      f.minMs += STRIKES[kind].cooldown * 1000;
    } else if (msg.a === 'end') {
      if (!p.fightAt) return;
      // won: no sooner than the hits they landed could have been thrown (each strike's cooldown, with lag slack),
      // and only with enough of them to floor him (SHOWDOWN.HIM)
      const f = p.fight || { from: p.fightAt, dmg: 0, minMs: 0 };
      const won = msg.won === true && parkShutAt(this.parkClock()) && f.dmg >= SHOWDOWN.HIM
        && t - f.from >= Math.max(FIGHT_MIN_MS, SHOWDOWN.INTRO * 1000 + f.minMs * 0.7);
      p.fight = null;
      p.fightAt = 0;
      if (won) { this.keeperDown = nightOf(this.parkClock()); p.wins++; }
      else p.warpUntil = t + 5000; // (knocked out: their game puts them outside the park)
      this.broadcast({ t: 'sd', a: 'end', id: p.id, won }, p.id);
    }
  }

  /** Someone beat the keeper tonight (and it's still night): the park's open. */
  keeperDownTonight() {
    const m = this.parkClock();
    return this.keeperDown != null && this.keeperDown === nightOf(m) && parkShutAt(m);
  }

  /**
   * A kick or punch on foot (src/game/Brawl.js): { a: 'k' | 'p', to?: player id it hit }. Passed on
   * to everyone else so they see it; `to` only when that player is really next to the one striking.
   * At most 4 a second each.
   */
  onAct(p, msg) {
    if (msg.a !== 'k' && msg.a !== 'p') return;
    const t = this.now();
    p.actAt = p.actAt.filter((k) => t - k < 1000);
    if (p.actAt.length >= 4) return;
    p.actAt.push(t);
    const out = { t: 'act', id: p.id, a: msg.a };
    const to = this.players.get(Number(msg.to));
    if (to && to !== p && !to.away && to.p && p.p && Math.hypot(to.p[0] - p.p[0], to.p[2] - p.p[2]) <= ACT_REACH) out.to = to.id;
    this.broadcast(out, p.id);
  }

  onSay(p, msg) {
    const t = this.now();
    if (t - p.sayAt < 700) return;
    const text = cleanText(msg.text, 140);
    if (!text) return;
    p.sayAt = t;
    this.broadcast({ t: 'say', id: p.id, text });
  }

  onGate(p, msg) {
    const i = Number(msg.i);
    if (!Number.isInteger(i) || i < 0 || i > 63) return;
    const t = this.now();
    if (t - (p.gateAt || 0) < 250) return;
    p.gateAt = t;
    this.broadcast({ t: 'gate', i, open: !!msg.open }, p.id);
  }

  /** Shared play-equipment state (see-saw, roundabout): passed on to everyone else, ≤ 8/s per player. */
  onPlay(p, msg) {
    if (typeof msg.id !== 'string' || !PLAY_ID.test(msg.id)) return;
    const s = cleanNums(msg.s, 4, 1000);
    if (!s) return;
    const t = this.now();
    if (t - (p.playAt || 0) < 120) return;
    p.playAt = t;
    this.broadcast({ t: 'play', id: msg.id, s }, p.id);
  }

  onCharacter(p, msg) {
    const character = cleanCharacter(msg.character);
    if (!character || character === p.character) return;
    p.character = character;
    this.broadcast({ t: 'ch', id: p.id, character }, p.id);
  }

  /**
   * Their game saved its progress. Records, stars, crows… count as far as the server saw them earned
   * (fairplay.js witnessed). Money is the server's own: what it saw them earn (onJob), less what they've
   * said they spent since they joined (fairplay.js onlineMoney). What their game says they've earned is ignored.
   */
  onSave(p, msg) {
    const t = this.now();
    const before = JSON.stringify([recordsOf(p.profile?.progress), p.profile?.equipped || []]);
    const said = msg.progress && typeof msg.progress === 'object' && !Array.isArray(msg.progress) ? msg.progress : {};
    const money = onlineMoney(p.profile?.progress, said.moneySpent, p.spentMark);
    p.spentMark = money.mark;
    const { moneyEarned: _e, moneySpent: _s, ...rest } = said;
    // (the money first: sanitiseProfile keeps only the first 64 keys; none at all till there's some)
    const progress = money.moneyEarned || money.moneySpent || 'moneyEarned' in (p.profile?.progress || {})
      ? { moneyEarned: money.moneyEarned, moneySpent: money.moneySpent, ...rest } : rest;
    p.profile = fairProfile({ progress, equipped: msg.equipped }, p.profile?.progress, t,
      { base: p.base, seen: p.seen, minutes: (t - p.joinedAt) / 60000, wins: p.wins });
    p.profile.name = p.name;
    p.profile.character = p.character;
    p.dirty = true;
    this.persist(p, false);
    // new records or a different hat: tell the others (friends leaderboard, cosmetics)
    const rec = recordsOf(p.profile.progress), eq = p.profile.equipped;
    if (JSON.stringify([rec, eq]) !== before) this.broadcast({ t: 'rec', id: p.id, rec, eq }, p.id);
  }

  /**
   * A job (src/game/jobs), as their game does it: { a: 'start', k, from, at } at the counter, { a: 'do', i }
   * for each stop, { a: 'done', q } at the end, { a: 'end' } to pack it in. The server pays what it saw
   * done, by the job's own rules (server/jobs.js), straight into the money it keeps for them, and tells
   * them ({ t: 'job', a: 'paid', n, earned }). Anything it didn't see is just not paid.
   */
  onJob(p, msg) {
    const t = this.now();
    if (msg.a === 'start') {
      if (t - p.jobAt < JOB_SLACK.every) return;
      p.jobAt = t;
      p.job = startJob(msg, { space: p.space, door: p.door, now: t });
    } else if (msg.a === 'do' && p.job) {
      this.pay(p, deliver(p.job, msg.i, t));
    } else if (msg.a === 'done' && p.job) {
      this.pay(p, finish(p.job, msg.q === 1 || msg.q === true, t));
      p.job = null;
    } else if (msg.a === 'end') {
      p.job = null;
    }
  }

  /** Wages the server saw earned: into the money it keeps for them (and saved, like any progress). */
  pay(p, n) {
    if (!(n > 0)) return;
    const progress = p.profile.progress;
    progress.moneyEarned = (Number.isFinite(progress.moneyEarned) && progress.moneyEarned > 0 ? Math.round(progress.moneyEarned) : 0) + n;
    if (!Number.isFinite(progress.moneySpent)) progress.moneySpent = 0;
    p.dirty = true;
    this.persist(p, false);
    this.send(p.conn, { t: 'job', a: 'paid', n, earned: progress.moneyEarned });
  }

  /** Writes the profile at most every 20 s (storage writes are limited on the free tier), and on leaving. */
  persist(p, force) {
    if (!(p.account ? this.accounts : this.profiles) || !p.dirty) return;
    const t = this.now();
    if (!force && t - p.savedAt < 20000) {
      if (!p.saveTimer) p.saveTimer = this.timers.setTimeout(() => { p.saveTimer = null; this.persist(p, true); }, 20000 - (t - p.savedAt));
      return;
    }
    this.timers.clearTimeout(p.saveTimer);
    p.saveTimer = null;
    p.dirty = false;
    p.savedAt = t;
    const saving = p.account
      ? this.accounts.save(p.account.id, { progress: p.profile.progress, equipped: p.profile.equipped })
      : this.profiles.save(p.token, p.profile);
    Promise.resolve(saving).catch((err) => this.log('profile save failed', err));
  }

  /* --------------------------------------------------------------- output */

  send(conn, msg) {
    if (!conn) return;
    try { conn.send(JSON.stringify(msg)); } catch { /* closed */ }
  }

  broadcast(msg, exceptId = null) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.id === exceptId || !p.conn) continue;
      try { p.conn.send(s); } catch { /* closed */ }
    }
  }
}

/**
 * A profile cleaned (sanitiseProfile) and made believable (server/fairplay.js): no money, records,
 * stars or cosmetics nobody could have earned. `before`: the progress we last kept for them.
 */
export function fairProfile(raw, before, now, evidence = null) {
  const out = sanitiseProfile(raw);
  out.progress = fairProgress(out.progress, { now, before });
  if (evidence) out.progress = witnessed(out.progress, { now, before, ...evidence }); // (online: only what was seen earned)
  out.equipped = fairEquipped(out.equipped, out.progress);
  return out;
}

/** Only small, plain data is kept: numbers/strings/booleans in `progress`, item ids in `equipped`. */
export function sanitiseProfile(raw) {
  const out = { progress: {}, equipped: [] };
  if (!raw || typeof raw !== 'object') return out;
  if (raw.progress && typeof raw.progress === 'object') {
    for (const [k, v] of Object.entries(raw.progress).slice(0, 64)) {
      if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') out.progress[k] = v;
      else if (typeof v === 'string') out.progress[k] = v.slice(0, 80);
    }
  }
  if (Array.isArray(raw.equipped)) out.equipped = raw.equipped.filter((s) => typeof s === 'string' && /^[a-z0-9_-]{1,32}$/.test(s)).slice(0, 8);
  if (typeof raw.name === 'string') out.name = raw.name.slice(0, 16);
  if (typeof raw.character === 'string') out.character = raw.character.slice(0, 32);
  return out;
}

function randomToken() {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
