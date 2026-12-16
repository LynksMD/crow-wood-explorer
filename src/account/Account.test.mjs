import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, AccountError, MIN_PUT_GAP } from './Account.js';
import { SaveStore, KEYS } from './SaveStore.js';
import { cleanSave, emptySave } from './saveData.js';
import { MemoryStorage, FakeClock, fakeServer, offline, settle } from './testkit.mjs';

const USER = { id: 'u_abc', username: 'Paddy', createdAt: 1 };
const TOKEN = 'a'.repeat(32);

/** A browser with a guest save, a fake clock and a fake server. */
function setup({ guest = {}, routes = {}, storage = new MemoryStorage({ 'explorer.token': TOKEN }) } = {}) {
  const clock = new FakeClock();
  const store = new SaveStore({ storage, now: clock.now });
  for (const [k, v] of Object.entries(guest)) store.set(k, v);
  const server = fakeServer({ 'GET /api/me': () => ({ status: 401, body: { error: 'signed_out' } }), ...routes });
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  const account = new Account({ store, fetch: server.fetch, storage, now: clock.now, timers: clock.timers, win, doc });
  return { clock, store, server, account, storage, win, doc };
}

const saveOf = (data, rev = 0, updatedAt = 0) => ({ rev, data: cleanSave({ ...emptySave(), ...data }), updatedAt });
const progress = (p, equipped = []) => ({ profile: { progress: p, equipped } });
const puts = (server) => server.calls.filter((c) => c.key === 'PUT /api/save');

/** A server that accepts PUTs, raising rev, and can sanitise what it stores. */
function saveRoute(state, sanitise = (d) => d) {
  return (body) => {
    if (body.rev !== state.rev) return { status: 409, body: { error: 'conflict', save: { rev: state.rev, data: state.data, updatedAt: 5 } } };
    state.rev++;
    state.data = sanitise(body.data);
    return { status: 200, body: { save: { rev: state.rev, data: state.data, updatedAt: 6 } } };
  };
}

test('init: never signed in here, a guest without asking the server; requests are same-origin JSON', async () => {
  const { account, server } = setup({ routes: { 'POST /api/auth/login': () => ({ status: 401, body: { error: 'bad_credentials', message: 'Wrong username or password.' } }) } });
  await account.init();
  assert.equal(account.state, 'guest');
  assert.equal(account.user, null);
  assert.equal(server.calls.length, 0); // (no GET /api/me: its 401 would be a console error on every guest's page load)
  await assert.rejects(account.logIn('Paddy', 'nope'));
  assert.equal(server.calls[0].init.credentials, 'same-origin');
});

test('init: no network as a guest stays a guest (play is never blocked)', async () => {
  const { account } = setup({ routes: { 'GET /api/me': offline } });
  await account.init();
  assert.equal(account.state, 'guest');
});

test('sign-up sends the guest token and moves the guest progress into the new account (not copied: a fresh guest after log-out)', async () => {
  const state = { rev: 0, data: null };
  const { account, server, store, storage, clock } = setup({
    guest: { ...progress({ moneyEarned: 500, crowBits: 1 }), name: 'Paddy' },
    routes: {
      'POST /api/auth/signup': () => ({ status: 201, body: { user: USER, recoveryCode: 'K7QM-2XPA-9FDR-HT4W', save: saveOf(progress({ crowBits: 2 })) } }),
      'PUT /api/save': saveRoute(state),
      'POST /api/auth/logout': () => ({ status: 204 }),
    },
  });
  storage.setItem('explorer.profile', JSON.stringify({ progress: { moneyEarned: 400 }, equipped: [] })); // (from before accounts)
  await account.init();
  const r = await account.signUp('Paddy', 'correct horse');
  assert.deepEqual(r, { recoveryCode: 'K7QM-2XPA-9FDR-HT4W' });
  assert.deepEqual(server.calls.find((c) => c.key === 'POST /api/auth/signup').body, { username: 'Paddy', password: 'correct horse', guestToken: TOKEN });
  assert.equal(account.state, 'signed-in');
  assert.equal(account.user.username, 'Paddy');
  assert.equal(store.get('profile').progress.crowBits, 3); // the guest's crow and the claimed token profile's
  assert.equal(store.get('profile').progress.moneyEarned, 500);
  assert.equal(storage.getItem(KEYS.guestSave), null, 'no guest copy left behind: it moved');
  assert.equal(storage.getItem('explorer.profile'), null, 'the old pre-account keys went with it');
  // the merged save differs from the server's, so it's sent
  await clock.advance(100);
  assert.equal(puts(server).length, 1);
  assert.equal(state.data.profile.progress.crowBits, 3);
  assert.equal(store.meta.dirty, false);
  // log out: this browser is a fresh guest, and stays one after a reload
  await account.logOut();
  assert.equal(store.get('profile').progress.moneyEarned ?? 0, 0);
  assert.equal(new SaveStore({ storage }).get('profile').progress.moneyEarned ?? 0, 0);
});

test('sign-up errors are AccountErrors with the API code, and nothing changes', async () => {
  const { account, store } = setup({
    guest: { name: 'Guest' },
    routes: { 'POST /api/auth/signup': () => ({ status: 409, body: { error: 'username_taken', message: 'That name is taken.' } }) },
  });
  await assert.rejects(account.signUp('Paddy', 'password1'), (e) => e instanceof AccountError && e.code === 'username_taken' && e.status === 409 && e.message === 'That name is taken.');
  assert.equal(account.state, 'guest');
  assert.equal(store.get('name'), 'Guest');
});

test('wrong password: bad_credentials, still a guest', async () => {
  const { account } = setup({ routes: { 'POST /api/auth/login': () => ({ status: 401, body: { error: 'bad_credentials', message: 'Wrong username or password.' } }) } });
  await assert.rejects(account.logIn('Paddy', 'nope'), (e) => e.code === 'bad_credentials');
  assert.equal(account.state, 'guest');
});

test('log-in loads only the account\'s progress (the guest\'s isn\'t mixed in); log-out puts the guest save back', async () => {
  const state = { rev: 4, data: saveOf(progress({ moneyEarned: 2000, moneySpent: 1500 }, ['scarf'])).data };
  const { account, store, clock, server } = setup({
    guest: { ...progress({ moneyEarned: 300, moneySpent: 200, swingJump: 3 }), name: 'Guest', character: 'shep' },
    routes: {
      'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: { rev: state.rev, data: state.data, updatedAt: 9e12 } } }),
      'PUT /api/save': saveRoute(state),
      'POST /api/auth/logout': () => ({ status: 204 }),
    },
  });
  await account.init();
  await account.logIn('Paddy', 'pw');
  const p = store.get('profile').progress;
  assert.equal(p.moneyEarned, 2000);
  assert.equal(p.moneySpent, 1500);
  assert.equal(p.swingJump, undefined, 'the guest\'s record stays the guest\'s');
  assert.deepEqual(store.get('profile').equipped, ['scarf']);
  assert.equal(store.get('character'), 'shep', 'an account with no character yet keeps the one being played');
  await clock.advance(100);
  assert.equal(puts(server).length, 1, '(only the character, which the account hadn\'t got)');
  assert.equal(state.data.profile.progress.swingJump, undefined, 'nothing of the guest\'s reached the server');

  let replaced = 0;
  store.addEventListener('replace', () => replaced++);
  await account.logOut();
  assert.equal(account.state, 'guest');
  assert.equal(account.user, null);
  assert.equal(store.get('profile').progress.moneyEarned, 300); // the guest's own again: nothing of the account left
  assert.equal(store.get('profile').progress.swingJump, 3);
  assert.equal(store.meta.owner, null);
  assert.equal(replaced, 1);
});

test('a shared computer: two accounts each get only their own progress, and the guest keeps theirs', async () => {
  const saves = {
    a: { rev: 1, data: saveOf(progress({ moneyEarned: 5000, crowBits: 0b1111 })).data },
    b: { rev: 1, data: saveOf(progress({ moneyEarned: 100, crowBits: 0b1 })).data },
  };
  const users = { a: { id: 'ua', username: 'Ann', createdAt: 1 }, b: { id: 'ub', username: 'Ben', createdAt: 1 } };
  let who = 'a';
  const { account, store } = setup({
    guest: progress({ moneyEarned: 700, crowBits: 0b10000 }),
    routes: {
      'POST /api/auth/login': (b) => { who = b.username === 'Ann' ? 'a' : 'b'; return { status: 200, body: { user: users[who], save: { ...saves[who], updatedAt: 1 } } }; },
      'PUT /api/save': (b) => { saves[who] = { rev: saves[who].rev + 1, data: b.data }; return { status: 200, body: { save: { ...saves[who], updatedAt: 2 } } }; },
      'POST /api/auth/logout': () => ({ status: 204 }),
    },
  });
  await account.init();
  const mine = () => store.get('profile').progress;
  await account.logIn('Ann', 'pw');
  assert.deepEqual([mine().moneyEarned, mine().crowBits], [5000, 0b1111]);
  await account.logOut();
  assert.deepEqual([mine().moneyEarned, mine().crowBits], [700, 0b10000], 'the guest\'s own');
  await account.logIn('Ben', 'pw');
  assert.deepEqual([mine().moneyEarned, mine().crowBits], [100, 0b1], 'none of Ann\'s or the guest\'s');
  await account.logOut();
  assert.equal(saves.a.data.profile.progress.moneyEarned, 5000);
  assert.equal(saves.b.data.profile.progress.moneyEarned, 100);
});

test('log-out with no guest save from before: a fresh guest', async () => {
  const st = new MemoryStorage();
  st.setItem(KEYS.save, JSON.stringify({ ...emptySave(), name: 'Acct' }));
  st.setItem(KEYS.meta, JSON.stringify({ owner: USER.id, username: 'Paddy', rev: 2 }));
  const { account, store } = setup({
    storage: st,
    routes: {
      'GET /api/me': () => ({ status: 200, body: { user: USER, save: saveOf({ name: 'Acct' }, 2) } }),
      'POST /api/auth/logout': () => ({ status: 204 }),
    },
  });
  await account.init();
  assert.equal(account.state, 'signed-in');
  await account.logOut();
  assert.equal(store.get('name'), '');
});

test('log-out offline: still signed in, and says so', async () => {
  const { account } = setup({
    routes: { 'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}) } }), 'POST /api/auth/logout': offline },
  });
  await account.logIn('Paddy', 'pw');
  await assert.rejects(account.logOut(), (e) => e.code === 'offline');
  assert.equal(account.state, 'signed-in');
});

test('changes are sent after a debounce, never more than once per 5 s', async () => {
  const state = { rev: 0, data: null };
  const { account, store, clock, server } = setup({
    routes: { 'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}) } }), 'PUT /api/save': saveRoute(state) },
  });
  await account.logIn('Paddy', 'pw');
  store.get('profile').progress.a = 1; store.touch('profile');
  store.get('profile').progress.a = 2; store.touch('profile');
  await clock.advance(1000);
  assert.equal(puts(server).length, 0); // still waiting
  await clock.advance(1500);
  assert.equal(puts(server).length, 1);
  assert.equal(puts(server)[0].body.data.profile.progress.a, 2);
  store.get('profile').progress.a = 3; store.touch('profile');
  await clock.advance(2500);
  assert.equal(puts(server).length, 1); // the 5 s limit
  await clock.advance(MIN_PUT_GAP);
  assert.equal(puts(server).length, 2);
  assert.equal(account.state, 'signed-in');
  assert.ok(account.lastSyncedAt);
});

test('409: merges with the server\'s newer copy (a lobby saved to it) and retries once', async () => {
  // the lobby raised rev to 7 and banked a crow and some money there
  const state = { rev: 7, data: saveOf(progress({ crowBits: 4, moneyEarned: 900, day: '2026-12-16|0,3,0' })).data };
  const { account, store, clock, server } = setup({
    routes: { 'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}, 6) } }), 'PUT /api/save': saveRoute(state) },
  });
  await account.logIn('Paddy', 'pw');
  Object.assign(store.get('profile').progress, { crowBits: 1, moneyEarned: 500, moneySpent: 50, day: '2026-12-16|2,0,0' });
  store.touch('profile');
  await clock.advance(3000);
  const sent = puts(server);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].body.rev, 6);
  assert.equal(sent[1].body.rev, 7);
  assert.deepEqual(state.data.profile.progress, { crowBits: 5, moneyEarned: 900, moneySpent: 50, day: '2026-12-16|2,3,0' });
  assert.equal(store.meta.rev, 8);
  assert.equal(store.meta.dirty, false);
});

test('409 twice in a row: only one immediate retry, then it waits its turn', async () => {
  let n = 0;
  const { account, store, clock, server } = setup({
    routes: {
      'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}) } }),
      'PUT /api/save': () => ({ status: 409, body: { save: { rev: ++n, data: saveOf(progress({ other: n })).data } } }),
    },
  });
  await account.logIn('Paddy', 'pw');
  store.get('profile').progress.mine = 1; store.touch('profile');
  await clock.advance(2100);
  assert.equal(puts(server).length, 2);
  assert.equal(store.meta.dirty, true);
  assert.equal(store.get('profile').progress.mine, 1); // never lost
});

test('the server\'s clamps win: a sanitised value is adopted and not pushed again', async () => {
  const state = { rev: 0, data: null };
  const clamp = (d) => ({ ...d, profile: { ...d.profile, progress: { ...d.profile.progress, moneyEarned: Math.min(d.profile.progress.moneyEarned || 0, 5000) } } });
  const { account, store, clock, server } = setup({
    routes: { 'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}) } }), 'PUT /api/save': saveRoute(state, clamp) },
  });
  await account.logIn('Paddy', 'pw');
  store.get('profile').progress.moneyEarned = 99_999_999; store.touch('profile');
  await clock.advance(2100);
  assert.equal(store.get('profile').progress.moneyEarned, 5000);
  assert.equal(store.meta.dirty, false);
  await clock.advance(60_000);
  assert.equal(puts(server).length, 1);
});

test('offline: state offline, retries with backoff, and nothing is lost', async () => {
  let up = false;
  const state = { rev: 0, data: null };
  const accept = saveRoute(state);
  const { account, store, clock, server } = setup({
    routes: {
      'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}) } }),
      'PUT /api/save': (b) => (up ? accept(b) : offline()),
    },
  });
  await account.logIn('Paddy', 'pw');
  const states = [];
  account.addEventListener('change', () => states.push(account.state));
  store.get('profile').progress.swingJump = 5; store.touch('profile');
  await clock.advance(2000);
  assert.equal(account.state, 'offline');
  assert.deepEqual(clock.pending(), [2000]);
  await clock.advance(2000);
  assert.equal(account.state, 'offline');
  assert.deepEqual(clock.pending(), [5000]); // backing off
  await clock.advance(5000);
  assert.deepEqual(clock.pending(), [10000]);
  assert.equal(store.meta.dirty, true);
  assert.equal(store.get('profile').progress.swingJump, 5);
  up = true;
  await clock.advance(10000);
  assert.equal(account.state, 'signed-in');
  assert.equal(state.data.profile.progress.swingJump, 5);
  assert.ok(states.includes('offline') && states.includes('syncing'));
  assert.equal(puts(server).length, 4);
});

test('init offline while signed in last time: shows the cached account as offline, then catches up', async () => {
  const st = new MemoryStorage();
  st.setItem(KEYS.save, JSON.stringify({ ...emptySave(), ...progress({ swingJump: 6 }) }));
  st.setItem(KEYS.meta, JSON.stringify({ owner: USER.id, username: 'Paddy', rev: 3, dirty: true }));
  let up = false;
  const state = { rev: 3, data: saveOf(progress({ swingJump: 2, crowBits: 8 })).data };
  const { account, clock, store } = setup({
    storage: st,
    routes: {
      'GET /api/me': () => (up ? { status: 200, body: { user: USER, save: { rev: state.rev, data: state.data }, verified: { progress: { crowBits: 8 }, equipped: [] } } } : offline()),
      'PUT /api/save': saveRoute(state),
    },
  });
  await account.init();
  assert.equal(account.state, 'offline');
  assert.equal(account.user.username, 'Paddy');
  up = true;
  await clock.advance(2000);
  await clock.advance(100);
  assert.equal(account.state, 'signed-in');
  assert.deepEqual(account.verified, { progress: { crowBits: 8 }, equipped: [] });
  assert.equal('verified' in store.data, false); // never part of the save
  assert.equal(state.data.profile.progress.swingJump, 6);
  assert.equal(state.data.profile.progress.crowBits, 8);
});

test('session gone (401 on a PUT): back to the guest save; the unsynced progress returns at the next log-in', async () => {
  let gone = false;
  const state = { rev: 0, data: saveOf({}).data };
  const { account, store, clock } = setup({
    guest: { name: 'Guest' },
    routes: {
      'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: { rev: state.rev, data: state.data } } }),
      'PUT /api/save': (b) => (gone ? { status: 401, body: { error: 'signed_out' } } : saveRoute(state)(b)),
    },
  });
  await account.logIn('Paddy', 'pw');
  await clock.advance(6000);
  gone = true;
  store.get('profile').progress.crowBits = 9; store.touch('profile');
  await clock.advance(6000);
  assert.equal(account.state, 'guest');
  assert.equal(account.lastError.code, 'signed_out');
  assert.equal(store.get('name'), 'Guest');
  assert.equal(store.get('profile').progress.crowBits, undefined); // not left on a shared computer's guest save
  gone = false;
  await account.logIn('Paddy', 'pw');
  assert.equal(store.get('profile').progress.crowBits, 9);
  assert.equal(store.storage.getItem(KEYS.pending), null);
});

test('page hidden: the save goes out at once with fetch keepalive', async () => {
  const state = { rev: 0, data: null };
  const { account, store, server, doc } = setup({
    routes: { 'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}) } }), 'PUT /api/save': saveRoute(state) },
  });
  await account.logIn('Paddy', 'pw');
  store.set('character', 'ben');
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  await settle();
  assert.equal(puts(server).length, 1);
  assert.equal(puts(server)[0].init.keepalive, true);
  assert.equal(state.data.character, 'ben');
});

test('delete account: back to the guest save', async () => {
  const { account, store, server } = setup({
    guest: { name: 'Guest' },
    routes: {
      'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({ name: 'Acct' }) } }),
      'DELETE /api/account': () => ({ status: 204 }),
    },
  });
  await account.logIn('Paddy', 'pw');
  await account.deleteAccount('pw');
  assert.equal(account.state, 'guest');
  assert.equal(store.get('name'), 'Guest');
  assert.deepEqual(server.calls.at(-1).body, { password: 'pw' });
  assert.equal(server.calls.at(-1).init.headers['Content-Type'], 'application/json');
});

test('recover: signs in with the recovery code and hands back the new one', async () => {
  const { account, server } = setup({
    routes: { 'POST /api/auth/recover': () => ({ status: 200, body: { user: USER, recoveryCode: 'AAAA-BBBB-CCCC-DDDD', save: saveOf({}) } }) },
  });
  assert.deepEqual(await account.recover('Paddy', ' k7qm-2xpa-9fdr-ht4w ', 'newpassword'), { recoveryCode: 'AAAA-BBBB-CCCC-DDDD' });
  assert.deepEqual(server.calls.at(-1).body, { username: 'Paddy', recoveryCode: 'K7QM-2XPA-9FDR-HT4W', newPassword: 'newpassword' });
  assert.equal(account.state, 'signed-in');
});

test('change password and export', async () => {
  const { account } = setup({
    routes: {
      'POST /api/auth/login': () => ({ status: 200, body: { user: USER, save: saveOf({}) } }),
      'POST /api/auth/password': () => ({ status: 200, body: { user: USER } }),
      'GET /api/account/export': () => ({ status: 200, body: { user: USER, save: {} } }),
    },
  });
  await account.logIn('Paddy', 'pw');
  await account.changePassword('pw', 'a better password');
  assert.equal(account.state, 'signed-in');
  assert.equal((await account.exportData()).user.username, 'Paddy');
});

test('log-out leaves nothing of the account in localStorage', async () => {
  const { account, storage } = setup({
    routes: { 'POST /api/auth/login': () => ({ status: 200, body: { user: { ...USER, username: 'Zebedee' }, save: saveOf({ name: 'ZZ top' }) } }), 'POST /api/auth/logout': () => ({ status: 204 }) },
  });
  await account.logIn('Zebedee', 'pw');
  assert.ok(storage.getItem(KEYS.meta).includes('Zebedee'));
  await account.logOut();
  for (const [k, v] of storage.map) assert.ok(!v.includes('Zebedee') && !v.includes('ZZ top'), k);
});
