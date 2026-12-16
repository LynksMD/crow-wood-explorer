/**
 * The one place the game's syncable progress lives (the accounts contract's `save.data` v1, see
 * saveData.js). Profile, the character pick, the lobby name, Story, the friends leaderboard and
 * the drift/wheelie bests all read and write through it; Account.js syncs it to the server.
 *
 * localStorage keys:
 *   explorer.save              the save in use (a guest's, or a signed-in player's cached copy)
 *   explorer.save.meta         { owner, username, createdAt, rev, dirty, equippedAt, syncedAt }
 *                              (not synced; log-out clears it)
 *   explorer.guest.save        while signed in: the guest save from before log-in (put back on log-out)
 *   explorer.guest.meta        its { equippedAt }
 *   explorer.account.pending   progress a signed-in player made that never reached the server
 *                              before they were signed out: merged back in at their next log-in
 *   explorer.save.corrupt      a copy of an unreadable explorer.save, for debugging
 *
 * The old keys (explorer.profile, explorer.character, explorer.name, explorer.story,
 * explorer.friends, crowy-best-drift, crowy-best-wheelie): **migrated and left in place**. They
 * are read, never written or deleted. While they exist, a guest save merges them in at every
 * start (the higher of everything), so rolling the site back to a build without accounts and then
 * forward again loses nothing. Signing up deletes them (clearGuest): what was in them now belongs
 * to the new account, so it mustn't come back as a guest's.
 *
 * Every write is wrapped: private mode or a full quota keeps the save in memory (and, signed in,
 * on the server), and the next change tries the write again.
 */
import { cleanSave, emptySave, migrateLegacy, hasLegacy, mergeSaves, saveEquals, LEGACY_KEYS } from './saveData.js';

export const KEYS = {
  save: 'explorer.save',
  meta: 'explorer.save.meta',
  guestSave: 'explorer.guest.save',
  guestMeta: 'explorer.guest.meta',
  pending: 'explorer.account.pending',
  corrupt: 'explorer.save.corrupt',
};

const SECTIONS = ['profile', 'character', 'name', 'story', 'friends', 'records'];
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export function emptyMeta() {
  return { owner: null, username: null, createdAt: null, rev: 0, dirty: false, equippedAt: 0, syncedAt: null };
}

/** localStorage, or null where it can't be used (node, some private modes). */
export function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export class SaveStore extends EventTarget {
  /** @param {{ storage?: Storage|null, now?: () => number }} [opts] */
  constructor({ storage = browserStorage(), now = () => Date.now() } = {}) {
    super();
    this.storage = storage;
    this.now = now;
    this.seq = 0; // bumped on every local change (Account.js uses it to tell what happened during a PUT)
    this.persistError = null; // the last failed write (quota, private mode), or null
    this.migrated = false; // true if this start built the save from the old keys
    this.load();
  }

  /* -------------------------------------------------------------- storage */

  read(key) {
    try { return this.storage?.getItem(key) ?? null; } catch { return null; }
  }

  readJson(key) {
    const raw = this.read(key);
    if (raw == null) return { ok: false, missing: true };
    try { return { ok: true, value: JSON.parse(raw) }; } catch { return { ok: false, raw }; }
  }

  write(key, value) {
    if (!this.storage) return false;
    try {
      if (value === null) this.storage.removeItem(key);
      else this.storage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      return true;
    } catch (err) {
      // QuotaExceededError, or storage turned off: keep going from memory
      const first = !this.persistError;
      this.persistError = err;
      if (first) this.dispatchEvent(new Event('persisterror'));
      return false;
    }
  }

  load() {
    this.loadData();
    this._eq = JSON.stringify(this.data.profile.equipped);
  }

  loadData() {
    const meta = this.readJson(KEYS.meta);
    this.meta = { ...emptyMeta(), ...(meta.ok && meta.value && typeof meta.value === 'object' ? meta.value : {}) };
    const saved = this.readJson(KEYS.save);
    if (saved.ok && saved.value && typeof saved.value === 'object' && saved.value.v === 1) {
      this.data = cleanSave(saved.value);
      // (a guest: fold in the old keys, in case an older build has been played since; see the top)
      if (!this.meta.owner && hasLegacy(this.storage)) {
        const merged = mergeSaves(this.data, migrateLegacy(this.storage), { localEquippedAt: 1, remoteUpdatedAt: 0 });
        if (!saveEquals(merged, this.data)) { this.data = merged; this.persist(); }
      }
      return;
    }
    if (!saved.missing) {
      // unreadable: keep a copy to look at, and start again from the old keys (they're still there)
      this.write(KEYS.corrupt, saved.raw ?? JSON.stringify(saved.value ?? null));
      if (this.meta.owner) this.meta.dirty = false; // (the account's copy on the server is the good one)
    }
    this.data = hasLegacy(this.storage) && !this.meta.owner ? migrateLegacy(this.storage) : emptySave();
    this.migrated = hasLegacy(this.storage);
    this.persist();
  }

  persist() {
    const a = this.write(KEYS.save, this.data), b = this.write(KEYS.meta, this.meta);
    if (a && b) this.persistError = null;
    return a && b;
  }

  /* -------------------------------------------------------------- sections */

  /** The live section (mutate it, then call touch(section)). */
  get(section) {
    return this.data[section];
  }

  /** Replaces a section. No-op if nothing changed. */
  set(section, value) {
    if (!SECTIONS.includes(section)) throw new Error(`Unknown save section: ${section}`);
    if (saveEquals(this.data[section], value)) return;
    this.data[section] = value;
    this.touch(section);
  }

  /** Call after changing a section in place: saves it and tells the account to sync. */
  touch(section) {
    if (section === 'profile') {
      // equipped merges as "whoever changed it last", so remember when this browser did
      const eq = JSON.stringify(this.data.profile.equipped);
      if (this._eq !== undefined && eq !== this._eq) this.meta.equippedAt = this.now();
      this._eq = eq;
    }
    this.seq++;
    if (this.meta.owner) this.meta.dirty = true;
    this.persist();
    const e = new Event('change');
    e.section = section;
    this.dispatchEvent(e);
  }

  setMeta(patch) {
    Object.assign(this.meta, patch);
    this.write(KEYS.meta, this.meta);
  }

  /**
   * Swaps in another save (log-in, log-out, the server's copy). Fires 'replace' so the game
   * re-reads anything it keeps a copy of (ChallengeBoard, the character, Story).
   */
  replace(data, metaPatch = {}, reason = 'replace') {
    const before = JSON.stringify(this.data);
    this.data = cleanSave(data);
    this._eq = JSON.stringify(this.data.profile.equipped);
    Object.assign(this.meta, metaPatch);
    this.persist();
    if (JSON.stringify(this.data) === before && reason !== 'account') return;
    const e = new Event('replace');
    e.reason = reason;
    this.dispatchEvent(e);
  }

  /** A copy of the whole save (what's sent to the server). */
  snapshot() {
    return clone(this.data);
  }

  /* -------------------------------------------------------------- guest save */

  get hasGuestSnapshot() {
    return this.read(KEYS.guestSave) != null;
  }

  /** Before signing in: keep the guest save, to be put back on log-out. Only the first time. */
  snapshotGuest() {
    if (this.meta.owner || this.hasGuestSnapshot) return;
    this.write(KEYS.guestSave, this.data);
    this.write(KEYS.guestMeta, { equippedAt: this.meta.equippedAt });
  }

  /**
   * Signing up: the guest's progress moved into the new account, so there's no guest save to come back
   * to, and the old pre-account keys go too (or a guest would fold them back in at the next start).
   */
  clearGuest() {
    this.write(KEYS.guestSave, null);
    this.write(KEYS.guestMeta, null);
    for (const key of Object.values(LEGACY_KEYS)) this.write(key, null);
  }

  /** After signing out: the guest save from before log-in, or a fresh one. */
  restoreGuest() {
    const g = this.readJson(KEYS.guestSave);
    const gm = this.readJson(KEYS.guestMeta);
    const data = g.ok ? cleanSave(g.value) : emptySave();
    this.replace(data, { ...emptyMeta(), equippedAt: Number(gm.ok && gm.value?.equippedAt) || 0 }, 'guest');
    this.write(KEYS.guestSave, null);
    this.write(KEYS.guestMeta, null);
  }

  /* -------------------------------------------------------------- unsynced account progress */

  /** Signed out with changes the server never got: keep them for that player's next log-in. */
  stashPending() {
    if (!this.meta.owner || !this.meta.dirty) return;
    const p = this.readJson(KEYS.pending);
    const prev = p.ok && p.value?.owner === this.meta.owner ? cleanSave(p.value.data) : null;
    const data = prev ? mergeSaves(this.data, prev) : this.snapshot();
    this.write(KEYS.pending, { owner: this.meta.owner, data, equippedAt: this.meta.equippedAt });
  }

  /** The stashed progress for `owner` (and forgets it), or null. */
  takePending(owner) {
    const p = this.readJson(KEYS.pending);
    if (!p.ok || !p.value || p.value.owner !== owner) return null;
    this.write(KEYS.pending, null);
    return { data: cleanSave(p.value.data), equippedAt: Number(p.value.equippedAt) || 0 };
  }

  clearPending(owner) {
    const p = this.readJson(KEYS.pending);
    if (p.ok && p.value?.owner === owner) this.write(KEYS.pending, null);
  }
}

let shared = null;
/** The game's SaveStore (one per page). */
export function getSaveStore() {
  return (shared ??= new SaveStore());
}
