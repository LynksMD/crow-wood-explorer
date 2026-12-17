// Player accounts: node --test server/accounts.test.mjs   (or npm test). See docs/accounts.md.
// Mostly adversarial: what someone poking the API by hand (curl, a script, another site) would try.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  AccountService, MemoryStore, SqlStore, LIMITS, SESSION_MS, PBKDF2_ITERATIONS,
  hashPassword, verifyPassword, checkUsername, checkPassword, canonicalRecovery, sanitiseSave, lobbyHeaders,
} from './accounts.js';
import { Room } from './room.js';
import { maxStars, maxEarned } from './fairplay.js';

const ORIGIN = 'https://crow.example';
const START = Date.UTC(2026, 11, 16, 12);
const PW = 'correct horse battery';

/** A service on an in-memory store, a fake clock and a fake legacy (token) profile store. */
function harness({ iterations = 1000, origin = ORIGIN, store = new MemoryStore() } = {}) {
  let t = START;
  const legacy = new Map();
  const svc = new AccountService({
    store, now: () => t, iterations,
    legacy: { take: async (tok) => { const d = legacy.get(tok) ?? null; legacy.delete(tok); return d; } },
  });
  async function call(method, path, { body = {}, cookie, origin: o = origin, type = 'application/json', headers = {}, raw, ip } = {}) {
    const h = new Headers(headers);
    if (o) h.set('origin', o);
    if (type) h.set('content-type', type);
    if (cookie) h.set('cookie', `cw_session=${cookie}`);
    if (ip) h.set('cf-connecting-ip', ip);
    const init = { method, headers: h };
    if (method !== 'GET') {
      if (raw instanceof ReadableStream) Object.assign(init, { body: raw, duplex: 'half' });
      else init.body = raw ?? JSON.stringify(body);
    }
    const res = await svc.handle(new Request(new URL(path, origin || ORIGIN), init));
    const text = await res.text();
    const setCookie = res.headers.getSetCookie();
    const m = /^cw_session=([^;]*)/.exec(setCookie[setCookie.length - 1] || '');
    return { status: res.status, json: text ? JSON.parse(text) : null, setCookie, token: m ? m[1] : undefined, res };
  }
  // (each sign-up from its own address unless one is given: 5 an hour per address)
  const signup = (username, password = PW, { ip = `10.${rnd(1)}.${rnd(1)}.${rnd(1)}`, ...extra } = {}) => call('POST', '/api/auth/signup', { body: { username, password, ...extra }, ip });
  const login = (username, password = PW, opts = {}) => call('POST', '/api/auth/login', { body: { username, password }, ...opts });
  return { svc, store, legacy, call, signup, login, advance: (ms) => { t += ms; }, now: () => t };
}

const rnd = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

/* ------------------------------------------------------------------ hashing */

test('passwords: PBKDF2-SHA256 at 100,000 iterations, salted, checked in full', async () => {
  const h = await hashPassword('hunter22hunter');
  assert.match(h, /^pbkdf2\$100000\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=$/);
  assert.equal(PBKDF2_ITERATIONS, 100000);
  assert.equal(await verifyPassword('hunter22hunter', h), true);
  assert.equal(await verifyPassword('hunter22hunteR', h), false);
  assert.equal(await verifyPassword('', h), false);
  assert.notEqual(await hashPassword('hunter22hunter'), h, 'a new salt each time');
  // a stored hash with silly iterations is refused rather than run (no DoS by a poisoned row)
  assert.equal(await verifyPassword('x', h.replace('100000', '999999')), false);
  assert.equal(await verifyPassword('x', 'plain text'), false);
});

test('the default service hashes at the full 100,000 (signup through login)', async () => {
  const store = new MemoryStore();
  const svc = new AccountService({ store });
  const res = await svc.handle(new Request(`${ORIGIN}/api/auth/signup`, {
    method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'FullCost', password: PW }),
  }));
  assert.equal(res.status, 201);
  assert.match(store.userByLower('fullcost').pass, /^pbkdf2\$100000\$/);
});

/* ------------------------------------------------------------------ sign-up */

test('sign-up: 201, user, one-time recovery code, an empty save and a session cookie', async () => {
  const h = harness();
  const r = await h.signup('Paddy_01');
  assert.equal(r.status, 201);
  assert.equal(r.json.user.username, 'Paddy_01');
  assert.notEqual(r.json.user.id, 'Paddy_01');
  assert.ok(!r.json.user.id.toLowerCase().includes('paddy'), 'the id is opaque');
  assert.equal(r.json.user.createdAt, START);
  assert.deepEqual(Object.keys(r.json.user).sort(), ['createdAt', 'id', 'username']);
  assert.match(r.json.recoveryCode, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
  assert.equal(r.json.save.rev, 0);
  assert.equal(r.json.save.data.v, 1);
  // the cookie: HttpOnly, Secure (https), Lax, whole site, 30 days
  assert.equal(r.setCookie.length, 1);
  assert.match(r.setCookie[0], /^cw_session=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=2592000$/);
  // nothing secret is kept in the clear: not the token, the password or the recovery code
  const dump = JSON.stringify(h.store.snapshot());
  assert.ok(!dump.includes(r.token), 'session token stored only as a hash');
  assert.ok(!dump.includes(PW));
  assert.ok(!dump.includes(r.json.recoveryCode) && !dump.includes(r.json.recoveryCode.replace(/-/g, '')));
  assert.equal(r.res.headers.get('cache-control'), 'no-store');
  const me = await h.call('GET', '/api/me', { cookie: r.token, origin: null, type: null });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.username, 'Paddy_01');
  assert.deepEqual(me.json.verified, { progress: {}, equipped: [] });
});

test('cookies leave out Secure only on http://localhost', async () => {
  const h = harness({ origin: 'http://localhost:8799' });
  const r = await h.signup('LocalLad');
  assert.equal(r.status, 201);
  assert.ok(!r.setCookie[0].includes('Secure'));
  assert.match(r.setCookie[0], /HttpOnly; SameSite=Lax/);
  const h2 = harness({ origin: 'http://crow.example' });
  const r2 = await h2.signup('PlainHttp');
  assert.ok(r2.setCookie[0].includes('Secure'), 'plain http on a real host still gets Secure');
});

test('usernames: shape, reserved names, profanity', async () => {
  const h = harness();
  for (const bad of ['ab', 'a'.repeat(17), 'has space', 'dash-y', 'dot.name', '', 'émile', 'name!', '<script>']) {
    const r = await h.signup(bad);
    assert.equal(r.status, 400, bad);
    assert.equal(r.json.error, 'bad_username');
  }
  for (const bad of [123, null, ['abc'], { a: 1 }]) assert.equal((await h.signup(bad)).json.error, 'bad_username');
  for (const reserved of ['admin', 'ADMIN', 'Adm1n', 'administrator', 'mod', 'moderator', 'system', 'server', 'Keeper', 'support', 'root', 'null', 'undefined', 'admin_', 'keeper2']) {
    const r = await h.signup(reserved);
    assert.equal(r.json.error, 'bad_username', reserved);
  }
  for (const rude of ['fuckface', 'sh1thead', 'big_cunt', 'Wanker99', 'cock', 'c0ck', 'dick12']) assert.equal((await h.signup(rude)).json.error, 'bad_username', rude);
  // ordinary words that contain a short rude one are fine
  for (const ok of ['Dickson', 'Cockburn', 'Peacock_7', 'classy', 'grapes']) assert.equal((await h.signup(ok)).status, 201, ok);
});

test('the friends can take their own names (character ids aren’t reserved), once each; guest names stay blocked', async () => {
  const raw = JSON.parse(fs.readFileSync(new URL('../public/characters/characters.json', import.meta.url), 'utf8'));
  const ids = (Array.isArray(raw) ? raw : raw.characters || Object.values(raw)).map((c) => c.id);
  for (const id of ['bobby', 'ben', 'shep']) assert.ok(ids.includes(id), `${id} is a character`);
  const h = harness();
  for (const [i, name] of ['Bobby', 'ben', 'SHEP'].entries()) assert.equal((await h.signup(name, PW, { ip: `198.51.100.${i}` })).status, 201, name);
  // still one each: a lookalike of a taken name is a duplicate
  for (const [i, copy] of ['b0bby', 'BOBBY', 'Sh3p'].entries()) assert.equal((await h.signup(copy, PW, { ip: `198.51.100.${10 + i}` })).status, 409, copy);
  // lobbies call people without an account "Guest 1", "Guest 2"…: no account can look like one
  for (const g of ['guest', 'Guest1', 'guest_2', 'GUEST_12', 'gu3st']) assert.equal(checkUsername(g).error ? 'refused' : 'allowed', 'refused', g);
});

test('unicode lookalikes are refused outright', async () => {
  const h = harness();
  for (const sneaky of ['pаddy', 'ｐａｄｄｙ', 'pad​dy', 'paddý', 'pаypal', 'Ρaddy', 'paddy\n', ' paddy', 'paddy ']) {
    const r = await h.signup(sneaky);
    assert.equal(r.status, 400, JSON.stringify(sneaky));
    assert.equal(r.json.error, 'bad_username');
  }
});

test('usernames are unique ignoring case and lookalike digits, and keep their display case', async () => {
  const h = harness();
  assert.equal((await h.signup('CrowKing')).status, 201);
  for (const dupe of ['crowking', 'CROWKING', 'cr0wking', 'CrowK1ng', 'crow_king', 'Cr0wK1ng_']) {
    const r = await h.signup(dupe);
    assert.equal(r.status, 409, dupe);
    assert.equal(r.json.error, 'username_taken');
  }
  const login = await h.login('CROWKING');
  assert.equal(login.status, 200);
  assert.equal(login.json.user.username, 'CrowKing');
});

test('passwords: length, not the username, not a common one', async () => {
  const h = harness();
  const cases = [['short', 'Bobbo1'], ['x'.repeat(129), 'Bobbo2'], ['MyNameIs', 'mynameis'], ['password', 'Bobbo3'], ['PASSWORD1', 'Bobbo4'],
    ['qwerty123', 'Bobbo5'], ['iloveyou', 'Bobbo6'], ['liverpool', 'Bobbo7']];
  for (const [pw, user] of cases) {
    const r = await h.signup(user, pw);
    assert.equal(r.status, 400, pw);
    assert.equal(r.json.error, 'bad_password', pw);
  }
  assert.equal((await h.signup('Bobbo8', 12345678)).json.error, 'bad_password');
  assert.equal(checkPassword('x'.repeat(128)), null);
  assert.equal(checkPassword('a perfectly fine one'), null);
  assert.equal((await h.signup('Bobbo9', 'a perfectly fine one')).status, 201);
});

/* ------------------------------------------------------------------ log in */

test('log-in: a wrong password and an unknown user look the same', async () => {
  const h = harness();
  await h.signup('Shepster');
  const wrong = await h.login('Shepster', 'not the password');
  const unknown = await h.login('Nobody123', 'not the password');
  const badType = await h.call('POST', '/api/auth/login', { body: { username: ['Shepster'], password: { $ne: 1 } } });
  for (const r of [wrong, unknown, badType]) {
    assert.equal(r.status, 401);
    assert.deepEqual(r.json, { error: 'bad_credentials', message: wrong.json.message });
    assert.equal(r.setCookie.length, 0);
  }
  const ok = await h.login('shepster');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.username, 'Shepster');
  assert.equal(ok.json.save.rev, 0);
  assert.ok(ok.token);
});

test('log-in timing: an unknown user costs a full hash too', async () => {
  const h = harness({ iterations: PBKDF2_ITERATIONS });
  await h.signup('TimeLord');
  await h.login('Nobody', 'warm up the dummy hash');
  const time = async (user) => {
    const t0 = performance.now();
    for (let i = 0; i < 4; i++) await h.login(user, `wrong password ${i}`, { ip: `10.0.0.${i}` });
    return performance.now() - t0;
  };
  const known = await time('TimeLord'), unknown = await time('NoSuchUser');
  const ratio = known / unknown;
  assert.ok(ratio > 0.33 && ratio < 3, // (loose: a busy machine is noisy; a skipped hash would be ~100× faster)
    `known ${known.toFixed(0)} ms vs unknown ${unknown.toFixed(0)} ms`);
});

test('rate limits: 10 failures per username from one address lock out only that address, not the owner', async () => {
  const h = harness();
  await h.signup('Owner_Guy');
  for (let i = 0; i < LIMITS.failUserIp.cap; i++) {
    assert.equal((await h.login('owner_guy', `guess number ${i}`, { ip: '192.0.2.66' })).status, 401);
  }
  // the guesser is stopped, even if they now hit the right password…
  assert.equal((await h.login('Owner_Guy', PW, { ip: '192.0.2.66' })).status, 429);
  assert.equal((await h.call('POST', '/api/auth/recover', { body: { username: 'Owner_Guy', recoveryCode: 'AAAA-AAAA-AAAA-AAAA', newPassword: 'whatever it is' }, ip: '192.0.2.66' })).status, 429);
  // …but the owner, somewhere else, still gets in (an attacker who knows your username can't lock you out)
  assert.equal((await h.login('Owner_Guy', PW, { ip: '198.51.100.7' })).status, 200);
  h.advance(15 * 60000);
  assert.equal((await h.login('Owner_Guy', PW, { ip: '192.0.2.66' })).status, 200);
});

test('rate limits: 100 failures per username from everywhere in 15 min, then even the right password waits', async () => {
  const h = harness();
  await h.signup('Ben_Again');
  for (let i = 0; i < LIMITS.failUser.cap; i++) {
    const r = await h.login('ben_again', `guess number ${i}`, { ip: `192.0.${i >> 8}.${i & 255}` }); // (from many addresses)
    assert.equal(r.status, 401);
  }
  const locked = await h.login('Ben_Again', PW, { ip: '198.51.100.1' });
  assert.equal(locked.status, 429);
  assert.equal(locked.json.error, 'rate_limited');
  assert.equal((await h.call('POST', '/api/auth/recover', { body: { username: 'Ben_Again', recoveryCode: 'AAAA-AAAA-AAAA-AAAA', newPassword: 'whatever it is' }, ip: '198.51.100.2' })).status, 429);
  h.advance(15 * 60000);
  assert.equal((await h.login('Ben_Again', PW, { ip: '198.51.100.1' })).status, 200);
});

test('rate limits: 30 sign-in attempts per address in 15 min', async () => {
  const h = harness();
  for (let i = 0; i < LIMITS.authIp.cap; i++) assert.equal((await h.login(`user${i}`, 'whatever pass', { ip: '203.0.113.9' })).status, 401);
  assert.equal((await h.login('user99', 'whatever pass', { ip: '203.0.113.9' })).status, 429);
  assert.equal((await h.login('user99', 'whatever pass', { ip: '203.0.113.10' })).status, 401, 'another address is fine');
});

test('rate limits: 5 sign-ups an hour per address (made or taken)', async () => {
  const h = harness();
  for (let i = 0; i < 5; i++) assert.equal((await h.signup(`Spammer${i}`, PW, { ip: '203.0.113.50' })).status, 201);
  const r = await h.signup('Spammer9', PW, { ip: '203.0.113.50' });
  assert.equal(r.status, 429);
  assert.equal((await h.signup('Spammer9', PW, { ip: '203.0.113.51' })).status, 201);
  h.advance(12 * 60000);
  assert.equal((await h.signup('Spammer10', PW, { ip: '203.0.113.50' })).status, 201);
});

/* ------------------------------------------------------------------ CSRF / transport */

test('state changes need this site’s Origin and JSON (CSRF)', async () => {
  const h = harness();
  const body = { username: 'Csrf_Me', password: PW };
  const tries = [
    { origin: null }, // no Origin at all
    { origin: 'https://evil.example' },
    { origin: 'https://crow.example.evil.example' },
    { origin: 'http://crow.example' }, // same host, wrong scheme
    { origin: 'https://crow.example:8443' },
    { origin: 'null' }, // sandboxed iframe / file://
    { headers: { 'sec-fetch-site': 'cross-site' } }, // Origin forged by a non-browser can't fake this one in a browser
    { type: 'text/plain' }, // a plain HTML form / no-preflight fetch
    { type: 'application/x-www-form-urlencoded' },
    { type: 'multipart/form-data' },
    { type: null },
  ];
  for (const opts of tries) {
    const r = await h.call('POST', '/api/auth/signup', { body, ...opts });
    assert.equal(r.status, 403, JSON.stringify(opts));
    assert.equal(r.json.error, 'bad_origin');
  }
  assert.equal(h.store.users.size, 0);
  // and the same for a signed-in change
  const s = await h.signup('Csrf_Me');
  const del = await h.call('DELETE', '/api/account', { body: { password: PW }, cookie: s.token, origin: 'https://evil.example' });
  assert.equal(del.status, 403);
  const put = await h.call('PUT', '/api/save', { body: { rev: 0, data: {} }, cookie: s.token, type: 'text/plain' });
  assert.equal(put.status, 403);
  const out = await h.call('POST', '/api/auth/logout', { cookie: s.token, origin: 'https://evil.example' });
  assert.equal(out.status, 403);
  assert.equal((await h.call('GET', '/api/me', { cookie: s.token })).status, 200, 'still signed in');
  assert.equal((await h.call('POST', '/api/auth/signup', { body: { username: 'Charset_ok', password: PW }, type: 'application/json; charset=utf-8' })).status, 201);
});

test('bodies over 64 KiB: 413, with or without a Content-Length', async () => {
  const h = harness();
  const big = JSON.stringify({ username: 'Biggun', password: PW, pad: 'x'.repeat(70 * 1024) });
  const r = await h.call('POST', '/api/auth/signup', { raw: big });
  assert.equal(r.status, 413);
  assert.equal(r.json.error, 'too_large');
  // streamed (chunked, no length): cut off once it passes the limit
  const chunk = new TextEncoder().encode('x'.repeat(16 * 1024));
  let sent = 0;
  const stream = new ReadableStream({ pull(c) { if (sent++ < 10) c.enqueue(chunk); else c.close(); } });
  const s = await h.call('POST', '/api/auth/signup', { raw: stream });
  assert.equal(s.status, 413);
  assert.ok(sent < 10, 'stopped reading early');
  // junk JSON / not an object
  for (const raw of ['{nope', '[1,2]', '"str"', 'null', '42']) assert.equal((await h.call('POST', '/api/auth/login', { raw })).json.error, 'bad_request', raw);
});

test('unknown routes and methods', async () => {
  const h = harness();
  assert.equal((await h.call('GET', '/api/nope')).status, 404);
  assert.equal((await h.call('GET', '/api/save')).status, 405);
  assert.equal((await h.call('POST', '/api/me')).status, 405);
  assert.equal((await h.call('GET', '/api/auth/login')).status, 405);
});

/* ------------------------------------------------------------------ sessions */

test('forged, malformed and spoofed sessions are signed out', async () => {
  const h = harness();
  const real = await h.signup('RealOne');
  const forged = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  for (const cookie of [forged, 'admin', `${real.token}x`, real.token.slice(0, -1), "' OR 1=1 --", '../../etc', real.token.toUpperCase()]) {
    const r = await h.call('GET', '/api/me', { cookie });
    assert.equal(r.status, 401, cookie);
    assert.equal(r.json.error, 'signed_out');
  }
  // headers a proxy might trust mean nothing here
  const spoof = await h.call('GET', '/api/me', { headers: { 'x-account-id': real.json.user.id, 'x-user': 'RealOne', authorization: `Bearer ${real.token}` } });
  assert.equal(spoof.status, 401);
  const put = await h.call('PUT', '/api/save', { body: { rev: 0, data: {} }, headers: { 'x-account-id': real.json.user.id } });
  assert.equal(put.status, 401);
  // a session cookie for one user on another's request is just that user (no id in the cookie to tamper with)
  assert.equal((await h.call('GET', '/api/me', { cookie: real.token })).json.user.username, 'RealOne');
});

test('sessions expire after 30 days, and slide (refreshed at most daily)', async () => {
  const h = harness();
  const s = await h.signup('Sleepy');
  h.advance(12 * 3600000);
  const early = await h.call('GET', '/api/me', { cookie: s.token });
  assert.equal(early.status, 200);
  assert.equal(early.setCookie.length, 0, 'not refreshed within a day');
  h.advance(36 * 3600000);
  const later = await h.call('GET', '/api/me', { cookie: s.token });
  assert.equal(later.status, 200);
  assert.equal(later.setCookie.length, 1, 'refreshed: the cookie is sent again');
  assert.equal(later.token, s.token);
  h.advance(SESSION_MS - 3600000); // 29 days 23 h after the refresh: still fine
  assert.equal((await h.call('GET', '/api/me', { cookie: s.token })).status, 200);
  const idle = await h.signup('Idle_One', PW, { ip: '1.2.3.4' });
  h.advance(SESSION_MS + 1);
  const gone = await h.call('GET', '/api/me', { cookie: idle.token });
  assert.equal(gone.status, 401);
  assert.match(gone.setCookie[0], /Max-Age=0/, 'a dead cookie is cleared');
});

test('log-out ends that session only', async () => {
  const h = harness();
  const a = await h.signup('TwoTabs');
  const b = await h.login('TwoTabs');
  const out = await h.call('POST', '/api/auth/logout', { cookie: a.token });
  assert.equal(out.status, 204);
  assert.match(out.setCookie[0], /^cw_session=; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=0$/);
  assert.equal((await h.call('GET', '/api/me', { cookie: a.token })).status, 401);
  assert.equal((await h.call('GET', '/api/me', { cookie: b.token })).status, 200);
  assert.equal((await h.call('POST', '/api/auth/logout', {})).status, 204, 'signed out already: fine');
});

/* ------------------------------------------------------------------ recovery, password */

test('recovery: one use, a new code, every old session ended', async () => {
  const h = harness();
  const s = await h.signup('Forgetful');
  const other = await h.login('Forgetful');
  const code = s.json.recoveryCode;
  const wrong = await h.call('POST', '/api/auth/recover', { body: { username: 'Forgetful', recoveryCode: 'ABCD-EFGH-JKLM-NPQR', newPassword: 'brand new secret' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error, 'bad_credentials');
  const unknown = await h.call('POST', '/api/auth/recover', { body: { username: 'Nobody_here', recoveryCode: code, newPassword: 'brand new secret' } });
  assert.deepEqual(unknown.json, wrong.json);
  const weak = await h.call('POST', '/api/auth/recover', { body: { username: 'Forgetful', recoveryCode: code, newPassword: 'password' } });
  assert.equal(weak.status, 400);
  assert.equal(weak.json.error, 'bad_password');
  // typed loosely: lower case, spaces instead of dashes
  const loose = code.toLowerCase().replace(/-/g, ' ');
  const r = await h.call('POST', '/api/auth/recover', { body: { username: 'forgetful', recoveryCode: loose, newPassword: 'brand new secret' } });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.recoveryCode, code);
  assert.equal(r.json.user.username, 'Forgetful');
  assert.ok(r.token);
  for (const old of [s.token, other.token]) assert.equal((await h.call('GET', '/api/me', { cookie: old })).status, 401);
  assert.equal((await h.call('GET', '/api/me', { cookie: r.token })).status, 200);
  assert.equal((await h.login('Forgetful', PW)).status, 401);
  assert.equal((await h.login('Forgetful', 'brand new secret')).status, 200);
  // replaying the used code fails; the new one works
  const replay = await h.call('POST', '/api/auth/recover', { body: { username: 'Forgetful', recoveryCode: code, newPassword: 'another new one' } });
  assert.equal(replay.status, 401);
  assert.equal((await h.call('POST', '/api/auth/recover', { body: { username: 'Forgetful', recoveryCode: r.json.recoveryCode, newPassword: 'another new one' } })).status, 200);
  assert.equal(canonicalRecovery('abcd efgh jkmn pqrs'), 'ABCDEFGHJKMNPQRS');
  assert.equal(canonicalRecovery('ABCD-EFGH-JKMN-PQR0'), null, 'no zeros in the alphabet');
});

test('two recoveries racing with one code: only one wins', async () => {
  const h = harness();
  const s = await h.signup('Racer_X');
  const body = (pw) => ({ body: { username: 'Racer_X', recoveryCode: s.json.recoveryCode, newPassword: pw } });
  const [a, b] = await Promise.all([h.call('POST', '/api/auth/recover', body('first new pass')), h.call('POST', '/api/auth/recover', body('second new pass'))]);
  assert.deepEqual([a.status, b.status].sort(), [200, 401]);
});

test('changing the password: needs the old one, ends every other session', async () => {
  const h = harness();
  const s = await h.signup('Changer');
  const other = await h.login('Changer');
  const nope = await h.call('POST', '/api/auth/password', { body: { oldPassword: 'not it at all', newPassword: 'fresh password' }, cookie: s.token });
  assert.equal(nope.status, 401);
  assert.equal(nope.json.error, 'bad_credentials');
  const weak = await h.call('POST', '/api/auth/password', { body: { oldPassword: PW, newPassword: 'changer' }, cookie: s.token });
  assert.equal(weak.status, 400);
  const signedOut = await h.call('POST', '/api/auth/password', { body: { oldPassword: PW, newPassword: 'fresh password' } });
  assert.equal(signedOut.status, 401);
  assert.equal(signedOut.json.error, 'signed_out');
  const ok = await h.call('POST', '/api/auth/password', { body: { oldPassword: PW, newPassword: 'fresh password' }, cookie: s.token });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.username, 'Changer');
  assert.equal(ok.setCookie.length, 1);
  assert.notEqual(ok.token, s.token);
  for (const old of [s.token, other.token]) assert.equal((await h.call('GET', '/api/me', { cookie: old })).status, 401);
  assert.equal((await h.call('GET', '/api/me', { cookie: ok.token })).status, 200);
  assert.equal((await h.login('Changer', 'fresh password')).status, 200);
});

/* ------------------------------------------------------------------ saves */

test('PUT /api/save: rev goes up by one; a stale rev is a 409 with the server copy', async () => {
  const h = harness();
  const s = await h.signup('Saver');
  const data = { v: 1, profile: { progress: { swingJump: 12.5, crowBits: 5 }, equipped: [] }, character: 'bobby', name: 'Saver', records: { driftBest: 900, wheelieBest: 4 } };
  const a = await h.call('PUT', '/api/save', { body: { rev: 0, data }, cookie: s.token });
  assert.equal(a.status, 200);
  assert.equal(a.json.save.rev, 1);
  assert.equal(a.json.save.updatedAt, h.now());
  assert.equal(a.json.save.data.profile.progress.swingJump, 12.5);
  assert.equal(a.json.save.data.character, 'bobby');
  assert.deepEqual(a.json.save.data.records, { driftBest: 900, wheelieBest: 4 });
  h.advance(6000);
  const stale = await h.call('PUT', '/api/save', { body: { rev: 0, data: { v: 1 } }, cookie: s.token });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error, 'conflict');
  assert.deepEqual(stale.json.save, a.json.save);
  h.advance(6000);
  const ahead = await h.call('PUT', '/api/save', { body: { rev: 7, data: { v: 1 } }, cookie: s.token });
  assert.equal(ahead.status, 409, 'a rev from the future is a conflict too');
  h.advance(6000);
  for (const rev of [undefined, '1', 1.5, -1, null]) {
    h.advance(6000);
    assert.equal((await h.call('PUT', '/api/save', { body: { rev, data: {} }, cookie: s.token })).json.error, 'bad_save', String(rev));
  }
  h.advance(30000);
  const me = await h.call('GET', '/api/me', { cookie: s.token });
  assert.equal(me.json.save.rev, 1);
});

test('PUT /api/save: 1 per 5 s, bursts of 3', async () => {
  const h = harness();
  const s = await h.signup('Spammy');
  let rev = 0;
  for (let i = 0; i < 3; i++) {
    const r = await h.call('PUT', '/api/save', { body: { rev, data: { v: 1 } }, cookie: s.token });
    assert.equal(r.status, 200);
    rev = r.json.save.rev;
  }
  assert.equal((await h.call('PUT', '/api/save', { body: { rev, data: { v: 1 } }, cookie: s.token })).status, 429);
  h.advance(5000);
  assert.equal((await h.call('PUT', '/api/save', { body: { rev, data: { v: 1 } }, cookie: s.token })).status, 200);
});

test('a cheated save is cut down by fair play, and junk is dropped', async () => {
  const h = harness();
  const s = await h.signup('Cheater');
  const data = {
    v: 99,
    profile: {
      progress: { moneyEarned: 9999999, moneySpent: -50, stars: 1e9, swingJump: 99999, crowBits: 0xffffffff, ok: 3, 'bad key!': 1, nested: { a: 1 } },
      equipped: ['gold_crown', 'NOT VALID', 7],
    },
    character: '../../etc/passwd',
    name: '<img src=x onerror=alert(1)>',
    admin: true,
    __proto__: { polluted: true },
    story: { chapter: 3, flags: { met_yusuf: true }, constructor: { prototype: { polluted: true } }, fn: 'x'.repeat(2000) },
    friends: { list: ['a', 'b', { deep: { deeper: { deepest: { too: { far: { gone: 1 } } } } } }] },
    records: { driftBest: 1e12, wheelieBest: 3, swingJump: -4, __proto__: 5, 'drop me!': 2 },
  };
  const raw = JSON.stringify({ rev: 0, data }).replace('"__proto__":{}', '"__proto__":{"polluted":true}');
  const r = await h.call('PUT', '/api/save', { raw, cookie: s.token });
  assert.equal(r.status, 200);
  const d = r.json.save.data;
  assert.equal(d.v, 1);
  assert.equal(d.admin, undefined);
  assert.ok(d.profile.progress.moneyEarned <= maxEarned(h.now()), 'no money nobody could earn');
  assert.equal(d.profile.progress.moneySpent, 0);
  assert.ok(d.profile.progress.stars <= maxStars(h.now()));
  assert.equal(d.profile.progress.swingJump, undefined, 'an unbelievable record is dropped');
  assert.equal(d.profile.progress.crowBits, (1 << 24) - 1, 'only crows that exist');
  assert.equal(d.profile.progress.ok, 3);
  assert.equal(d.profile.progress['bad key!'], undefined);
  assert.equal(d.profile.progress.nested, undefined);
  assert.deepEqual(d.profile.equipped, [], 'nothing unlocked, nothing worn');
  assert.equal(d.character, undefined);
  assert.ok(!/[<>]/.test(d.name) && d.name.length <= 16, d.name);
  assert.equal(Object.hasOwn(d.story, 'constructor'), false);
  assert.equal(d.story.fn.length, 500);
  assert.deepEqual(d.story.flags, { met_yusuf: true });
  assert.deepEqual(d.records, { wheelieBest: 3 });
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  // money spent never goes back down, even if a later save leaves it out
  h.advance(6000);
  const spent = await h.call('PUT', '/api/save', { body: { rev: 1, data: { profile: { progress: { moneySpent: 500, moneyEarned: 0 } } } }, cookie: s.token });
  h.advance(6000);
  const wiped = await h.call('PUT', '/api/save', { body: { rev: spent.json.save.rev, data: { profile: { progress: {} } } }, cookie: s.token });
  assert.equal(wiped.json.save.data.profile.progress.moneySpent, 500);
  h.advance(6000);
  const lower = await h.call('PUT', '/api/save', { body: { rev: wiped.json.save.rev, data: { profile: { progress: { moneySpent: 0 } } } }, cookie: s.token });
  assert.equal(lower.json.save.data.profile.progress.moneySpent, 500);
});

test('saves over 48 KiB (or a section over its cap) are refused', async () => {
  const h = harness();
  const s = await h.signup('Hoarder');
  const story = {};
  for (let i = 0; i < 199; i++) story[`k${i}`] = 'x'.repeat(200);
  const r = await h.call('PUT', '/api/save', { body: { rev: 0, data: { story } }, cookie: s.token });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'bad_save');
  assert.equal(sanitiseSave('nope'), null);
  assert.equal(sanitiseSave([1, 2]), null);
  assert.equal((await h.call('PUT', '/api/save', { body: { rev: 0, data: [1] }, cookie: s.token })).json.error, 'bad_save');
  assert.equal((await h.call('GET', '/api/me', { cookie: s.token })).json.save.rev, 0);
});

/* ------------------------------------------------------------------ guest claim */

test('signing up claims the guest token profile (fair-played) once, then deletes it', async () => {
  const h = harness();
  const token = rnd(16);
  h.legacy.set(token, { progress: { onceBounceWins: 4, moneyEarned: 500000, stars: 1e9 }, equipped: [], name: 'Guesty', character: 'shep' });
  const a = await h.signup('Claimer', PW, { guestToken: token });
  assert.equal(a.status, 201);
  assert.equal(a.json.save.data.profile.progress.onceBounceWins, 4);
  assert.ok(a.json.save.data.profile.progress.moneyEarned <= maxEarned(h.now()));
  assert.ok(a.json.save.data.profile.progress.stars <= maxStars(h.now()));
  assert.equal(a.json.save.data.profile.name, undefined, 'profile is just progress + equipped');
  assert.equal(h.legacy.has(token), false, 'deleted from the token');
  const b = await h.signup('Claimer2', PW, { guestToken: token });
  assert.equal(b.status, 201);
  assert.deepEqual(b.json.save.data.profile.progress, {}, 'nothing left to claim twice');
  // only lobbies write a token's profile (progress the server saw earned), so the claim is the account's verified too
  const ver = h.store.verified(a.json.user.id);
  assert.equal(ver.progress.onceBounceWins, 4);
  assert.ok(ver.progress.moneyEarned <= maxEarned(h.now()));
  assert.ok(ver.progress.stars <= maxStars(h.now()));
  assert.deepEqual(h.store.verified(b.json.user.id), null, 'nothing claimed twice');
  // a token the Profiles DO says is already claimed brings nothing
  const spent = rnd(16);
  h.legacy.set(spent, { claimed: true });
  const d = await h.signup('Claimer4', PW, { guestToken: spent });
  assert.deepEqual(d.json.save.data.profile.progress, {});
  assert.equal(h.store.verified(d.json.user.id), null);
  // a bad token shape is ignored, not looked up
  const c = await h.signup('Claimer3', PW, { guestToken: '../p:x' });
  assert.equal(c.status, 201);
});

test('two sign-ups racing for one name: one 201, one 409', async () => {
  const h = harness();
  const [a, b] = await Promise.all([h.signup('Twinny'), h.signup('TWINNY', PW, { ip: '9.9.9.9' })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(h.store.users.size, 1);
});

/* ------------------------------------------------------------------ deleting */

test('deleting an account: needs the password; then it is all gone', async () => {
  const h = harness();
  const s = await h.signup('Leaver');
  const other = await h.login('Leaver');
  await h.call('PUT', '/api/save', { body: { rev: 0, data: { profile: { progress: { ok: 1 } } } }, cookie: s.token });
  h.svc.saveProfile(s.json.user.id, { progress: { onceBounceWins: 1 }, equipped: [] });
  const wrong = await h.call('DELETE', '/api/account', { body: { password: 'not my password' }, cookie: s.token });
  assert.equal(wrong.status, 401);
  assert.equal((await h.call('DELETE', '/api/account', { body: { password: PW } })).status, 401, 'signed out');
  const ok = await h.call('DELETE', '/api/account', { body: { password: PW }, cookie: s.token });
  assert.equal(ok.status, 204);
  assert.match(ok.setCookie[0], /Max-Age=0/);
  const id = s.json.user.id;
  assert.equal(h.store.user(id), null);
  assert.equal(h.store.save(id), null);
  assert.equal(h.store.verified(id), null);
  assert.equal([...h.store.sessions.values()].filter((x) => x.userId === id).length, 0);
  assert.equal((await h.call('GET', '/api/me', { cookie: other.token })).status, 401);
  assert.equal((await h.login('Leaver')).status, 401);
  assert.equal((await h.signup('leaver', PW, { ip: '4.4.4.4' })).status, 201, 'the name is free again');
});

/* ------------------------------------------------------------------ the lobby */

/** A lobby (room.js) wired to the service as server/worker.js and dev.mjs wire it. */
function lobby(svc, profiles = new Map()) {
  const room = new Room('CROW-ACCT2', {
    profiles: { load: async (k) => profiles.get(k) ?? null, save: async (k, d) => { profiles.set(k, structuredClone(d)); } },
    accounts: { load: async (id) => svc.loadProfile(id), save: async (id, p) => svc.saveProfile(id, p) },
    now: () => svc.now(),
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
  });
  const join = async (name, { accountId = null, ...extra } = {}) => {
    const c = { inbox: [], send: (s) => c.inbox.push(JSON.parse(s)), close: () => {} };
    c.last = (type) => [...c.inbox].reverse().find((m) => m.t === type);
    room.connect(c, { accountId });
    await room.message(c, JSON.stringify({ t: 'hello', name, character: 'paddy', create: true, ...extra }));
    return c;
  };
  return { room, join, profiles };
}

test('lobby: a signed-in player is welcomed by account and loads verified progress, not their own save', async () => {
  const h = harness();
  const s = await h.signup('Lobbyist');
  const id = s.json.user.id;
  // their own (client) copy claims big records…
  await h.call('PUT', '/api/save', { body: { rev: 0, data: { profile: { progress: { swingJump: 140, onceBounceWins: 999, stars: 50 }, equipped: [] } } }, cookie: s.token });
  const { join } = lobby(h.svc);
  const a = await join('Lob', { accountId: id });
  const w = a.last('welcome');
  assert.deepEqual(w.account, { username: 'Lobbyist' });
  assert.deepEqual(w.profile.progress, {}, 'the lobby starts from verified, which is empty');
  // …and another player sees none of them
  const b = await join('Other');
  assert.equal(b.last('welcome').account, null);
  const seen = b.last('welcome').players.find((p) => p.name === 'Lobbyist'); // (signed in: the lobby shows the username, not the name sent)
  assert.deepEqual(seen.rec, {});
});

test('lobby: inflated progress PUT over HTTP never reaches verified or other players', async () => {
  const h = harness();
  const s = await h.signup('Faker');
  const id = s.json.user.id;
  h.svc.saveProfile(id, { progress: { onceBounceWins: 2 }, equipped: [] }); // two wins really seen in a lobby
  const before = structuredClone(h.store.verified(id));
  const rev = h.store.save(id).rev;
  const put = await h.call('PUT', '/api/save', {
    body: { rev, data: { profile: { progress: { onceBounceWins: 5000, swingJump: 149, crowBits: 0xffffff, stars: 40 }, equipped: [] } } }, cookie: s.token,
  });
  assert.equal(put.status, 200);
  assert.equal(put.json.save.data.profile.progress.onceBounceWins, 5000, 'their own copy is theirs');
  assert.deepEqual(h.store.verified(id), before, 'verified untouched by PUT');
  const me = await h.call('GET', '/api/me', { cookie: s.token });
  assert.deepEqual(me.json.verified.progress, { onceBounceWins: 2 });
  const { join } = lobby(h.svc);
  const a = await join('Faker', { accountId: id });
  assert.deepEqual(a.last('welcome').profile.progress, { onceBounceWins: 2 });
  const b = await join('Watcher');
  assert.deepEqual(b.last('welcome').players.find((p) => p.name === 'Faker').rec, { onceBounceWins: 2 });
});

test('lobby: a lobby save writes verified and the account save (rev up, so a stale PUT gets 409)', async () => {
  const h = harness();
  const s = await h.signup('Roomer');
  const id = s.json.user.id;
  const put = await h.call('PUT', '/api/save', { body: { rev: 0, data: { profile: { progress: { localOnly: 7 }, equipped: [] }, name: 'Roomy' } }, cookie: s.token });
  const { room, join, profiles } = lobby(h.svc);
  const a = await join('Roomy', { accountId: id, token: rnd(16) });
  // (anti-cheat, server/fairplay.js witnessed: wins and games only rise as fast as anyone could play them, so be in the lobby a while first)
  h.advance(5 * 60000);
  await room.message(a, JSON.stringify({ t: 'save', progress: { onceBounceWins: 3, onceBounceGames: 4 }, equipped: [] }));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(profiles.size, 0, 'nothing written to the guest token store');
  assert.deepEqual(h.store.verified(id).progress, { onceBounceWins: 3, onceBounceGames: 4 });
  const save = h.store.save(id);
  assert.equal(save.rev, put.json.save.rev + 1);
  assert.equal(save.data.profile.progress.localOnly, 7, 'what the browser PUT is kept (merged)');
  assert.equal(save.data.profile.progress.onceBounceWins, 3);
  assert.equal(save.data.name, 'Roomy');
  h.advance(6000);
  const stale = await h.call('PUT', '/api/save', { body: { rev: put.json.save.rev, data: { profile: { progress: {} } } }, cookie: s.token });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.save.data.profile.progress.onceBounceWins, 3);
  // a lobby save can't wind verified back (two lobbies at once: the higher stays)
  h.svc.saveProfile(id, { progress: { onceBounceWins: 1 }, equipped: [] });
  assert.equal(h.store.verified(id).progress.onceBounceWins, 3);
});

test('lobby: guests keep the token path; hello can’t claim an account', async () => {
  const h = harness();
  const s = await h.signup('Victim');
  const id = s.json.user.id;
  h.svc.saveProfile(id, { progress: { onceBounceWins: 9 }, equipped: [] });
  const profiles = new Map();
  const guestToken = rnd(16);
  profiles.set(guestToken, { progress: { onceBounceWins: 1 }, equipped: [] });
  const { room, join } = lobby(h.svc, profiles);
  const g = await join('Guest', { token: guestToken, accountId: undefined, account: { id }, accountId_: id, userId: id });
  assert.equal(g.last('welcome').account, null);
  assert.deepEqual(g.last('welcome').profile.progress, { onceBounceWins: 1 });
  await room.message(g, JSON.stringify({ t: 'save', progress: { onceBounceWins: 1 }, equipped: [] }));
  room.remove(room.players.get(g.last('welcome').id), 'left');
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(profiles.has(guestToken));
  assert.equal(h.store.verified(id).progress.onceBounceWins, 9, 'untouched');
  // the account player's token, replayed by a connection that isn't signed in as them, doesn't get their slot
  const tok = rnd(16);
  const v = await join('Victim', { accountId: id, token: tok });
  const thief = await join('Thief', { token: tok });
  const tw = thief.last('welcome');
  assert.notEqual(tw.id, v.last('welcome').id);
  assert.notEqual(tw.token, tok);
  assert.equal(tw.account, null);
  // and the real player reconnecting with it does
  const back = await join('Victim', { accountId: id, token: tok });
  assert.equal(back.last('welcome').id, v.last('welcome').id);
});

test('the Worker’s /room headers: a client X-Account-Id is dropped; only a real session cookie from this site sets it', async () => {
  const h = harness();
  const s = await h.signup('Socket');
  const resolve = (t) => h.svc.resolveSession(t);
  const ws = (headers) => new Request(`${ORIGIN}/room/CROW-ABCDE`, { headers: { upgrade: 'websocket', ...headers } });
  const spoofed = await lobbyHeaders(ws({ 'x-account-id': s.json.user.id, origin: ORIGIN }), resolve);
  assert.equal(spoofed.get('x-account-id'), null);
  const real = await lobbyHeaders(ws({ cookie: `other=1; cw_session=${s.token}`, origin: ORIGIN, 'x-account-id': 'someone-else' }), resolve);
  assert.equal(real.get('x-account-id'), s.json.user.id);
  assert.equal(real.get('cookie'), null, 'the cookie isn’t passed on to the lobby');
  const crossSite = await lobbyHeaders(ws({ cookie: `cw_session=${s.token}`, origin: 'https://evil.example' }), resolve);
  assert.equal(crossSite.get('x-account-id'), null);
  const noOrigin = await lobbyHeaders(ws({ cookie: `cw_session=${s.token}` }), resolve);
  assert.equal(noOrigin.get('x-account-id'), null);
  const forged = await lobbyHeaders(ws({ cookie: `cw_session=${'A'.repeat(43)}`, origin: ORIGIN }), resolve);
  assert.equal(forged.get('x-account-id'), null);
  h.advance(SESSION_MS + 1);
  const expired = await lobbyHeaders(ws({ cookie: `cw_session=${s.token}`, origin: ORIGIN }), resolve);
  assert.equal(expired.get('x-account-id'), null);
});

/* ------------------------------------------------------------------ the SQL store */

test('SqlStore (the Durable Object’s tables) behaves as MemoryStore', async (t) => {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return t.skip('node:sqlite not in this Node'); }
  const db = new DatabaseSync(':memory:');
  // the DO's ctx.storage.sql.exec(query, ...bindings) → cursor with toArray()
  const sql = { exec: (q, ...b) => { const rows = db.prepare(q).all(...b); return { toArray: () => rows }; } };
  const h = harness({ store: new SqlStore(sql) });
  const s = await h.signup('Sqlite_Sam');
  assert.equal(s.status, 201);
  assert.equal((await h.signup('SQLITE_SAM', PW, { ip: '5.5.5.5' })).status, 409);
  assert.equal((await h.login('sqlite_sam')).status, 200);
  const put = await h.call('PUT', '/api/save', { body: { rev: 0, data: { profile: { progress: { ok: 1 } }, story: { a: [1, 2] } } }, cookie: s.token });
  assert.equal(put.json.save.rev, 1);
  assert.deepEqual((await h.call('GET', '/api/me', { cookie: s.token })).json.save, put.json.save);
  h.svc.saveProfile(s.json.user.id, { progress: { onceBounceWins: 2 }, equipped: [] });
  assert.deepEqual((await h.call('GET', '/api/me', { cookie: s.token })).json.verified.progress, { onceBounceWins: 2 });
  assert.equal((await h.call('PUT', '/api/save', { body: { rev: 1, data: {} }, cookie: s.token })).status, 409);
  const r = await h.call('POST', '/api/auth/recover', { body: { username: 'Sqlite_Sam', recoveryCode: s.json.recoveryCode, newPassword: 'another password' } });
  assert.equal(r.status, 200);
  assert.equal((await h.call('GET', '/api/me', { cookie: s.token })).status, 401);
  h.advance(SESSION_MS + 3600001);
  await h.call('GET', '/api/me', {}); // (prunes expired sessions and old rate rows)
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0);
  const fresh = await h.login('Sqlite_Sam', 'another password', { ip: '6.6.6.6' });
  assert.equal((await h.call('DELETE', '/api/account', { body: { password: 'another password' }, cookie: fresh.token })).status, 204);
  for (const table of ['users', 'sessions', 'saves', 'verified']) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, table);
});

/* ------------------------------------------------------------------ export */

test('export: everything kept about you, and no secrets', async () => {
  const h = harness();
  const s = await h.signup('Exporter');
  await h.login('Exporter');
  await h.call('PUT', '/api/save', { body: { rev: 0, data: { profile: { progress: { ok: 2 } }, name: 'Ex' } }, cookie: s.token });
  h.svc.saveProfile(s.json.user.id, { progress: { onceBounceWins: 1 }, equipped: [] });
  assert.equal((await h.call('GET', '/api/account/export', {})).status, 401);
  const r = await h.call('GET', '/api/account/export', { cookie: s.token, origin: null, type: null });
  assert.equal(r.status, 200);
  assert.equal(r.json.user.username, 'Exporter');
  assert.equal(r.json.save.data.name, 'Ex');
  assert.deepEqual(r.json.verified.progress, { onceBounceWins: 1 });
  assert.equal(r.json.sessions.length, 2);
  assert.equal(r.json.sessions.filter((x) => x.current).length, 1);
  const text = JSON.stringify(r.json);
  const u = h.store.userByLower('exporter');
  for (const secret of [u.pass, u.recovery, s.token, ...h.store.sessionsOf(u.id).map((x) => x.hash)]) assert.ok(!text.includes(secret));
  assert.ok(!/pbkdf2|hash/i.test(text));
});
