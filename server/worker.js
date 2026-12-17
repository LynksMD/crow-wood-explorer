// Cloudflare Worker + Durable Objects: the free online host for lobbies (see docs/online.md).
//   /room/<code>  WebSocket into that lobby (one Durable Object per lobby code)
//   /api/*        player accounts (one Durable Object, server/accounts.js; docs/accounts.md)
//   /health       "ok"
//   anything else the built game (dist/), served as static assets
import { DurableObject } from 'cloudflare:workers';
import { Room } from './room.js';
import { AccountService, SqlStore, lobbyHeaders } from './accounts.js';
import { ROOM_CODE } from '../shared/protocol.js';

const accountsOf = (env) => env.ACCOUNTS.get(env.ACCOUNTS.idFromName('accounts'));

export class LobbyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const store = env.PROFILES.get(env.PROFILES.idFromName('profiles'));
    const accounts = accountsOf(env);
    this.room = new Room('lobby', {
      profiles: { load: (token) => store.load(token), save: (token, data) => store.save(token, data) },
      accounts: { load: (id) => accounts.loadProfile(id), save: (id, profile) => accounts.saveProfile(id, profile) },
      log: (...a) => console.log(...a),
    });
  }

  async fetch(request) {
    this.room.code = new URL(request.url).pathname.split('/').pop();
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const conn = {
      send: (s) => server.send(s),
      close: (code, reason) => server.close(code, reason),
    };
    // (accountId is set by the Worker below from the session cookie; any the client sent was removed there)
    if (!this.room.connect(conn, { accountId: request.headers.get('x-account-id') })) return new Response(null, { status: 101, webSocket: client }); // (closed: lobby busy)
    server.addEventListener('message', (e) => { if (typeof e.data === 'string') this.room.message(conn, e.data); });
    server.addEventListener('close', (e) => {
      // answer the close handshake, or the browser waits a long time before it can reconnect
      try { server.close(1000, 'bye'); } catch { /* already closed */ }
      this.room.disconnect(conn, e.code === 1000 && e.reason === 'leave');
    });
    server.addEventListener('error', () => this.room.disconnect(conn));
    return new Response(null, { status: 101, webSocket: client });
  }
}

/**
 * Saved progress and equipped items, keyed by each player's private token. A token claimed into an account
 * (take) is marked `x:`: it loads as { claimed: true } (the lobby gives that browser a new token) and is never
 * saved to again, so a lobby that still had the guest can't write it back for a second account to claim.
 */
export class Profiles extends DurableObject {
  async load(token) {
    if (await this.ctx.storage.get(`x:${token}`)) return { claimed: true };
    return (await this.ctx.storage.get(`p:${token}`)) ?? null;
  }

  async save(token, data) {
    if (await this.ctx.storage.get(`x:${token}`)) return;
    await this.ctx.storage.put(`p:${token}`, data);
  }

  /** A guest's profile, deleted as it's read: claimed into a new account (only once). */
  async take(token) {
    const data = (await this.ctx.storage.get(`p:${token}`)) ?? null;
    await this.ctx.storage.put(`x:${token}`, 1);
    if (data) await this.ctx.storage.delete(`p:${token}`);
    return data;
  }
}

/** Player accounts, sessions and synced saves (server/accounts.js) on this object's SQLite storage. */
export class Accounts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const profiles = env.PROFILES.get(env.PROFILES.idFromName('profiles'));
    this.service = new AccountService({
      store: new SqlStore(ctx.storage.sql),
      legacy: { take: (token) => profiles.take(token) },
      log: (...a) => console.log(...a),
    });
  }

  fetch(request) { return this.service.handle(request); }
  resolveSession(token) { return this.service.resolveSession(token); }
  loadProfile(userId) { return this.service.loadProfile(userId); }
  saveProfile(userId, profile) { return this.service.saveProfile(userId, profile); }
}

/** true when `limiter` (a Workers rate limit binding) says this address is going too fast. Fails open. */
async function tooFast(limiter, request) {
  if (!limiter) return false;
  try {
    const { success } = await limiter.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
    return !success;
  } catch { return false; } // (the limiter being down mustn't stop anyone playing)
}


/** Sign-up, log-in and recovery: AUTH_LIMIT per address first (cheap, per colo), then the Accounts DO's exact counts. */
const AUTH_PATHS = new Set(['/api/auth/signup', '/api/auth/login', '/api/auth/recover']);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/room\/([A-Z0-9-]+)$/);
    if (m) {
      if (!ROOM_CODE.test(m[1])) return new Response('Bad lobby code', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      // one address can't open lobby connections faster than JOIN_LIMIT allows (wrangler.jsonc "ratelimits"):
      // stops a script guessing lobby codes or flooding the lobby servers and the free plan's daily limits
      if (await tooFast(env.JOIN_LIMIT, request)) return new Response('Slow down', { status: 429 });
      // who's signed in comes only from here: a client-sent X-Account-Id is dropped, and so is the cookie
      const headers = await lobbyHeaders(request, (token) => accountsOf(env).resolveSession(token).catch((err) => {
        console.log('session lookup failed', err); // (play on as a guest)
        return null;
      }));
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(new Request(request, { headers }));
    }
    // accounts: before (and exempt from) any site-wide limit; sign-in attempts have their own, AUTH_LIMIT
    if (url.pathname.startsWith('/api/')) {
      if (request.method === 'POST' && AUTH_PATHS.has(url.pathname) && await tooFast(env.AUTH_LIMIT, request)) {
        return Response.json({ error: 'rate_limited', message: 'Too many tries. Wait a minute and try again.' }, { status: 429, headers: { 'cache-control': 'no-store' } });
      }
      return accountsOf(env).fetch(request);
    }
    // The game's own files never get here (Cloudflare serves them straight from dist/, free and unlimited);
    // only /health and missing paths do, and each of those counts against the free plan's 100,000 a day
    if (await tooFast(env.SITE_LIMIT, request)) return new Response('Slow down', { status: 429 });
    if (url.pathname === '/health') return new Response('ok');
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
};
