import { Character } from './Character.js';

const BASE = `${import.meta.env.BASE_URL}characters/`;

/**
 * Reads public/characters/characters.json — the one file you edit to add people.
 * Photo paths are relative to public/characters/.
 */
export class CharacterLibrary {
  constructor(data) {
    this.data = data;
    this.defs = (data.characters || []).map((c) => ({
      ...c,
      photo: c.photo ? (/^(https?:|data:|\/)/.test(c.photo) ? c.photo : BASE + c.photo) : null,
    }));
    if (!this.defs.length) this.defs.push({ id: 'explorer', name: 'Explorer', style: 'standee' });
  }

  static async load() {
    try {
      const res = await fetch(`${BASE}characters.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new CharacterLibrary(await res.json());
    } catch (err) {
      console.warn('[characters] Could not read characters.json, using a default placeholder.', err);
      return new CharacterLibrary({ characters: [] });
    }
  }

  get(id) {
    return this.defs.find((d) => d.id === id) || null;
  }

  get playerId() {
    return this.data.player && this.get(this.data.player) ? this.data.player : this.defs[0].id;
  }

  get npcs() {
    return (this.data.npcs || []).filter((n) => {
      if (!this.get(n.character)) {
        console.warn(`[characters] NPC refers to unknown character "${n.character}"`);
        return false;
      }
      return true;
    });
  }

  /** Characters that can be picked as the player (all of them unless "playable": false). */
  get playable() {
    return this.defs.filter((d) => d.playable !== false);
  }

  create(id) {
    return Character.create(this.get(id) || this.defs[0]);
  }
}
