/**
 * DEV ONLY: a stand-in for src/account/Account.js (the SAVE thread builds the real one) with exactly
 * the surface in the accounts contract (amendment 4: the original surface + `verified` + exportData()), so the account screens can be built and screenshotted
 * without the server. Nothing in the production path imports this: main.js only loads it when the
 * build has VITE_FAKE_ACCOUNT set (`VITE_FAKE_ACCOUNT=1 npx vite build`), and Vite drops the import
 * otherwise.
 *
 * Users live in sessionStorage (so a reload keeps you signed in, a new tab doesn't). Ways to make it
 * fail on purpose, to see every error message:
 *   username "taken" (any case)         signUp → username_taken
 *   password "ratelimit"                any call with it → rate_limited
 *   password "origin"                   → bad_origin
 *   fake.offline = true                 every call → offline; state 'offline'
 *   fake.setState('syncing' | 'error')  just sets the state, for screenshots
 */

export class AccountError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

const KEY = 'explorer.fakeAccount';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const code4 = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
const newCode = () => [code4(), code4(), code4(), code4()].join('-');

export class FakeAccount extends EventTarget {
  constructor({ delay = 450 } = {}) {
    super();
    this.delay = delay;
    this.user = null;
    this.verified = null; // (lobby-verified progress, read-only: amendment 1)
    this.state = 'guest';
    this.lastSyncedAt = null;
    this.offline = false;
    this.db = this.load();
  }

  load() {
    try { return JSON.parse(sessionStorage.getItem(KEY)) || { users: {}, session: null }; } catch { return { users: {}, session: null }; }
  }

  persist() {
    try { sessionStorage.setItem(KEY, JSON.stringify(this.db)); } catch { /* private mode */ }
  }

  emit() {
    this.dispatchEvent(new Event('change'));
  }

  setState(state) {
    this.state = state;
    this.emit();
  }

  async call(password) {
    await wait(this.delay);
    if (this.offline) throw new AccountError('offline', 'No connection');
    if (password === 'ratelimit') throw new AccountError('rate_limited', 'Too many attempts');
    if (password === 'origin') throw new AccountError('bad_origin', 'Bad origin');
  }

  signIn(rec) {
    this.user = { id: rec.id, username: rec.username, createdAt: rec.createdAt };
    this.db.session = rec.username.toLowerCase();
    this.persist();
    this.verified = { progress: {}, equipped: [] };
    this.state = 'signed-in';
    this.lastSyncedAt = Date.now();
    this.emit();
  }

  async init() {
    await wait(this.delay / 3);
    const rec = this.db.session && this.db.users[this.db.session];
    if (rec) this.signIn(rec);
    else this.emit();
  }

  async signUp(username, password) {
    await this.call(password);
    const lower = username.toLowerCase();
    if (!/^[a-zA-Z0-9_]{3,16}$/.test(username)) throw new AccountError('bad_username', 'Bad username');
    if (password.length < 8) throw new AccountError('bad_password', 'Bad password');
    if (lower === 'taken' || this.db.users[lower]) throw new AccountError('username_taken', 'Taken');
    const recoveryCode = newCode();
    const rec = { id: Math.random().toString(36).slice(2), username, password, recoveryCode, createdAt: Date.now() };
    this.db.users[lower] = rec;
    this.signIn(rec);
    return { recoveryCode };
  }

  async logIn(username, password) {
    await this.call(password);
    const rec = this.db.users[username.toLowerCase()];
    if (!rec || rec.password !== password) throw new AccountError('bad_credentials', 'Wrong username or password');
    this.signIn(rec);
  }

  async logOut() {
    await this.call();
    this.db.session = null;
    this.persist();
    this.user = null;
    this.verified = null; // (lobby-verified progress, read-only: amendment 1)
    this.state = 'guest';
    this.lastSyncedAt = null;
    this.emit();
  }

  async recover(username, recoveryCode, newPassword) {
    await this.call(newPassword);
    const rec = this.db.users[username.toLowerCase()];
    if (!rec || rec.recoveryCode !== recoveryCode.toUpperCase()) throw new AccountError('bad_credentials', 'Wrong username or code');
    rec.password = newPassword;
    rec.recoveryCode = newCode();
    this.signIn(rec);
    return { recoveryCode: rec.recoveryCode };
  }

  async changePassword(oldPassword, newPassword) {
    await this.call(newPassword);
    const rec = this.user && this.db.users[this.user.username.toLowerCase()];
    if (!rec) throw new AccountError('signed_out', 'Signed out');
    if (rec.password !== oldPassword) throw new AccountError('bad_credentials', 'Wrong password');
    rec.password = newPassword;
    this.persist();
  }

  async deleteAccount(password) {
    await this.call(password);
    const lower = this.user?.username.toLowerCase();
    const rec = lower && this.db.users[lower];
    if (!rec) throw new AccountError('signed_out', 'Signed out');
    if (rec.password !== password) throw new AccountError('bad_credentials', 'Wrong password');
    delete this.db.users[lower];
    this.db.session = null;
    this.persist();
    this.user = null;
    this.verified = null; // (lobby-verified progress, read-only: amendment 1)
    this.state = 'guest';
    this.lastSyncedAt = null;
    this.emit();
  }

  async exportData() {
    await this.call();
    if (!this.user) throw new AccountError('signed_out', 'Signed out');
    const { password, recoveryCode, ...rec } = this.db.users[this.user.username.toLowerCase()];
    return { user: rec, save: { rev: 0, data: { v: 1 }, updatedAt: this.lastSyncedAt }, verified: this.verified, sessions: [{ created: rec.createdAt, lastSeen: Date.now() }] };
  }

  async syncNow() {
    if (!this.user) return;
    this.state = 'syncing';
    this.emit();
    await wait(this.delay * 2);
    if (this.offline) { this.state = 'offline'; this.emit(); return; }
    this.state = 'signed-in';
    this.lastSyncedAt = Date.now();
    this.emit();
  }
}
