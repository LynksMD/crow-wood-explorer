import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacy, cleanSave, emptySave, mergeSaves, adoptServer, LEGACY_KEYS } from './saveData.js';
import { MemoryStorage } from './testkit.mjs';

const legacy = () => new MemoryStorage({
  [LEGACY_KEYS.profile]: JSON.stringify({ progress: { moneyEarned: 500, moneySpent: 120, crowBits: 5, day: '2026-12-16|1,0,2', swingJump: 4.2 }, equipped: ['cap'] }),
  [LEGACY_KEYS.character]: 'bobby',
  [LEGACY_KEYS.name]: 'Paddy',
  [LEGACY_KEYS.story]: JSON.stringify({ v: 1, missions: { 'roof-ball': { done: 2, best: 95, clean: true } } }),
  [LEGACY_KEYS.friends]: JSON.stringify({ shep: { name: 'Shep', rec: { swingJump: 3 }, seen: 10 } }),
  [LEGACY_KEYS.drift]: '1450',
  [LEGACY_KEYS.wheelie]: '6.3',
});

test('migrates every old key into the v1 save', () => {
  const s = migrateLegacy(legacy());
  assert.equal(s.v, 1);
  assert.deepEqual(s.profile.equipped, ['cap']);
  assert.equal(s.profile.progress.moneyEarned, 500);
  assert.equal(s.profile.progress.day, '2026-12-16|1,0,2');
  assert.equal(s.character, 'bobby');
  assert.equal(s.name, 'Paddy');
  assert.deepEqual(s.story.missions['roof-ball'], { done: 2, best: 95, clean: true });
  assert.equal(s.friends.shep.name, 'Shep');
  assert.deepEqual(s.records, { driftBest: 1450, wheelieBest: 6.3 });
});

test('a corrupt old key is skipped, the rest still migrate', () => {
  const st = legacy();
  st.setItem(LEGACY_KEYS.profile, '{not json');
  st.setItem(LEGACY_KEYS.story, '"a string"');
  st.setItem(LEGACY_KEYS.friends, JSON.stringify({ bad: 7, ok: { name: 'Ben', rec: { swingJump: 'x' } } }));
  const s = migrateLegacy(st);
  assert.deepEqual(s.profile, { progress: {}, equipped: [] });
  assert.deepEqual(s.story, { v: 1, missions: {} });
  assert.deepEqual(Object.keys(s.friends), ['ok']);
  assert.deepEqual(s.friends.ok.rec, {});
  assert.equal(s.character, 'bobby');
});

test('nothing saved: an empty save; storage that throws: an empty save', () => {
  assert.deepEqual(migrateLegacy(new MemoryStorage()), emptySave());
  const broken = new MemoryStorage();
  broken.broken = true;
  assert.deepEqual(migrateLegacy(broken), emptySave());
});

test('cleanSave drops unknown keys and fixes bad sections', () => {
  const s = cleanSave({ v: 1, hacked: true, profile: { progress: { a: 1, b: {}, c: NaN }, equipped: ['x', 3] }, records: { driftBest: -5, wheelieBest: 'nope' } });
  assert.equal('hacked' in s, false);
  assert.deepEqual(s.profile, { progress: { a: 1 }, equipped: ['x'] });
  assert.deepEqual(s.records, { driftBest: 0, wheelieBest: 0 });
});

const save = (over = {}) => cleanSave({ ...emptySave(), ...over });

test('merge: money earned and spent are each the higher total (nothing you spent comes back)', () => {
  // this browser spent £3 since; the account earned more on another device
  const local = save({ profile: { progress: { moneyEarned: 500, moneySpent: 420 }, equipped: [] } });
  const remote = save({ profile: { progress: { moneyEarned: 900, moneySpent: 120 }, equipped: [] } });
  const m = mergeSaves(local, remote);
  assert.equal(m.profile.progress.moneyEarned, 900);
  assert.equal(m.profile.progress.moneySpent, 420);
});

test('merge: crows are joined, dated challenges keep the later date (same date: the higher of each)', () => {
  const local = save({ profile: { progress: { crowBits: 0b0101, day: '2026-12-16|1,0,2', week: '2026-12-14|3,1,0' }, equipped: [] } });
  const remote = save({ profile: { progress: { crowBits: 0b1010, day: '2026-12-15|9,9,9', week: '2026-12-14|1,4,0' }, equipped: [] } });
  const m = mergeSaves(local, remote);
  assert.equal(m.profile.progress.crowBits, 0b1111);
  assert.equal(m.profile.progress.day, '2026-12-16|1,0,2');
  assert.equal(m.profile.progress.week, '2026-12-14|3,4,0');
});

test('merge: equipped from whoever changed it last; character and name local if set', () => {
  const local = save({ profile: { progress: {}, equipped: ['cap'] }, character: 'shep', name: '' });
  const remote = save({ profile: { progress: {}, equipped: ['scarf'] }, character: 'bobby', name: 'Paddy' });
  assert.deepEqual(mergeSaves(local, remote, { localEquippedAt: 2000, remoteUpdatedAt: 1000 }).profile.equipped, ['cap']);
  assert.deepEqual(mergeSaves(local, remote, { localEquippedAt: 500, remoteUpdatedAt: new Date(1000).toISOString() }).profile.equipped, ['scarf']);
  const m = mergeSaves(local, remote);
  assert.equal(m.character, 'shep');
  assert.equal(m.name, 'Paddy');
});

test('merge: story further on, friends a union, records the higher', () => {
  const local = save({
    story: { v: 1, missions: { 'roof-ball': { done: 1, best: 120 } } },
    friends: { a: { name: 'A', rec: {}, seen: 5 }, b: { name: 'B', rec: { swingJump: 2 }, seen: 1 } },
    records: { driftBest: 900, wheelieBest: 2 },
  });
  const remote = save({
    story: { v: 1, missions: { 'roof-ball': { done: 3, best: 150, clean: true } } },
    friends: { b: { name: 'B', rec: { swingJump: 5 }, seen: 9 }, c: { name: 'C', rec: {}, seen: 2 } },
    records: { driftBest: 400, wheelieBest: 7 },
  });
  const m = mergeSaves(local, remote);
  assert.deepEqual(m.story.missions['roof-ball'], { done: 3, best: 120, clean: true });
  assert.deepEqual(Object.keys(m.friends).sort(), ['a', 'b', 'c']);
  assert.equal(m.friends.b.rec.swingJump, 5);
  assert.deepEqual(m.records, { driftBest: 900, wheelieBest: 7 });
});

test('after a PUT, a value the server clamped stays clamped; new play since sending is kept', () => {
  const sent = save({ profile: { progress: { moneyEarned: 9_999_999, swingJump: 4 }, equipped: [] } });
  const local = save({ profile: { progress: { moneyEarned: 9_999_999, swingJump: 5, crowBits: 1 }, equipped: [] } });
  const server = save({ profile: { progress: { moneyEarned: 3000, swingJump: 4 }, equipped: [] } });
  const out = adoptServer(sent, local, server);
  assert.equal(out.profile.progress.moneyEarned, 3000); // clamped, and not sent again
  assert.equal(out.profile.progress.swingJump, 5); // a new record while the PUT was out
  assert.equal(out.profile.progress.crowBits, 1);
});
