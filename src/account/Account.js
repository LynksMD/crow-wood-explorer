/**
 * Player accounts on the client (the accounts contract, ACCOUNTS-CONTRACT.md: username +
 * password, a recovery code, amendments 1 and 4): signing up, in and out, and keeping the
 * SaveStore (SaveStore.js) in step with the server's copy. Progress belongs to the account:
 *  - signing up moves this browser's guest progress into the new account (it's the same person who
 *    just played), and the browser's guest starts fresh after log-out, so it isn't in both places
 *  - logging in (or recovering) loads only that account's progress. Whatever this browser had as a
 *    guest isn't mixed in: it's put aside and comes back on log-out. So nobody's progress leaks into
 *    someone else's account on a shared computer
 *
 * The session is an HttpOnly cookie that this code never sees: every request is a same-origin
 * fetch with credentials: 'same-origin'.
 *
 * Syncing, while signed in:
 *  - a change to the save → a PUT /api/save a couple of seconds later, never more than one per
 *    5 s (the server's limit), and straight away (fetch keepalive) when the page is hidden or closed
 *  - 409: the server's copy is newer (a lobby saved to it, or another device): merge with the
 *    contract's rules and try once more
 *  - 200: the server's sanitised copy comes back. Values we haven't changed since sending take
 *    the server's value, so a number fairplay clamped isn't pushed again and again
 *  - no network or a 5xx: state 'offline', try again after 2 s, 5 s, 10 s, 30 s, then every 60 s
 *  - 401: the session's gone. Unsynced progress is kept for that player's next log-in, and the
 *    browser goes back to its guest save
 * Local progress is never thrown away: the save is in localStorage before any request is made.
 *
 * Events: 'change' whenever user, state or lastSyncedAt changes. The SaveStore fires 'replace'
 * when the save is swapped (log-in, log-out, the server's copy), for the game to re-read.
 */
import { getSaveStore, browserStorage } from './SaveStore.js';
import { cleanSave, mergeSaves, adoptServer, saveEquals, toMs } from './saveData.js';

export const MIN_PUT_GAP = 5000; // ms between PUT /api/save (server: 1 per 5 s, bursts of 3)
export const DEBOUNCE = 2000; // ms after a change before it's sent
export const BACKOFF = [2000, 5000, 10000, 30000, 60000];
const TOKEN_KEY = 'explorer.token';

const OFFLINE_MSG = 'Can\'t reach the server. Check your connection and try again.';

export class AccountError extends Error {
  constructor(code, message = code, status = 0) {
    super(message);
    this.name = 'AccountError';
    this.code = code;
    this.status = status;
  }
}

export class Account extends EventTarget {
  /**
   * Everything is injectable for the tests; in the game it's just `new Account()`.
   * @param {{ store?, fetch?, storage?, now?, timers?, win?, doc?, base? }} [opts]
   */
  constructor({
    store = getSaveStore(),
    fetch = (...a) => globalThis.fetch(...a),
    storage = browserStorage(),
    now = () => Date.now(),
    timers = globalThis,
    win = globalThis.window ?? null,
    doc = globalThis.document ?? null,
    base = '',
  } = {}) {
    super();
    Object.assign(this, { store, fetch, storage, now, timers, win, doc, base });
    /** @type {null | { id: string, username: string, createdAt: any }} */
    this.user = null;
    /** @type {'guest'|'signed-in'|'syncing'|'offline'|'error'} */
    this.state = 'guest';
    this.lastSyncedAt = null;
    /** Read-only, from GET /api/me: the server-only lobby-witnessed { progress, equipped } (contract amendment 1). Never sent back. */
    this.verified = null;
    this.lastError = null; // the last AccountError from syncing (not from the calls that throw)
    this._timer = null;
    this._timerAt = 0;
    this._lastPutAt = -Infinity;
    this._backoff = 0;
    this._inflight = null;
    this._confirmed = false; // the server has said who we are this session
    this._listening = false;
    this._initPromise = null;
  }

  /* ================================================================ public */

  /** GET /api/me. Never throws, never blocks play: a guest until the server answers. */
  init() {
    if (this._initPromise) return this._initPromise;
    this._listen();
    const m = this.store.meta;
    if (m.owner) {
      // signed in last time: show that straight away, then check
      this.user = { id: m.owner, username: m.username ?? null, createdAt: m.createdAt ?? null };
      this.lastSyncedAt = m.syncedAt ?? null;
      this._set('syncing');
    } else {
      // never signed in in this browser (sign-up and log-in are what set m.owner, alongside the cookie): a guest,
      // with no GET /api/me. Its 401 would be a console error on every guest's page load, and a request to the
      // accounts server (free plan limits) for nothing.
      this._set('guest');
      return (this._initPromise = Promise.resolve());
    }
    return (this._initPromise = this._checkMe());
  }

  /**
   * Makes an account and signs in. The guest's progress (this browser's save, and the lobby
   * token's profile via guestToken) moves into it: after log-out this browser is a fresh guest.
   * (The UI checks the "type it again" password field; the server only gets one.)
   * @returns {Promise<{ recoveryCode: string }>} shown once: the only way back in without the password
   */
  async signUp(username, password) {
    let guestToken = null;
    try { guestToken = this.storage?.getItem(TOKEN_KEY) || null; } catch { /* private mode */ }
    const body = { username, password };
    if (guestToken && /^[a-f0-9]{32}$/.test(guestToken)) body.guestToken = guestToken;
    const r = await this._call('POST', '/api/auth/signup', body);
    await this._adopt(r.user, r.save, r.verified, { claim: true });
    return { recoveryCode: r.recoveryCode };
  }

  /** Signs in to that account's own progress (this browser's guest save is put aside till log-out). */
  async logIn(username, password) {
    const r = await this._call('POST', '/api/auth/login', { username, password });
    await this._adopt(r.user, r.save, r.verified);
  }

  /** Forgot the password: the recovery code sets a new one and signs in. → { recoveryCode } (a new one). */
  async recover(username, recoveryCode, newPassword) {
    const r = await this._call('POST', '/api/auth/recover', { username, recoveryCode: String(recoveryCode).trim().toUpperCase(), newPassword });
    await this._adopt(r.user, r.save, r.verified);
    return { recoveryCode: r.recoveryCode };
  }

  async changePassword(oldPassword, newPassword) {
    const r = await this._call('POST', '/api/auth/password', { oldPassword, newPassword });
    if (r?.user) {
      this.user = { id: r.user.id, username: r.user.username, createdAt: r.user.createdAt ?? null };
      this.store.setMeta({ username: r.user.username });
      this._emit();
    }
  }

  /** Everything the server keeps about you, as JSON (the UI offers it as a download). */
  async exportData() {
    return this._call('GET', '/api/account/export');
  }

  /** Sends what's left to send, signs out, and puts the browser's guest save back. */
  async logOut() {
    if (!this.user) return;
    if (this.store.meta.dirty) { try { await this.syncNow(); } catch { /* kept for next time: stashPending */ } }
    let r;
    try { r = await this._request('POST', '/api/auth/logout', {}); } catch (err) {
      // the cookie would still sign this browser back in, so don't pretend
      throw new AccountError('offline', 'Can\'t reach the server, so you\'re still signed in. Try again when you\'re back online.');
    }
    if (r.status >= 500) throw new AccountError('server_error', 'The server had a problem signing you out. Try again in a moment.', r.status);
    this._toGuest();
  }

  /** Deletes the account and everything saved in it; the browser goes back to its guest save. */
  async deleteAccount(password) {
    await this._call('DELETE', '/api/account', { password });
    const owner = this.store.meta.owner;
    this.store.clearPending(owner);
    this.store.setMeta({ dirty: false });
    this._toGuest();
  }

  /** Sends the save now (waiting out the 5 s limit if it has to). Throws AccountError if it can't. */
  async syncNow() {
    if (!this.user) throw new AccountError('signed_out', 'You\'re not signed in.');
    if (this._inflight) await this._inflight;
    if (!this.store.meta.dirty) return;
    this._clearTimer();
    const wait = this._lastPutAt + MIN_PUT_GAP - this.now();
    if (wait > 0) await new Promise((res) => this.timers.setTimeout(res, wait));
    await this._push();
    if (this.state === 'offline') throw new AccountError('offline', OFFLINE_MSG);
    if (this.state === 'error' && this.lastError) throw this.lastError;
  }

  /** Stops listening and cancels timers (tests, or tearing the game down). */
  dispose() {
    this._clearTimer();
    if (!this._listening) return;
    this._listening = false;
    this.store.removeEventListener('change', this._onChange);
    this.win?.removeEventListener?.('pagehide', this._onHide);
    this.win?.removeEventListener?.('online', this._onOnline);
    this.doc?.removeEventListener?.('visibilitychange', this._onHide);
  }

  /* ================================================================ server */

  async _request(method, path, body, { keepalive = false } = {}) {
    const init = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (keepalive) init.keepalive = true;
    let res;
    try { res = await this.fetch(this.base + path, init); } catch { throw new AccountError('offline', OFFLINE_MSG); }
    let json = null;
    if (res.status !== 204) { try { json = await res.json(); } catch { /* not JSON */ } }
    return { status: res.status, body: json, headers: res.headers };
  }

  /** A request whose failure is thrown to the caller as an AccountError. */
  async _call(method, path, body) {
    const r = await this._request(method, path, body);
    if (r.status >= 200 && r.status < 300) return r.body || {};
    throw errorOf(r);
  }

  async _checkMe() {
    let r;
    try { r = await this._request('GET', '/api/me'); } catch {
      return this._offline(() => this._checkMe());
    }
    if (r.status === 200 && r.body?.user) {
      await this._adopt(r.body.user, r.body.save, r.body.verified);
    } else if (r.status === 401) {
      if (this.store.meta.owner) this._signedOutRemotely();
      else this._set('guest');
    } else {
      // 5xx and the like: the server's having a moment (the dev server has no /api at all: 404)
      if (this.store.meta.owner) return this._offline(() => this._checkMe());
      this._set('guest');
    }
  }

  /**
   * Becomes `user`, whose server save is `save`: after sign-up, log-in, recover or /api/me.
   * claim (sign-up only): the guest's progress moves into the new account. Otherwise the account's
   * own progress is loaded as it is, and the guest save is kept aside for log-out. Our own cached
   * copy of this account merges in only what the server hasn't had yet.
   */
  async _adopt(user, save, verified, { claim = false } = {}) {
    this._listen(); // (in case log-in came before init)
    if (verified !== undefined) this.verified = verified && typeof verified === 'object' ? verified : null;
    const meta = this.store.meta;
    const server = cleanSave(save?.data);
    const rev = Number(save?.rev) || 0;
    const when = { localEquippedAt: meta.equippedAt, remoteUpdatedAt: toMs(save?.updatedAt) };
    let data;
    if (meta.owner === user.id) {
      data = meta.dirty ? mergeSaves(this.store.data, server, when) : server;
    } else if (!meta.owner && claim) {
      // a new account: what was just played as a guest is its progress now (moved, not copied)
      this.store.clearGuest();
      data = mergeSaves(this.store.data, server, when);
    } else if (!meta.owner) {
      // an existing account: its progress only. Keep the guest's aside, and the character they're
      // playing if the account hasn't picked one yet
      const character = this.store.data.character;
      this.store.snapshotGuest();
      data = server.character ? server : { ...server, character };
    } else {
      // another account's copy was cached here: keep what it hadn't sent for its next log-in
      this.store.stashPending();
      data = server;
    }
    const pending = this.store.takePending(user.id);
    if (pending) data = mergeSaves(data, pending.data, { localEquippedAt: 1, remoteUpdatedAt: 0 });
    const dirty = !saveEquals(data, server);
    this.store.replace(data, {
      owner: user.id, username: user.username ?? null, createdAt: user.createdAt ?? null,
      rev, dirty, syncedAt: this.now(),
    }, 'account');
    this.user = { id: user.id, username: user.username ?? null, createdAt: user.createdAt ?? null };
    this.lastSyncedAt = this.now();
    this._confirmed = true;
    this._backoff = 0;
    this._set('signed-in');
    if (dirty) this._schedule(0);
  }

  /** PUT /api/save. */
  _push({ keepalive = false, retried = false } = {}) {
    if (!this.user || !this.store.meta.dirty) return Promise.resolve();
    if (this._inflight) return this._inflight;
    const sent = this.store.snapshot();
    this._lastPutAt = this.now();
    this._clearTimer();
    this._set('syncing');
    let again = null;
    this._inflight = (async () => {
      let r;
      try {
        r = await this._request('PUT', '/api/save', { rev: this.store.meta.rev, data: sent }, { keepalive });
      } catch {
        this._offline(() => this._push());
        return;
      }
      const s = r.body?.save;
      if (r.status === 200 && s) {
        const server = cleanSave(s.data);
        const data = adoptServer(sent, this.store.data, server);
        const dirty = !saveEquals(data, server);
        this.store.replace(data, { rev: Number(s.rev) || 0, dirty, syncedAt: this.now() }, 'sync');
        this.lastSyncedAt = this.now();
        this.lastError = null;
        this._backoff = 0;
        this._confirmed = true;
        this._set('signed-in');
        if (dirty) this._schedule();
      } else if (r.status === 409 && s) {
        const server = cleanSave(s.data);
        const data = mergeSaves(this.store.data, server, { localEquippedAt: this.store.meta.equippedAt, remoteUpdatedAt: toMs(s.updatedAt) });
        const dirty = !saveEquals(data, server);
        this.store.replace(data, { rev: Number(s.rev) || 0, dirty, ...(dirty ? {} : { syncedAt: this.now() }) }, 'sync');
        this._set('signed-in');
        if (!dirty) this.lastSyncedAt = this.now();
        else if (!retried) again = () => this._push({ keepalive, retried: true }); // once
        else this._schedule();
      } else if (r.status === 401) {
        this._signedOutRemotely();
      } else if (r.status === 429) {
        const after = Number(r.headers?.get?.('Retry-After')) * 1000 || MIN_PUT_GAP;
        this._set('signed-in');
        this._schedule(after);
      } else if (r.status >= 500 || r.status === 0) {
        this._offline(() => this._push());
      } else {
        // 400 bad_save and the like: don't loop. The save stays here; the next change tries again.
        this.lastError = errorOf(r);
        this._set('error');
      }
    })().finally(() => { this._inflight = null; });
    return this._inflight.then(() => again?.());
  }

  /* ================================================================ timing */

  _listen() {
    if (this._listening) return;
    this._listening = true;
    this._onChange = () => { if (this.user) this._schedule(); };
    this._onHide = (e) => {
      if (e?.type === 'visibilitychange' && this.doc?.visibilityState !== 'hidden') return;
      if (this.user && this.store.meta.dirty && !this._inflight) this._push({ keepalive: true });
    };
    this._onOnline = () => {
      if (this.state !== 'offline') return;
      this._backoff = 0;
      if (this._confirmed) this._push(); else this._checkMe();
    };
    this.store.addEventListener('change', this._onChange);
    this.win?.addEventListener?.('pagehide', this._onHide);
    this.win?.addEventListener?.('online', this._onOnline);
    this.doc?.addEventListener?.('visibilitychange', this._onHide);
  }

  /** Sends the save in `delay` ms, or as soon after as the server's limit allows. */
  _schedule(delay = DEBOUNCE) {
    if (!this.user) return;
    const now = this.now();
    const at = Math.max(now + delay, this._lastPutAt + MIN_PUT_GAP);
    if (this._timer && this._timerAt <= at) return;
    this._after(at - now, () => this._push());
  }

  _offline(retry) {
    if (!this.user) { this._set('guest'); return; }
    this._set('offline');
    const wait = BACKOFF[Math.min(this._backoff, BACKOFF.length - 1)];
    this._backoff++;
    this._after(wait, retry);
  }

  _after(ms, fn) {
    this._clearTimer();
    this._timerAt = this.now() + ms;
    this._timer = this.timers.setTimeout(() => { this._timer = null; fn(); }, Math.max(0, ms));
  }

  _clearTimer() {
    if (this._timer) this.timers.clearTimeout(this._timer);
    this._timer = null;
  }

  /* ================================================================ state */

  /** The server says we're not signed in (any more). */
  _signedOutRemotely() {
    this.lastError = new AccountError('signed_out', 'You\'ve been signed out. Sign in again to keep saving to your account.', 401);
    this._toGuest();
  }

  _toGuest() {
    this._clearTimer();
    this.store.stashPending(); // (only if there's something the server never got)
    this.store.restoreGuest();
    this.user = null;
    this.lastSyncedAt = null;
    this.verified = null;
    this._confirmed = false;
    this._backoff = 0;
    this._set('guest', true);
  }

  _set(state, force = false) {
    if (state === this.state && !force) { this._emit(); return; }
    this.state = state;
    this._emit();
  }

  _emit() {
    this.dispatchEvent(new Event('change'));
  }
}

function errorOf(r) {
  const code = r.body?.error || (r.status === 401 ? 'signed_out' : r.status === 429 ? 'rate_limited' : r.status >= 500 ? 'server_error' : 'bad_request');
  const fallback = {
    rate_limited: 'Too many tries. Wait a few minutes and try again.',
    server_error: 'The server had a problem. Try again in a moment.',
    signed_out: 'You\'re not signed in.',
  }[code] || 'Something went wrong.';
  return new AccountError(code, r.body?.message || fallback, r.status);
}
