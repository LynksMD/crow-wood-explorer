import { cleanCharacter, cleanName } from '../shared/protocol.js';
import { mergeValue } from '../src/game/challenges.js';
import { RECORD_CEILING } from './fairplay.js';
import { fairProfile } from './room.js';

/**
 * Player accounts: username + password, sessions in an HttpOnly cookie, one synced save per account.
 * See docs/accounts.md (and the shared contract the client is built against).
 *
 * Runs in two places, like room.js:
 *  - the `Accounts` Durable Object (server/worker.js) with SqlStore on the DO's SQLite storage;
 *  - the local dev server (server/dev.mjs) and the tests with MemoryStore.
 * It only uses web-standard globals (Request, Response, crypto.subtle, TextEncoder), so `node --test` runs it.
 *
 * Everything that reads then writes (a username check then the insert, a rev check then the save) does
 * both with no `await` in between, so two requests can't interleave there even in a Durable Object.
 */

/* ------------------------------------------------------------------ limits */

export const PBKDF2_ITERATIONS = 100000; // the most Workers' WebCrypto allows
export const SESSION_MS = 30 * 86400000; // 30 days, sliding
export const SESSION_REFRESH_MS = 86400000; // the expiry moves on at most once a day
export const BODY_MAX = 64 * 1024;
export const SAVE_MAX = 48 * 1024;
export const COOKIE = 'cw_session';
const SECTION_MAX = { story: 24 * 1024, friends: 16 * 1024 };

/** Token buckets: cap tokens, one back every `every` ms. */
export const LIMITS = {
  signupIp: { cap: 5, every: 12 * 60000 }, // 5 an hour per IP
  // Failed logins/recoveries. Per username AND address: 10 per 15 min, so one attacker locks only themselves out,
  // not the account's owner (who signs in from another address). Per username from everywhere: 100 per 15 min, a
  // backstop against guessing spread over many addresses (only then does the owner have to wait too).
  failUserIp: { cap: 10, every: 90000 },
  failUser: { cap: 100, every: 9000 },
  authIp: { cap: 30, every: 30000 }, // 30 login/recovery attempts per 15 min per IP
  save: { cap: 3, every: 5000 }, // PUT /api/save: 1 per 5 s, bursts of 3
};

/* ------------------------------------------------------- usernames, passwords */

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,16}$/;

// (The characters' names aren't reserved: the friends they're drawn from can take them as usernames, Paddy 2026-12-16.
// Lobbies show your username; without an account you're "Guest 1", "Guest 2"…, which is why "guest" stays reserved.)
const RESERVED = ['admin', 'administrator', 'mod', 'moderator', 'system', 'server', 'keeper', 'support', 'root', 'null', 'undefined',
  'staff', 'owner', 'official', 'crowwood', 'guest', 'player', 'anonymous', 'yusuf'];
// refused anywhere inside a name (after lookalikes are folded: see skeleton)
const BAD_ANYWHERE = ['fuck', 'shit', 'cunt', 'nigg', 'nlgg', 'wank', 'twat', 'whore', 'retard', 'bitch', 'bastard', 'nazi', 'hitler',
  'faggot', 'tranny', 'kike', 'slut', 'rapist', 'paedo', 'pedo', 'molest', 'porn', 'penis', 'vagina', 'dildo', 'jizz', 'spastic'];
// refused as the whole name (with or without numbers after): these are inside ordinary words too
const BAD_WHOLE = ['cock', 'dick', 'rape', 'coon', 'fag', 'piss', 'spaz', 'chink', 'dyke', 'paki', 'cum', 'sex', 'anal', 'tits', 'arse',
  'ass', 'asshole', 'arsehole', 'prick', 'knob', 'bellend', 'nonce', 'gay', 'homo', 'kys'];

/**
 * A name folded so lookalikes collide: case, 0/o, 1/i/l, 3/e, 4/a, 5/s, 7/t, 8/b and underscores.
 * Two accounts can't share a skeleton, so "b0bby" can't pass for "bobby".
 */
export function skeleton(name) {
  return String(name).toLowerCase().replace(/_/g, '')
    .replace(/0/g, 'o').replace(/[1i]/g, 'l').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/8/g, 'b');
}
const RESERVED_SK = new Set(RESERVED.map(skeleton));
const BAD_ANYWHERE_SK = BAD_ANYWHERE.map(skeleton);
const BAD_WHOLE_SK = new Set(BAD_WHOLE.map(skeleton));

/** { lower, skeleton } for an allowed username, or { error } (a human message). */
export function checkUsername(name) {
  if (typeof name !== 'string' || !USERNAME_RE.test(name)) return { error: 'Usernames are 3–16 letters, numbers or underscores.' };
  const sk = skeleton(name);
  const bare = skeleton(name.replace(/[0-9_]+$/, '')); // (digits off the end first: "dick12" is "dick")
  if (RESERVED_SK.has(sk) || RESERVED_SK.has(bare)) return { error: 'That name is reserved.' };
  if (BAD_WHOLE_SK.has(sk) || BAD_WHOLE_SK.has(bare) || BAD_ANYWHERE_SK.some((w) => sk.includes(w))) return { error: 'Please pick a different name.' };
  return { lower: name.toLowerCase(), skeleton: sk };
}

/** The most common passwords (from the public breach top-100 lists); compared case-insensitively. */
export const COMMON_PASSWORDS = new Set(`123456 password 12345678 qwerty 123456789 12345 1234 111111 1234567 dragon 123123 baseball abc123 football
monkey letmein 696969 shadow master 666666 qwertyuiop 123321 mustang 1234567890 michael 654321 superman 1qaz2wsx 7777777 121212 000000
qazwsx 123qwe killer trustno1 jordan jennifer zxcvbnm asdfgh hunter buster soccer harley batman andrew tigger sunshine iloveyou 2000
charlie robert thomas hockey ranger daniel starwars klaster 112233 george computer michelle jessica pepper 1111 zxcvbn 555555 11111111
131313 freedom 777777 pass maggie 159753 aaaaaa ginger princess joshua cheese amanda summer love ashley nicole chelsea biteme matthew
access yankees 987654321 dallas austin thunder taylor matrix minecraft password1 password123 qwerty123 iloveyou1 welcome welcome1
admin123 liverpool arsenal manutd everton football1 passw0rd p@ssw0rd 11111111 00000000 abcd1234 qwertyui 1q2w3e4r 1q2w3e4r5t
asdfghjkl zaq12wsx letmein1 monkey123 sunshine1 princess1 dragon123 baseball1 trustno1 changeme secret123 12341234 abcdefgh
aa123456 qweasdzxc 88888888 12121212 87654321 iloveyou2 crowwood widnes12 widnes123`.split(/\s+/).filter(Boolean));

/** null when the password is allowed, else a human message. */
export function checkPassword(password, username = '') {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) return 'Passwords are 8–128 characters.';
  if (username && password.toLowerCase() === String(username).toLowerCase()) return 'Your password can’t be your username.';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'That password is too common. Pick another.';
  return null;
}

/* ------------------------------------------------------------------ crypto */

const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (bytes) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function sha256b64(text) {
  return b64(new Uint8Array(await subtle().digest('SHA-256', enc.encode(text))));
}

/** Equal-length byte arrays compared without an early exit. */
export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await subtle().importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

/** `pbkdf2$<iterations>$<saltB64>$<hashB64>` */
export async function hashPassword(password, iterations = PBKDF2_ITERATIONS) {
  const salt = randomBytes(16);
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await pbkdf2(password, salt, iterations))}`;
}

export async function verifyPassword(password, stored) {
  const m = /^pbkdf2\$(\d{1,6})\$([A-Za-z0-9+/=]{16,32})\$([A-Za-z0-9+/=]{40,64})$/.exec(String(stored));
  if (!m || typeof password !== 'string') return false;
  const iterations = Number(m[1]);
  if (iterations < 1000 || iterations > PBKDF2_ITERATIONS) return false;
  return timingSafeEqual(await pbkdf2(password, unb64(m[2]), iterations), unb64(m[3]));
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32: no 0/O/1/I
export function newRecoveryCode() {
  const s = [...randomBytes(16)].map((b) => RECOVERY_ALPHABET[b & 31]).join('');
  return s.match(/.{4}/g).join('-');
}
/** The 16 code characters (upper case, no dashes or spaces), or null. */
export function canonicalRecovery(code) {
  if (typeof code !== 'string' || code.length > 64) return null;
  const s = code.toUpperCase().replace(/[\s-]/g, '');
  return s.length === 16 && [...s].every((c) => RECOVERY_ALPHABET.includes(c)) ? s : null;
}

/* ------------------------------------------------------------------ saves */

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const KEY_RE = /^[A-Za-z0-9_.:|-]{1,64}$/;

/** Plain JSON only (no prototype keys), within depth/width/length limits; anything else is dropped. */
export function cleanJson(v, depth = 0) {
  if (typeof v === 'string') return v.slice(0, 500);
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean' || v === null) return v;
  if (depth >= 6) return undefined;
  if (Array.isArray(v)) return v.slice(0, 500).map((x) => cleanJson(x, depth + 1)).filter((x) => x !== undefined);
  if (plain(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v).slice(0, 200)) {
      if (BAD_KEYS.has(k) || !KEY_RE.test(k)) continue;
      const c = cleanJson(x, depth + 1);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  return undefined;
}

/** Only { progress, equipped }, as Profile.data is (fairProfile also keeps name/character, which live elsewhere here). */
const profileOnly = (p) => ({ progress: p.progress, equipped: p.equipped });

/**
 * The save as the server keeps it, or null when it can't be (not an object, or too big).
 * `before`: the stored save data (for fair play: money spent never goes down), `minutes` since it was stored.
 */
export function sanitiseSave(raw, { before = null, minutes = 0, now = Date.now() } = {}) {
  if (!plain(raw)) return null;
  const out = { v: 1 };
  const beforeProgress = before?.profile?.progress || null;
  const prof = plain(raw.profile) ? { ...raw.profile } : {};
  prof.progress = plain(prof.progress) ? { ...prof.progress } : {};
  // leaving the money out doesn't reset what's been spent
  for (const k of ['moneySpent', 'moneyEarned']) {
    if (beforeProgress && k in beforeProgress && !(k in prof.progress)) prof.progress[k] = beforeProgress[k];
  }
  out.profile = profileOnly(fairProfile(prof, beforeProgress, minutes, now));
  const character = cleanCharacter(raw.character);
  if (character) out.character = character;
  const name = typeof raw.name === 'string' ? cleanName(raw.name) : null;
  if (name) out.name = name;
  for (const k of ['story', 'friends']) {
    if (!(k in raw)) continue;
    const c = cleanJson(raw[k]);
    if (c === undefined || c === null || typeof c !== 'object') continue;
    if (JSON.stringify(c).length > SECTION_MAX[k]) return null;
    out[k] = c;
  }
  if (plain(raw.records)) {
    const rec = {};
    for (const [k, v] of Object.entries(raw.records).slice(0, 32)) {
      if (BAD_KEYS.has(k) || !/^[A-Za-z0-9_]{1,40}$/.test(k)) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > (RECORD_CEILING[k] ?? 1e7)) continue;
      rec[k] = v;
    }
    out.records = rec;
  }
  if (JSON.stringify(out).length > SAVE_MAX) return null;
  return out;
}

/* ------------------------------------------------------------------ stores */

/**
 * Store interface (synchronous on purpose: see the note at the top):
 *   user(id) · userByLower(lower) · userBySkeleton(sk) · addUser(u) · setPass(id, pass) · setRecovery(id, hash) · deleteUser(id)
 *   session(hash) · sessionsOf(userId) · addSession(s) · touchSession(hash, lastSeen, expires) · deleteSession(hash) · deleteSessionsOf(userId)
 *   save(userId) → { rev, data, updatedAt } | null · putSave(userId, save)
 *   verified(userId) → { progress, equipped } | null · putVerified(userId, profile, updatedAt)   (server-only: lobby saves)
 *   rate(key) → { tokens, at } | null · putRate(key, tokens, at) · prune(now)
 * Users: { id, username, lower, skeleton, pass, recovery, createdAt }; sessions: { hash, userId, created, lastSeen, expires }.
 */

/** In memory (tests, dev server). `onChange(snapshot)` after each write, for the dev server's file. */
export class MemoryStore {
  constructor({ snapshot = null, onChange = () => {} } = {}) {
    this.users = new Map(snapshot?.users?.map((u) => [u.id, u]) || []);
    this.sessions = new Map(snapshot?.sessions?.map((s) => [s.hash, s]) || []);
    this.saves = new Map(snapshot?.saves?.map((s) => [s.userId, s]) || []);
    this.rates = new Map(snapshot?.rates?.map((r) => [r.key, r]) || []);
    this.verifieds = new Map(snapshot?.verified?.map((v) => [v.userId, v]) || []);
    this.onChange = onChange;
  }
  snapshot() {
    return {
      users: [...this.users.values()], sessions: [...this.sessions.values()], saves: [...this.saves.values()],
      rates: [...this.rates.values()], verified: [...this.verifieds.values()],
    };
  }
  changed() { this.onChange(this.snapshot()); }
  // (copies out, as a database would give: a caller's snapshot mustn't change under it)
  user(id) { const u = this.users.get(id); return u ? { ...u } : null; }
  userByLower(lower) { for (const u of this.users.values()) if (u.lower === lower) return { ...u }; return null; }
  userBySkeleton(sk) { for (const u of this.users.values()) if (u.skeleton === sk) return { ...u }; return null; }
  addUser(u) {
    if (this.userByLower(u.lower) || this.userBySkeleton(u.skeleton)) throw new Error('UNIQUE constraint failed');
    this.users.set(u.id, { ...u });
    this.changed();
  }
  setPass(id, pass) { const u = this.users.get(id); if (u) { u.pass = pass; this.changed(); } }
  setRecovery(id, hash) { const u = this.users.get(id); if (u) { u.recovery = hash; this.changed(); } }
  deleteUser(id) {
    this.users.delete(id);
    this.saves.delete(id);
    this.verifieds.delete(id);
    for (const [h, s] of this.sessions) if (s.userId === id) this.sessions.delete(h);
    this.changed();
  }
  session(hash) { const s = this.sessions.get(hash); return s ? { ...s } : null; }
  sessionsOf(userId) { return [...this.sessions.values()].filter((s) => s.userId === userId).map((s) => ({ ...s })); }
  addSession(s) { this.sessions.set(s.hash, { ...s }); this.changed(); }
  touchSession(hash, lastSeen, expires) { const s = this.sessions.get(hash); if (s) { s.lastSeen = lastSeen; s.expires = expires; this.changed(); } }
  deleteSession(hash) { this.sessions.delete(hash); this.changed(); }
  deleteSessionsOf(userId) { for (const [h, s] of this.sessions) if (s.userId === userId) this.sessions.delete(h); this.changed(); }
  save(userId) { const s = this.saves.get(userId); return s ? { rev: s.rev, data: structuredClone(s.data), updatedAt: s.updatedAt } : null; }
  putSave(userId, save) { this.saves.set(userId, { userId, rev: save.rev, data: structuredClone(save.data), updatedAt: save.updatedAt }); this.changed(); }
  verified(userId) { const v = this.verifieds.get(userId); return v ? structuredClone(v.profile) : null; }
  putVerified(userId, profile, updatedAt) { this.verifieds.set(userId, { userId, profile: structuredClone(profile), updatedAt }); this.changed(); }
  rate(key) { const r = this.rates.get(key); return r ? { ...r } : null; }
  putRate(key, tokens, at) { this.rates.set(key, { key, tokens, at }); }
  prune(now) {
    for (const [h, s] of this.sessions) if (s.expires <= now) this.sessions.delete(h);
    for (const [k, r] of this.rates) if (r.at < now - 86400000) this.rates.delete(k);
    this.changed();
  }
}

/** On a Durable Object's SQLite storage (ctx.storage.sql), or anything with the same exec(query, ...binds). */
export class SqlStore {
  constructor(sql) {
    this.sql = sql;
    for (const q of [
      `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL, lower TEXT NOT NULL UNIQUE,
        skeleton TEXT NOT NULL UNIQUE, pass TEXT NOT NULL, recovery TEXT NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created INTEGER NOT NULL,
        last_seen INTEGER NOT NULL, expires INTEGER NOT NULL)`,
      'CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)',
      'CREATE TABLE IF NOT EXISTS saves (user_id TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL)',
      'CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, tokens REAL NOT NULL, at INTEGER NOT NULL)',
      // progress the server saw earned in lobbies: written only by lobby saves, never by the client
      'CREATE TABLE IF NOT EXISTS verified (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)',
    ]) sql.exec(q);
  }
  rows(q, ...b) { return [...this.sql.exec(q, ...b).toArray()]; }
  one(q, ...b) { return this.rows(q, ...b)[0] ?? null; }
  static user(r) {
    return r && { id: r.id, username: r.username, lower: r.lower, skeleton: r.skeleton, pass: r.pass, recovery: r.recovery, createdAt: r.created_at };
  }
  user(id) { return SqlStore.user(this.one('SELECT * FROM users WHERE id = ?', id)); }
  userByLower(lower) { return SqlStore.user(this.one('SELECT * FROM users WHERE lower = ?', lower)); }
  userBySkeleton(sk) { return SqlStore.user(this.one('SELECT * FROM users WHERE skeleton = ?', sk)); }
  addUser(u) {
    this.sql.exec('INSERT INTO users (id, username, lower, skeleton, pass, recovery, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      u.id, u.username, u.lower, u.skeleton, u.pass, u.recovery, u.createdAt);
  }
  setPass(id, pass) { this.sql.exec('UPDATE users SET pass = ? WHERE id = ?', pass, id); }
  setRecovery(id, hash) { this.sql.exec('UPDATE users SET recovery = ? WHERE id = ?', hash, id); }
  deleteUser(id) {
    this.sql.exec('DELETE FROM sessions WHERE user_id = ?', id);
    this.sql.exec('DELETE FROM saves WHERE user_id = ?', id);
    this.sql.exec('DELETE FROM verified WHERE user_id = ?', id);
    this.sql.exec('DELETE FROM users WHERE id = ?', id);
  }
  session(hash) {
    const r = this.one('SELECT * FROM sessions WHERE hash = ?', hash);
    return r && { hash: r.hash, userId: r.user_id, created: r.created, lastSeen: r.last_seen, expires: r.expires };
  }
  addSession(s) {
    this.sql.exec('INSERT INTO sessions (hash, user_id, created, last_seen, expires) VALUES (?, ?, ?, ?, ?)', s.hash, s.userId, s.created, s.lastSeen, s.expires);
  }
  sessionsOf(userId) {
    return this.rows('SELECT * FROM sessions WHERE user_id = ?', userId)
      .map((r) => ({ hash: r.hash, userId: r.user_id, created: r.created, lastSeen: r.last_seen, expires: r.expires }));
  }
  touchSession(hash, lastSeen, expires) { this.sql.exec('UPDATE sessions SET last_seen = ?, expires = ? WHERE hash = ?', lastSeen, expires, hash); }
  deleteSession(hash) { this.sql.exec('DELETE FROM sessions WHERE hash = ?', hash); }
  deleteSessionsOf(userId) { this.sql.exec('DELETE FROM sessions WHERE user_id = ?', userId); }
  save(userId) {
    const r = this.one('SELECT * FROM saves WHERE user_id = ?', userId);
    return r && { rev: r.rev, data: JSON.parse(r.data), updatedAt: r.updated_at };
  }
  putSave(userId, s) {
    this.sql.exec(`INSERT INTO saves (user_id, rev, data, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET rev = excluded.rev, data = excluded.data, updated_at = excluded.updated_at`,
    userId, s.rev, JSON.stringify(s.data), s.updatedAt);
  }
  verified(userId) {
    const r = this.one('SELECT data FROM verified WHERE user_id = ?', userId);
    return r && JSON.parse(r.data);
  }
  putVerified(userId, profile, updatedAt) {
    this.sql.exec(`INSERT INTO verified (user_id, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`, userId, JSON.stringify(profile), updatedAt);
  }
  rate(key) { return this.one('SELECT tokens, at FROM rate_limits WHERE key = ?', key); }
  putRate(key, tokens, at) {
    this.sql.exec('INSERT INTO rate_limits (key, tokens, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET tokens = excluded.tokens, at = excluded.at', key, tokens, at);
  }
  prune(now) {
    this.sql.exec('DELETE FROM sessions WHERE expires <= ?', now);
    this.sql.exec('DELETE FROM rate_limits WHERE at < ?', now - 86400000);
  }
}

/* ------------------------------------------------------------------ http */

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    Object.assign(this, { status, code, extra });
  }
}

const MESSAGES = {
  bad_origin: 'This request didn’t come from the game’s own page.',
  too_large: 'That request is too big.',
  bad_request: 'That request wasn’t understood.',
  rate_limited: 'Too many tries. Wait a few minutes and try again.',
  bad_credentials: 'That username and password don’t match.',
  signed_out: 'You’re signed out.',
  username_taken: 'That username is taken.',
  conflict: 'Your save changed somewhere else. Merge and try again.',
  bad_save: 'That save couldn’t be stored.',
  not_found: 'No such API.',
  method_not_allowed: 'That method isn’t allowed here.',
};
const fail = (status, code, message = MESSAGES[code], extra) => new HttpError(status, code, message, extra);

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = part.slice(i + 1).trim();
  }
  return out;
}
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * The headers a /room WebSocket handshake is forwarded to its lobby with: any client-sent X-Account-Id and the
 * cookie removed, and X-Account-Id set only when the session cookie resolves (`resolve(token)` → { userId } | null)
 * on a handshake from this site's own page (Origin = the request's origin), so another site can't open a
 * signed-in socket with a visitor's cookie.
 */
export async function lobbyHeaders(request, resolve) {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete('x-account-id');
  headers.delete('cookie');
  const token = parseCookies(request.headers.get('cookie'))[COOKIE];
  let same = false;
  try { same = new URL(request.headers.get('origin')).origin === url.origin; } catch { same = false; }
  if (token && TOKEN_RE.test(token) && same) {
    const who = await resolve(token);
    if (who?.userId) headers.set('x-account-id', who.userId);
  }
  return headers;
}

/** Reads a body, giving up (413) past `max` bytes whatever Content-Length says. */
export async function readCapped(request, max = BODY_MAX) {
  const len = request.headers.get('content-length');
  if (len !== null && !(Number(len) <= max)) throw fail(413, 'too_large');
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      try { await reader.cancel(); } catch { /* gone */ }
      throw fail(413, 'too_large');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  return new TextDecoder().decode(all);
}

/**
 * The accounts service: HTTP (`handle`) plus what the lobby needs (`resolveSession`, `loadProfile`, `saveProfile`).
 * @param {{ store, legacy?: { take(token): Promise<object|null> }, now?: () => number, iterations?: number,
 *           secureCookies?: boolean, log?: Function }} opts
 *   legacy.take: a guest token's saved profile, deleted as it's read (the Profiles DO), for claiming at sign-up.
 *   secureCookies: leave undefined to decide per request (Secure except on http://localhost).
 */
export class AccountService {
  constructor({ store, legacy = null, now = () => Date.now(), iterations = PBKDF2_ITERATIONS, secureCookies, log = () => {} }) {
    Object.assign(this, { store, legacy, now, iterations, secureCookies, log });
    this.prunedAt = 0;
    this.dummyHash = null; // checked against for unknown usernames, so they take as long as a wrong password
  }

  /* ---------------------------------------------------------- rate limits */

  /** Tokens left in bucket `key` now (refilled), without taking one. */
  tokens(key, lim) {
    const r = this.store.rate(key), t = this.now();
    if (!r) return lim.cap;
    return Math.min(lim.cap, r.tokens + (t - r.at) / lim.every);
  }
  /** Takes one token (false, and nothing taken, when there's none). */
  take(key, lim) {
    const left = this.tokens(key, lim);
    if (left < 1) return false;
    this.store.putRate(key, left - 1, this.now());
    return true;
  }
  limited(key, lim) { return this.tokens(key, lim) < 1; }

  /* ------------------------------------------------------------- sessions */

  async newSession(userId) {
    const token = b64url(randomBytes(32)), t = this.now();
    this.store.addSession({ hash: await sha256b64(token), userId, created: t, lastSeen: t, expires: t + SESSION_MS });
    return token;
  }

  /** { user, session, token, refreshed } for a cookie token, or null. */
  async session(token) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
    const hash = await sha256b64(token);
    const s = this.store.session(hash), t = this.now();
    if (!s) return null;
    if (s.expires <= t) { this.store.deleteSession(hash); return null; }
    const user = this.store.user(s.userId);
    if (!user) { this.store.deleteSession(hash); return null; }
    let refreshed = false;
    if (t - s.lastSeen >= SESSION_REFRESH_MS) {
      this.store.touchSession(hash, t, t + SESSION_MS);
      refreshed = true;
    }
    return { user, session: s, token, refreshed };
  }

  /** For the lobby: the signed-in user behind a cookie token, or null. */
  async resolveSession(token) {
    const s = await this.session(token);
    return s ? { userId: s.user.id, username: s.user.username } : null;
  }

  /* -------------------------------------------------------------- lobby */

  /**
   * For the lobby: { username, profile } where profile is the account's `verified` progress (only ever written
   * by lobby saves, which the server witnessed), never the client's own data.profile. The room runs fairProfile on it.
   */
  loadProfile(userId) {
    const user = this.store.user(userId);
    if (!user) return null;
    return { username: user.username, profile: this.store.verified(userId) };
  }

  /**
   * For the lobby (only: this is never reachable over HTTP). A lobby save is progress the room already checked
   * and witnessed, so it becomes the account's `verified` (merged with what's there, so two lobbies at once can't
   * wind it back). It's also merged into the player's own data.profile, raising rev, so a browser's next
   * PUT /api/save gets a 409 and merges it in.
   */
  saveProfile(userId, profile) {
    if (!this.store.user(userId)) return false;
    const t = this.now();
    const merged = (was) => {
      const progress = { ...(plain(was) ? was : {}) };
      for (const [k, v] of Object.entries(plain(profile?.progress) ? profile.progress : {})) if (!BAD_KEYS.has(k)) progress[k] = mergeValue(k, v, progress[k]);
      return progress;
    };
    const ver = this.store.verified(userId);
    const verified = profileOnly(fairProfile({ progress: merged(ver?.progress), equipped: profile?.equipped ?? ver?.equipped }, ver?.progress ?? null, 0, t));
    const cur = this.store.save(userId) || { rev: 0, data: { v: 1 }, updatedAt: t };
    const data = sanitiseSave({ ...cur.data, profile: { progress: merged(cur.data.profile?.progress), equipped: profile?.equipped ?? cur.data.profile?.equipped } },
      { before: cur.data, minutes: (t - cur.updatedAt) / 60000, now: t });
    this.store.putVerified(userId, verified, t);
    if (data) this.store.putSave(userId, { rev: cur.rev + 1, data, updatedAt: t });
    return true;
  }

  /* --------------------------------------------------------------- http */

  async handle(request) {
    const url = new URL(request.url);
    const secure = this.secureCookies ?? !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname));
    const ctx = { request, url, secure, cookies: [], ip: request.headers.get('cf-connecting-ip') || 'local' };
    let status = 200, body = null;
    try {
      this.maybePrune();
      [status, body] = await this.route(ctx);
    } catch (err) {
      if (!(err instanceof HttpError)) { this.log('accounts error', err); err = fail(500, 'server_error', 'Something went wrong.'); }
      status = err.status;
      body = { error: err.code, message: err.message, ...err.extra };
    }
    const headers = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    for (const c of ctx.cookies) headers.append('set-cookie', c);
    if (status === 204 || body === null) return new Response(null, { status, headers });
    headers.set('content-type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(body), { status, headers });
  }

  maybePrune() {
    const t = this.now();
    if (t - this.prunedAt < 3600000) return;
    this.prunedAt = t;
    this.store.prune(t);
  }

  setCookie(ctx, token) {
    ctx.cookies.push(`${COOKIE}=${token}; HttpOnly; ${ctx.secure ? 'Secure; ' : ''}SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}`);
  }
  clearCookie(ctx) {
    ctx.cookies.push(`${COOKIE}=; HttpOnly; ${ctx.secure ? 'Secure; ' : ''}SameSite=Lax; Path=/; Max-Age=0`);
  }

  /** CSRF: state changes only from this site's own pages, as JSON. Then the body (≤ 64 KiB) as an object. */
  async body(ctx) {
    const { request, url } = ctx;
    const origin = request.headers.get('origin');
    let ok = false;
    try { ok = !!origin && origin !== 'null' && new URL(origin).origin === url.origin; } catch { ok = false; }
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') ok = false;
    const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ok || type !== 'application/json') throw fail(403, 'bad_origin');
    const text = await readCapped(request, BODY_MAX);
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { throw fail(400, 'bad_request'); }
    if (!plain(data)) throw fail(400, 'bad_request');
    return data;
  }

  async auth(ctx) {
    const token = parseCookies(ctx.request.headers.get('cookie'))[COOKIE];
    const s = token ? await this.session(token) : null;
    if (!s) {
      if (token) this.clearCookie(ctx);
      throw fail(401, 'signed_out');
    }
    if (s.refreshed) this.setCookie(ctx, token);
    return s;
  }

  publicUser(u) { return { id: u.id, username: u.username, createdAt: u.createdAt }; }
  saveOf(userId) {
    const s = this.store.save(userId);
    return s || { rev: 0, data: { v: 1 }, updatedAt: null };
  }

  async route(ctx) {
    const { request, url } = ctx;
    const routes = {
      'POST /api/auth/signup': () => this.signup(ctx),
      'POST /api/auth/login': () => this.login(ctx),
      'POST /api/auth/logout': () => this.logout(ctx),
      'POST /api/auth/recover': () => this.recover(ctx),
      'POST /api/auth/password': () => this.password(ctx),
      'GET /api/me': () => this.me(ctx),
      'PUT /api/save': () => this.putSave(ctx),
      'DELETE /api/account': () => this.deleteAccount(ctx),
      'GET /api/account/export': () => this.exportAccount(ctx),
    };
    const fn = routes[`${request.method} ${url.pathname}`];
    if (fn) return fn();
    if (Object.keys(routes).some((r) => r.endsWith(` ${url.pathname}`))) throw fail(405, 'method_not_allowed');
    throw fail(404, 'not_found');
  }

  async signup(ctx) {
    const b = await this.body(ctx);
    const ipKey = `signup:${ctx.ip}`;
    if (this.limited(ipKey, LIMITS.signupIp)) throw fail(429, 'rate_limited');
    const name = checkUsername(b.username);
    if (name.error) throw fail(400, 'bad_username', name.error);
    const pwErr = checkPassword(b.password, b.username);
    if (pwErr) throw fail(400, 'bad_password', pwErr);
    this.take(ipKey, LIMITS.signupIp); // (taken or made: both count, so names can't be probed fast)
    if (this.store.userByLower(name.lower) || this.store.userBySkeleton(name.skeleton)) throw fail(409, 'username_taken');
    const pass = await hashPassword(b.password, this.iterations);
    const recoveryCode = newRecoveryCode();
    const recovery = await sha256b64(canonicalRecovery(recoveryCode));
    const t = this.now();
    const user = { id: b64url(randomBytes(16)), username: b.username, lower: name.lower, skeleton: name.skeleton, pass, recovery, createdAt: t };
    // checked again with no await before the insert: someone may have taken it while we hashed
    if (this.store.userByLower(name.lower) || this.store.userBySkeleton(name.skeleton)) throw fail(409, 'username_taken');
    try { this.store.addUser(user); } catch { throw fail(409, 'username_taken'); }
    const data = { v: 1, profile: { progress: {}, equipped: [] } };
    this.store.putSave(user.id, { rev: 0, data, updatedAt: t });
    // the guest's online progress comes too (and is deleted from the token, so it can't be claimed twice)
    if (this.legacy && typeof b.guestToken === 'string' && /^[a-f0-9]{32}$/.test(b.guestToken)) {
      try {
        const old = await this.legacy.take(b.guestToken);
        if (old && this.store.user(user.id)) {
          const cur = this.store.save(user.id);
          const claimed = sanitiseSave({ ...cur.data, profile: old }, { now: this.now() });
          if (claimed) this.store.putSave(user.id, { rev: cur.rev, data: claimed, updatedAt: this.now() });
        }
      } catch (err) { this.log('guest claim failed', err); }
    }
    this.setCookie(ctx, await this.newSession(user.id));
    return [201, { user: this.publicUser(user), recoveryCode, save: this.saveOf(user.id) }];
  }

  /**
   * Rate limits shared by login, recovery and the signed-in password checks: 429 when this address is going too fast,
   * or this username has failed too often from this address (or from everywhere). Returns `failed()`, to count a failure.
   */
  authLimits(ctx, username) {
    const ipKey = `auth:${ctx.ip}`;
    const name = typeof username === 'string' ? username.toLowerCase().slice(0, 32) : '';
    const userKey = `fail:${name}`, userIpKey = `fail:${name}:${ctx.ip}`;
    if (this.limited(ipKey, LIMITS.authIp) || this.limited(userIpKey, LIMITS.failUserIp) || this.limited(userKey, LIMITS.failUser)) {
      throw fail(429, 'rate_limited');
    }
    this.take(ipKey, LIMITS.authIp);
    return { failed: () => { this.take(userIpKey, LIMITS.failUserIp); this.take(userKey, LIMITS.failUser); } };
  }

  /** The stored password checked; unknown users are checked against a dummy hash so they take as long. */
  async checkPass(user, password) {
    if (!user) {
      if (!this.dummyHash) this.dummyHash = await hashPassword('not a real password', this.iterations);
      await verifyPassword(typeof password === 'string' ? password : '', this.dummyHash);
      return false;
    }
    return verifyPassword(typeof password === 'string' ? password : '', user.pass);
  }

  async login(ctx) {
    const b = await this.body(ctx);
    const { failed } = this.authLimits(ctx, b.username);
    const user = typeof b.username === 'string' && b.username.length <= 32 ? this.store.userByLower(b.username.toLowerCase()) : null;
    if (!(await this.checkPass(user, b.password))) {
      failed();
      throw fail(401, 'bad_credentials');
    }
    this.setCookie(ctx, await this.newSession(user.id));
    return [200, { user: this.publicUser(user), save: this.saveOf(user.id) }];
  }

  async logout(ctx) {
    await this.body(ctx);
    const token = parseCookies(ctx.request.headers.get('cookie'))[COOKIE];
    if (token && TOKEN_RE.test(token)) this.store.deleteSession(await sha256b64(token));
    this.clearCookie(ctx);
    return [204, null];
  }

  async recover(ctx) {
    const b = await this.body(ctx);
    const { failed } = this.authLimits(ctx, b.username);
    const user = typeof b.username === 'string' && b.username.length <= 32 ? this.store.userByLower(b.username.toLowerCase()) : null;
    const code = canonicalRecovery(b.recoveryCode);
    const given = await sha256b64(code || 'no code given');
    // (an unknown user is compared against a made-up hash: the same work either way)
    const ok = timingSafeEqual(enc.encode(given), enc.encode(user?.recovery ?? 'x'.repeat(given.length))) && !!user && !!code;
    if (!ok) {
      failed();
      throw fail(401, 'bad_credentials');
    }
    const pwErr = checkPassword(b.newPassword, user.username);
    if (pwErr) throw fail(400, 'bad_password', pwErr);
    const pass = await hashPassword(b.newPassword, this.iterations);
    const recoveryCode = newRecoveryCode();
    const recovery = await sha256b64(canonicalRecovery(recoveryCode));
    // used once: if another request used this code while we hashed, this one loses
    const now = this.store.user(user.id);
    if (!now || now.recovery !== user.recovery) throw fail(401, 'bad_credentials');
    this.store.setPass(user.id, pass);
    this.store.setRecovery(user.id, recovery);
    this.store.deleteSessionsOf(user.id);
    this.setCookie(ctx, await this.newSession(user.id));
    return [200, { user: this.publicUser(user), recoveryCode, save: this.saveOf(user.id) }];
  }

  async password(ctx) {
    const b = await this.body(ctx);
    const { user } = await this.auth(ctx);
    const { failed } = this.authLimits(ctx, user.username);
    if (!(await this.checkPass(user, b.oldPassword))) {
      failed();
      throw fail(401, 'bad_credentials');
    }
    const pwErr = checkPassword(b.newPassword, user.username);
    if (pwErr) throw fail(400, 'bad_password', pwErr);
    const pass = await hashPassword(b.newPassword, this.iterations);
    if (this.store.user(user.id)?.pass !== user.pass) throw fail(401, 'bad_credentials'); // changed meanwhile
    this.store.setPass(user.id, pass);
    this.store.deleteSessionsOf(user.id);
    ctx.cookies.length = 0;
    this.setCookie(ctx, await this.newSession(user.id));
    return [200, { user: this.publicUser(user) }];
  }

  async me(ctx) {
    const { user } = await this.auth(ctx);
    // verified: what lobbies have seen this player earn (read-only; what other players see)
    const verified = this.store.verified(user.id) || { progress: {}, equipped: [] };
    return [200, { user: this.publicUser(user), save: this.saveOf(user.id), verified }];
  }

  async putSave(ctx) {
    const b = await this.body(ctx);
    const { user } = await this.auth(ctx);
    if (!this.take(`save:${user.id}`, LIMITS.save)) throw fail(429, 'rate_limited');
    if (!Number.isInteger(b.rev) || b.rev < 0) throw fail(400, 'bad_save', 'A save needs its rev.');
    const t = this.now();
    const cur = this.saveOf(user.id);
    if (b.rev !== cur.rev) throw fail(409, 'conflict', MESSAGES.conflict, { save: cur });
    const data = sanitiseSave(b.data, { before: cur.data, minutes: cur.updatedAt ? (t - cur.updatedAt) / 60000 : 0, now: t });
    if (!data) throw fail(400, 'bad_save');
    // (no await since reading cur: the rev can't have moved)
    const save = { rev: cur.rev + 1, data, updatedAt: t };
    this.store.putSave(user.id, save);
    return [200, { save }];
  }

  /** Everything kept about the signed-in player (no secrets: no hashes of passwords, sessions or the recovery code). */
  async exportAccount(ctx) {
    const { user, session } = await this.auth(ctx);
    return [200, {
      exportedAt: this.now(),
      user: this.publicUser(user),
      save: this.saveOf(user.id),
      verified: this.store.verified(user.id) || { progress: {}, equipped: [] },
      sessions: this.store.sessionsOf(user.id).map((s) => ({ created: s.created, lastSeen: s.lastSeen, expires: s.expires, current: s.hash === session.hash })),
    }];
  }

  async deleteAccount(ctx) {
    const b = await this.body(ctx);
    const { user } = await this.auth(ctx);
    const { failed } = this.authLimits(ctx, user.username);
    if (!(await this.checkPass(user, b.password))) {
      failed();
      throw fail(401, 'bad_credentials');
    }
    this.store.deleteUser(user.id);
    this.clearCookie(ctx);
    return [204, null];
  }
}
