import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SaveStore, KEYS } from './SaveStore.js';
import { LEGACY_KEYS } from './saveData.js';
import { MemoryStorage } from './testkit.mjs';
import { Money } from '../game/money.js';

const oldBrowser = () => new MemoryStorage({
  [LEGACY_KEYS.profile]: JSON.stringify({ progress: { moneyEarned: 300, moneySpent: 100, crowBits: 3 }, equipped: ['cap'] }),
  [LEGACY_KEYS.character]: 'shep',
  [LEGACY_KEYS.name]: 'Paddy',
  [LEGACY_KEYS.drift]: '800',
});

test('first run: migrates the old keys into explorer.save and leaves them where they were', () => {
  const st = oldBrowser();
  const before = new Map(st.map);
  const store = new SaveStore({ storage: st });
  assert.equal(store.migrated, true);
  assert.equal(store.get('character'), 'shep');
  assert.equal(store.get('profile').progress.moneyEarned, 300);
  assert.equal(store.get('records').driftBest, 800);
  assert.equal(st.json(KEYS.save).name, 'Paddy');
  for (const [k, v] of before) assert.equal(st.getItem(k), v, `${k} left in place`);
});

test('later runs read explorer.save; old keys (e.g. an older build played since) only ever add', () => {
  const st = oldBrowser();
  const a = new SaveStore({ storage: st });
  a.get('profile').progress.moneySpent = 250; // spent £1.50 more in the new build
  a.touch('profile');
  a.set('character', 'bobby');
  // the site was rolled back for a bit, and the old build saved a new crow
  st.setItem(LEGACY_KEYS.profile, JSON.stringify({ progress: { moneyEarned: 300, moneySpent: 100, crowBits: 7 }, equipped: ['cap'] }));
  const b = new SaveStore({ storage: st });
  assert.equal(b.migrated, false);
  assert.equal(b.get('profile').progress.moneySpent, 250); // the spend isn't undone
  assert.equal(b.get('profile').progress.crowBits, 7);
  assert.equal(b.get('character'), 'bobby');
});

test('a corrupt explorer.save: kept aside, and the game starts again from the old keys', () => {
  const st = oldBrowser();
  st.setItem(KEYS.save, '{"v":1,"profile":');
  const store = new SaveStore({ storage: st });
  assert.equal(st.getItem(KEYS.corrupt), '{"v":1,"profile":');
  assert.equal(store.get('profile').progress.moneyEarned, 300);
  assert.equal(st.json(KEYS.save).v, 1);
});

test('corrupt meta or a save of the wrong shape doesn\'t break loading', () => {
  const st = new MemoryStorage({ [KEYS.meta]: 'garbage', [KEYS.save]: JSON.stringify({ v: 1, profile: 'nope', friends: [1, 2] }) });
  const store = new SaveStore({ storage: st });
  assert.deepEqual(store.get('profile'), { progress: {}, equipped: [] });
  assert.deepEqual(store.get('friends'), {});
  assert.equal(store.meta.owner, null);
});

test('a full quota: no throw, the save stays in memory, and the next change writes it', () => {
  const st = new MemoryStorage();
  const store = new SaveStore({ storage: st });
  let warned = 0;
  store.addEventListener('persisterror', () => warned++);
  st.quota = st.used(); // full
  store.set('name', 'Someone with a long name');
  store.get('profile').progress.swingJump = 4;
  store.touch('profile');
  assert.equal(store.get('name'), 'Someone with a long name');
  assert.equal(store.persistError?.name, 'QuotaExceededError');
  assert.equal(warned, 1); // once, not every write
  st.quota = Infinity; // room again
  store.set('character', 'ben');
  assert.equal(store.persistError, null);
  assert.equal(st.json(KEYS.save).name, 'Someone with a long name');
  assert.equal(st.json(KEYS.save).profile.progress.swingJump, 4);
});

test('no storage at all (private mode): the game still plays from memory', () => {
  const st = new MemoryStorage();
  st.broken = true;
  const store = new SaveStore({ storage: st });
  store.set('character', 'bobby');
  assert.equal(store.get('character'), 'bobby');
});

test('Money and Profile go through the store', async () => {
  const { Profile } = await import('../net/Online.js').catch(() => ({}));
  if (!Profile) return; // (Online.js needs a browser-ish environment)
  const store = new SaveStore({ storage: oldBrowser() });
  const money = new Money(new Profile(store), null, 2000);
  assert.equal(money.balance, 2200);
  assert.equal(money.spend(150), true);
  assert.equal(store.get('profile').progress.moneySpent, 250);
});

test('equipping is timed (for "most recently changed" merges), other progress isn\'t', () => {
  let t = 100;
  const store = new SaveStore({ storage: new MemoryStorage(), now: () => t });
  store.get('profile').progress.a = 1;
  store.touch('profile');
  assert.equal(store.meta.equippedAt, 0);
  t = 500;
  store.get('profile').equipped = ['cap'];
  store.touch('profile');
  assert.equal(store.meta.equippedAt, 500);
});

test('guest snapshot and restore', () => {
  const st = new MemoryStorage();
  const store = new SaveStore({ storage: st });
  store.set('name', 'Guest Me');
  store.snapshotGuest();
  store.replace({ v: 1, name: 'Account Me' }, { owner: 'u1' }, 'account');
  let replaced = 0;
  store.addEventListener('replace', () => replaced++);
  store.restoreGuest();
  assert.equal(store.get('name'), 'Guest Me');
  assert.equal(store.meta.owner, null);
  assert.equal(st.getItem(KEYS.guestSave), null);
  assert.equal(replaced, 1);
});
