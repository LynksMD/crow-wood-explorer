/**
 * The syncable save (`save.data` v1 in the accounts contract): shape-checking, migrating the
 * old localStorage keys into it, and merging two copies. Pure: no DOM, no fetch, so it's tested
 * in saveData.test.mjs.
 *
 *   {
 *     v: 1,
 *     profile:   { progress: {…}, equipped: [...] },   // exactly Profile.data (src/net/Online.js)
 *     character: 'bobby' | null,
 *     name:      (no longer used: lobbies show your username, or "Guest N" without an account; kept so older saves load)
 *     story:     { v: 1, missions: { id: { done, best, clean } } },   // src/game/story/Story.js
 *     friends:   { lowercased name: { name, rec, seen } },             // src/game/ChallengeBoard.js
 *     records:   { driftBest, wheelieBest },                           // src/game/Vehicles.js
 *   }
 *
 * Device settings (graphics, audio, perf overlay, onboarding, what's-new) are not in here.
 */
import { mergeValue } from '../game/challenges.js';
import { cleanRecords } from '../../shared/records.js';

export const SAVE_VERSION = 1;
export const MAX_FRIENDS = 30; // (the same as ChallengeBoard's)

/** The localStorage keys the game used before accounts. Read once, left in place (see SaveStore.js). */
export const LEGACY_KEYS = {
  profile: 'explorer.profile',
  character: 'explorer.character',
  name: 'explorer.name',
  story: 'explorer.story',
  friends: 'explorer.friends',
  drift: 'crowy-best-drift',
  wheelie: 'crowy-best-wheelie',
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const str = (v, max) => (typeof v === 'string' && v.length ? v.slice(0, max) : null);

export function emptySave() {
  return { v: SAVE_VERSION, profile: { progress: {}, equipped: [] }, character: null, name: '', story: { v: 1, missions: {} }, friends: {}, records: { driftBest: 0, wheelieBest: 0 } };
}

/* ------------------------------------------------------------------ cleaning */

export function cleanProfile(p) {
  const out = { progress: {}, equipped: [] };
  if (!isObj(p)) return out;
  if (isObj(p.progress)) {
    for (const [k, v] of Object.entries(p.progress)) {
      // numbers and the dated challenge slots ('YYYY-MM-DD|…') are all Profile progress has ever held
      if ((typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 200)) out.progress[k] = v;
    }
  }
  if (Array.isArray(p.equipped)) out.equipped = p.equipped.filter((e) => typeof e === 'string').slice(0, 32);
  return out;
}

export function cleanStory(s) {
  const out = { v: 1, missions: {} };
  if (!isObj(s) || s.v !== 1 || !isObj(s.missions)) return out;
  for (const [id, m] of Object.entries(s.missions)) {
    if (!isObj(m)) continue;
    const rec = { done: Math.floor(num(m.done)) };
    if (num(m.best)) rec.best = num(m.best);
    if (m.clean === true) rec.clean = true;
    out.missions[id] = rec;
  }
  return out;
}

export function cleanFriends(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const [k, f] of Object.entries(raw)) {
    // only well-formed entries: a corrupt one would throw in the leaderboard every refresh
    if (!isObj(f) || typeof f.name !== 'string') continue;
    out[k] = { name: f.name, rec: cleanRecords(f.rec), seen: Number(f.seen) || 0 };
  }
  return capFriends(out);
}

function capFriends(friends) {
  const keep = Object.entries(friends).sort((a, b) => b[1].seen - a[1].seen).slice(0, MAX_FRIENDS);
  return Object.fromEntries(keep);
}

export function cleanRecordsSection(r) {
  return { driftBest: isObj(r) ? num(r.driftBest) : 0, wheelieBest: isObj(r) ? num(r.wheelieBest) : 0 };
}

/** Any value → a well-formed v1 save (unknown keys dropped, bad sections replaced by empty ones). */
export function cleanSave(raw) {
  const s = isObj(raw) ? raw : {};
  return {
    v: SAVE_VERSION,
    profile: cleanProfile(s.profile),
    character: str(s.character, 40),
    name: str(s.name, 40) || '',
    story: cleanStory(s.story),
    friends: cleanFriends(s.friends),
    records: cleanRecordsSection(s.records),
  };
}

/* ------------------------------------------------------------------ migration */

/** Builds a save from the pre-accounts localStorage keys. Each key is read on its own: a corrupt one is skipped. */
export function migrateLegacy(storage) {
  const get = (k) => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const json = (k) => { try { return JSON.parse(get(k) || 'null'); } catch { return null; } };
  return cleanSave({
    profile: json(LEGACY_KEYS.profile),
    character: get(LEGACY_KEYS.character),
    name: get(LEGACY_KEYS.name),
    story: json(LEGACY_KEYS.story),
    friends: json(LEGACY_KEYS.friends),
    records: { driftBest: get(LEGACY_KEYS.drift), wheelieBest: get(LEGACY_KEYS.wheelie) },
  });
}

/** True if any of the old keys has something in it. */
export function hasLegacy(storage) {
  try { return Object.values(LEGACY_KEYS).some((k) => storage?.getItem(k) != null); } catch { return false; }
}

/* ------------------------------------------------------------------ merging */

export function mergeStory(a, b) {
  const out = { v: 1, missions: { ...a.missions } };
  for (const [id, m] of Object.entries(b.missions)) {
    const o = out.missions[id];
    if (!o) { out.missions[id] = { ...m }; continue; }
    const rec = { done: Math.max(o.done || 0, m.done || 0) };
    const best = [o.best, m.best].filter((x) => x > 0);
    if (best.length) rec.best = Math.min(...best); // (a time: lower is better)
    if (o.clean || m.clean) rec.clean = true;
    out.missions[id] = rec;
  }
  return out;
}

export function mergeFriends(a, b) {
  const out = { ...a };
  for (const [k, f] of Object.entries(b)) if (!out[k] || f.seen > out[k].seen) out[k] = f;
  return capFriends(out);
}

/** Save timestamps from the server may be ms or an ISO string. */
export function toMs(t) {
  if (typeof t === 'number') return t;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Combines this browser's save with another copy (the account's on log-in, the server's on a
 * 409), as the contract says: progress via mergeValue (money is earned/spent totals, so the
 * higher of each is right; crows are joined; dated challenges keep the later date), `equipped`
 * from whichever side changed it last, character and name local if set, story further-on,
 * friends a union, records the higher.
 *
 * @param {object} local       a clean save
 * @param {object} remote      a clean save
 * @param {{ localEquippedAt?: number, remoteUpdatedAt?: number }} [when]
 */
export function mergeSaves(local, remote, { localEquippedAt = 0, remoteUpdatedAt = 0 } = {}) {
  const progress = { ...remote.profile.progress };
  for (const [k, v] of Object.entries(local.profile.progress)) progress[k] = mergeValue(k, v, remote.profile.progress[k]);
  const le = local.profile.equipped, re = remote.profile.equipped;
  const equipped = !re.length ? le : !le.length ? re : localEquippedAt > toMs(remoteUpdatedAt) ? le : re;
  return {
    v: SAVE_VERSION,
    profile: { progress, equipped: [...equipped] },
    character: local.character || remote.character || null,
    name: local.name || remote.name || '',
    story: mergeStory(local.story, remote.story),
    friends: mergeFriends(local.friends, remote.friends),
    records: {
      driftBest: Math.max(local.records.driftBest, remote.records.driftBest),
      wheelieBest: Math.max(local.records.wheelieBest, remote.records.wheelieBest),
    },
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * After a PUT the server answers with its stored, sanitised copy (fairplay clamps). Anything we
 * haven't changed since sending takes the server's value, so a clamped number isn't pushed again
 * and again; anything changed since sending is new play and is merged on top (the server clamps
 * that next time if it has to).
 *
 * @param {object} sent    what we PUT
 * @param {object} local   what we have now (sent + whatever happened while the PUT was out)
 * @param {object} server  the server's stored copy
 */
export function adoptServer(sent, local, server) {
  const out = cleanSave(server);
  const progress = out.profile.progress;
  const keys = new Set([...Object.keys(local.profile.progress), ...Object.keys(sent.profile.progress)]);
  for (const k of keys) {
    const now = local.profile.progress[k];
    if (same(now, sent.profile.progress[k])) continue; // unchanged: the server's (maybe clamped) value stands
    progress[k] = mergeValue(k, now, progress[k]);
  }
  if (!same(local.profile.equipped, sent.profile.equipped)) out.profile.equipped = [...local.profile.equipped];
  if (local.character !== sent.character) out.character = local.character;
  if (local.name !== sent.name) out.name = local.name;
  if (!same(local.story, sent.story)) out.story = mergeStory(out.story, local.story);
  if (!same(local.friends, sent.friends)) out.friends = mergeFriends(out.friends, local.friends);
  for (const k of ['driftBest', 'wheelieBest']) {
    if (local.records[k] !== sent.records[k]) out.records[k] = Math.max(out.records[k], local.records[k]);
  }
  return out;
}

export const saveEquals = same;
