/**
 * Character stats: what each one means and what it changes in the game.
 *
 * Every character in public/characters/characters.json can have
 *
 *   "stats": { "pace": 7, "stamina": 5, "hops": 6, "touch": 8, "power": 4 }
 *
 * Each stat is 1–10. 6 is "average" and plays exactly like the game did before stats
 * existed, so a character with no stats (or all 6s) is the baseline. The points should add
 * up to STAT_BUDGET (30) or less, so a strength somewhere is paid for with a weakness
 * elsewhere — `npm test` checks this for every character.
 *
 * To add a stat: add it to STATS, give it a multiplier in modifiers(), use the multiplier
 * where it applies (Player.js, Football.js, ...), and give every character a value.
 *
 * This file has no browser or three.js imports so the tests (and the server, one day) can use it.
 */

export const STAT_MIN = 1;
export const STAT_MAX = 10;
export const STAT_AVERAGE = 6;
export const STAT_BUDGET = 30;

/** Shown on the character select screen, in this order. */
export const STATS = [
  { key: 'pace', label: 'Pace', short: 'PAC', affects: 'Walking and sprinting speed' },
  { key: 'stamina', label: 'Stamina', short: 'STA', affects: 'How long you can sprint, and how fast you get your breath back' },
  { key: 'hops', label: 'Hops', short: 'HOP', affects: 'Jump height, and how quickly you climb over fences' },
  { key: 'touch', label: 'Touch', short: 'TCH', affects: 'Once Bounce: a wider "Perfect" timing window and more accurate returns' },
  { key: 'power', label: 'Power', short: 'POW', affects: 'How hard you kick the ball' },
];

export const STAT_KEYS = STATS.map((s) => s.key);

/** A full stats object: missing or bad values become average, the rest are clamped to 1–10. */
export function normaliseStats(stats = {}) {
  const out = {};
  for (const k of STAT_KEYS) {
    const v = Number(stats?.[k]);
    out[k] = Number.isFinite(v) ? Math.min(STAT_MAX, Math.max(STAT_MIN, Math.round(v))) : STAT_AVERAGE;
  }
  return out;
}

export const statTotal = (stats) => STAT_KEYS.reduce((sum, k) => sum + normaliseStats(stats)[k], 0);

/**
 * Turns stats into the numbers the game uses. Everything is 1 (or the old constant) at 6.
 *
 *   speed       × walk and run speed          pace 1 → 0.83, 10 → 1.14
 *   sprintTime  seconds of sprinting from full stamina 1 → 6 s, 6 → 16 s, 10 → 24 s
 *   recoverTime seconds to refill an empty stamina bar  1 → 11.5 s, 6 → 9 s, 10 → 7 s
 *   jump        × take-off speed (height goes with its square)  hops 1 → 0.8, 10 → 1.16
 *   climbTime   × time to climb a fence                  hops 1 → 1.3, 10 → 0.76
 *   timing      × width of Once Bounce's Perfect window   touch 1 → 0.65, 10 → 1.28
 *   accuracy    × how far returns stray from their aim (lower is better) touch 1 → 1.35, 10 → 0.72
 *   reach       × how far away you can kick the ball      touch 1 → 0.85, 10 → 1.12
 *   kick        × free-roam kick speed                    power 1 → 0.7, 10 → 1.24
 */
export function modifiers(stats) {
  const s = normaliseStats(stats);
  const d = (k) => s[k] - STAT_AVERAGE;
  return {
    speed: 1 + d('pace') * 0.035,
    sprintTime: 4 + s.stamina * 2,
    recoverTime: 12 - s.stamina * 0.5,
    jump: 1 + d('hops') * 0.04,
    climbTime: 1 - d('hops') * 0.06,
    timing: 1 + d('touch') * 0.07,
    accuracy: 1 - d('touch') * 0.07,
    reach: 1 + d('touch') * 0.03,
    kick: 1 + d('power') * 0.06,
  };
}

/** The fastest anyone can move on foot (m/s) — the online server's speed check must allow it. */
export const maxSpeedFactor = () => modifiers({ pace: STAT_MAX }).speed;

/**
 * Checks characters.json. Returns { errors: [...], warnings: [...] } as readable strings.
 * `exists(path)` (optional) is asked whether a file under public/characters/ is there.
 */
export function validateCharacters(data, exists = null) {
  const errors = [], warnings = [];
  const chars = data?.characters;
  if (!Array.isArray(chars) || !chars.length) return { errors: ['"characters" must be a non-empty list'], warnings };
  const ids = new Set();
  for (const c of chars) {
    const who = `character "${c?.id ?? '?'}"`;
    if (!c || typeof c.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(c.id)) {
      errors.push(`${who}: "id" must be lower-case letters, digits, - or _ (max 32)`);
      continue;
    }
    if (ids.has(c.id)) errors.push(`${who}: the id is used twice`);
    ids.add(c.id);
    if (!c.name || typeof c.name !== 'string') errors.push(`${who}: needs a "name"`);
    if (c.stats !== undefined) {
      if (typeof c.stats !== 'object' || Array.isArray(c.stats)) errors.push(`${who}: "stats" must be an object`);
      else {
        for (const k of Object.keys(c.stats)) if (!STAT_KEYS.includes(k)) errors.push(`${who}: unknown stat "${k}" (known: ${STAT_KEYS.join(', ')})`);
        for (const k of STAT_KEYS) {
          const v = c.stats[k];
          if (v === undefined) warnings.push(`${who}: no "${k}" stat, using ${STAT_AVERAGE}`);
          else if (!Number.isInteger(v) || v < STAT_MIN || v > STAT_MAX) errors.push(`${who}: "${k}" must be a whole number ${STAT_MIN}–${STAT_MAX} (is ${v})`);
        }
        const total = statTotal(c.stats);
        if (total > STAT_BUDGET) errors.push(`${who}: stats add up to ${total}, more than the budget of ${STAT_BUDGET}`);
      }
    } else if (c.playable !== false) warnings.push(`${who}: no "stats", plays as all-average`);
    for (const f of ['photo', 'portrait', 'model']) {
      if (c[f] == null) continue;
      if (typeof c[f] !== 'string') errors.push(`${who}: "${f}" must be a path or null`);
      else if (exists && !/^(https?:|data:)/.test(c[f]) && !exists(c[f])) errors.push(`${who}: "${f}" file public/characters/${c[f]} is missing`);
    }
    if (c.model && !c.style) warnings.push(`${who}: has a "model" but no fallback "style" for when it can't load`);
  }
  if (data.player && !ids.has(data.player)) errors.push(`"player" is "${data.player}", which isn't a character`);
  for (const n of data.npcs || []) if (!ids.has(n.character)) errors.push(`NPC refers to unknown character "${n.character}"`);
  return { errors, warnings };
}
