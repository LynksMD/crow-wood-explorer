import {
  PROTOCOL_VERSION, MAX_PLAYERS, GRACE_MS, MAX_MSG_BYTES, MODE_SPEED,
  cleanName, cleanCharacter, cleanPos, cleanVec,
} from '../shared/protocol.js';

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
export class Room {
  /**
   * @param {string} code
   * @param {{ profiles?: { load(token):Promise<object|null>, save(token, data):Promise<void> },
   *           now?: () => number, timers?: { setTimeout, clearTimeout }, log?: Function, onEmpty?: Function }} opts
   */
  constructor(code, { profiles = null, now = () => Date.now(), timers = globalThis, log = () => {}, onEmpty = () => {} } = {}) {
    this.code = code;
    this.profiles = profiles;
    this.now = now;
    this.timers = timers;
    this.log = log;
    this.onEmpty = onEmpty;
    this.players = new Map(); // id → player
    this.conns = new Map(); // conn → { player, bucket, last }
    this.nextId = 1;
    this.hostId = null;
  }

  get size() {
    return this.players.size;
  }

  /* ------------------------------------------------------------ connections */

  connect(conn) {
    const c = { player: null, tokens: 40, last: this.now(), strikes: 0 };
    this.conns.set(conn, c);
    c.helloTimer = this.timers.setTimeout(() => {
      if (!c.player) this.drop(conn, 4000, 'no hello');
    }, 10000);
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
      case 'kick': return this.onKick(p, msg);
      case 'ball': return this.onBall(p, msg);
      case 'say': return this.onSay(p, msg);
      case 'save': return this.onSave(p, msg);
      case 'ch': return this.onCharacter(p, msg);
      case 'gate': return this.onGate(p, msg);
      default: return undefined;
    }
  }

  async hello(conn, c, msg) {
    if (c.player || c.joining) return;
    const name = cleanName(msg.name) || 'Player';
    const character = cleanCharacter(msg.character) || 'explorer';
    const token = typeof msg.token === 'string' && /^[a-f0-9]{32}$/.test(msg.token) ? msg.token : randomToken();

    // Coming back (dropped connection, reload, second tab): same slot, same id.
    const existing = [...this.players.values()].find((p) => p.token === token);
    if (existing) {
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
      existing.name = name;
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
    let profile = null;
    try { profile = this.profiles ? await this.profiles.load(token) : null; } catch (err) { this.log('profile load failed', err); }
    c.joining = false;
    if (!this.conns.has(conn)) return; // left while we were loading
    if (this.players.size >= MAX_PLAYERS) {
      this.send(conn, { t: 'full', max: MAX_PLAYERS });
      return this.drop(conn, 4003, 'lobby full');
    }
    const p = {
      id: this.nextId++, token, name, character, conn, away: false,
      p: null, f: 0, s: 0, m: 'walk', at: 0, travelAt: -Infinity, kickAt: [], ballAt: 0, sayAt: 0,
      profile: sanitiseProfile(profile), dirty: false, savedAt: 0, graceTimer: null,
    };
    this.players.set(p.id, p);
    c.player = p;
    if (this.hostId === null) this.hostId = p.id;
    this.send(conn, this.welcome(p));
    this.broadcast({ t: 'join', player: this.summary(p) }, p.id);
    this.log(`[${this.code}] ${name} joined (${this.players.size}/${MAX_PLAYERS})`);
  }

  welcome(p) {
    return {
      t: 'welcome', v: PROTOCOL_VERSION, id: p.id, token: p.token, code: this.code, max: MAX_PLAYERS, host: this.hostId,
      players: [...this.players.values()].filter((o) => o.id !== p.id).map((o) => this.summary(o)),
      profile: p.profile, you: p.p,
    };
  }

  summary(p) {
    return { id: p.id, name: p.name, character: p.character, p: p.p, f: p.f, s: p.s, m: p.m, away: p.away };
  }

  remove(p, why) {
    if (!this.players.has(p.id)) return;
    this.players.delete(p.id);
    this.persist(p, true);
    this.broadcast({ t: 'leave', id: p.id, why });
    if (this.hostId === p.id) this.pickHost();
    this.log(`[${this.code}] ${p.name} left (${why})`);
    if (this.players.size === 0) this.onEmpty();
  }

  /** The ball host: the longest-present connected player. */
  pickHost() {
    const next = [...this.players.values()].filter((p) => !p.away).sort((a, b) => a.id - b.id)[0];
    this.hostId = next ? next.id : null;
    if (next) this.broadcast({ t: 'host', id: next.id });
  }

  /* ------------------------------------------------------------- messages */

  onState(p, msg) {
    const pos = cleanPos(msg.p);
    if (!pos) return;
    const mode = msg.m === 'car' ? 'car' : 'walk';
    const t = this.now();
    if (p.p) {
      const dt = Math.max(0.05, (t - p.at) / 1000);
      const allowed = MODE_SPEED[mode] * dt + 1.5;
      const d = Math.hypot(pos[0] - p.p[0], pos[2] - p.p[2]);
      if (d > allowed) {
        // not believable: put them back where we last saw them
        this.send(p.conn, { t: 'fix', p: p.p });
        return;
      }
    }
    p.p = pos;
    p.f = Number.isFinite(+msg.f) ? Math.round(+msg.f * 1000) / 1000 : 0;
    p.s = Number.isFinite(+msg.s) ? Math.max(0, Math.min(60, Math.round(+msg.s * 10) / 10)) : 0;
    p.m = mode;
    p.at = t;
    this.broadcast({ t: 'pl', id: p.id, p: p.p, f: p.f, s: p.s, m: p.m }, p.id);
  }

  onTravel(p, msg) {
    const pos = cleanPos(msg.p);
    const t = this.now();
    if (!pos) return;
    if (t - p.travelAt < 3000) {
      if (p.p) this.send(p.conn, { t: 'fix', p: p.p });
      return;
    }
    p.travelAt = t;
    p.p = pos;
    p.at = t;
    this.broadcast({ t: 'pl', id: p.id, p: p.p, f: p.f, s: 0, m: p.m, tp: 1 }, p.id);
  }

  onKick(p, msg) {
    const t = this.now();
    p.kickAt = p.kickAt.filter((k) => t - k < 1000);
    if (p.kickAt.length >= 4) return;
    p.kickAt.push(t);
    const host = this.players.get(this.hostId);
    if (!host || !host.conn || host.id === p.id) return;
    if (msg.reset) return this.send(host.conn, { t: 'kick', id: p.id, reset: 1 });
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
    this.broadcast({ t: 'ball', p: pos, v }, p.id);
  }

  onSay(p, msg) {
    const t = this.now();
    if (t - p.sayAt < 700) return;
    const text = String(msg.text || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 140);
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

  onCharacter(p, msg) {
    const character = cleanCharacter(msg.character);
    if (!character || character === p.character) return;
    p.character = character;
    this.broadcast({ t: 'ch', id: p.id, character }, p.id);
  }

  onSave(p, msg) {
    p.profile = sanitiseProfile({ progress: msg.progress, equipped: msg.equipped });
    p.profile.name = p.name;
    p.profile.character = p.character;
    p.dirty = true;
    this.persist(p, false);
  }

  /** Writes the profile at most every 20 s (storage writes are limited on the free tier), and on leaving. */
  persist(p, force) {
    if (!this.profiles || !p.dirty) return;
    const t = this.now();
    if (!force && t - p.savedAt < 20000) {
      if (!p.saveTimer) p.saveTimer = this.timers.setTimeout(() => { p.saveTimer = null; this.persist(p, true); }, 20000 - (t - p.savedAt));
      return;
    }
    this.timers.clearTimeout(p.saveTimer);
    p.saveTimer = null;
    p.dirty = false;
    p.savedAt = t;
    Promise.resolve(this.profiles.save(p.token, p.profile)).catch((err) => this.log('profile save failed', err));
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

/** Only small, plain data is kept: numbers/strings/booleans in `progress`, item ids in `equipped`. */
export function sanitiseProfile(raw) {
  const out = { progress: {}, equipped: [] };
  if (!raw || typeof raw !== 'object') return out;
  if (raw.progress && typeof raw.progress === 'object') {
    for (const [k, v] of Object.entries(raw.progress).slice(0, 40)) {
      if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(k)) continue;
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
