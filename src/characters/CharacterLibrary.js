import { Character } from './Character.js';
import { normaliseStats, validateCharacters } from './stats.js';

const BASE = `${import.meta.env.BASE_URL}characters/`;

/**
 * Reads public/characters/characters.json — the one file you edit to add people
 * (see docs/characters.md). Photo, portrait and model paths are relative to public/characters/.
 */
export class CharacterLibrary {
  constructor(data) {
    this.data = data;
    const url = (p) => (p ? (/^(https?:|data:|\/)/.test(p) ? p : BASE + p) : null);
    // photo / portrait / model paths are relative to public/characters/
    this.defs = (data.characters || []).map((c) => ({
      ...c,
      photo: url(c.photo),
      portrait: url(c.portrait),
      model: url(c.model),
      stats: normaliseStats(c.stats),
    }));
    const { errors, warnings } = validateCharacters(data);
    for (const e of errors) console.error(`[characters] ${e}`);
    for (const w of warnings) console.info(`[characters] ${w}`);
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
