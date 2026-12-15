import { popCount } from '../../shared/records.js';

/**
 * Cosmetic items you unlock by playing, worn by whichever character you play as. What you wear
 * is the `equipped` list in your Profile (saved in the browser and, online, on the lobby
 * server), one item per slot. Other players in a lobby see what you're wearing.
 *
 * Unlocks are worked out from your progress every time, so nothing extra is saved and an
 * unlock can't get lost. The meshes are in src/characters/wear.js.
 */
export const SLOTS = { hat: 'Hat', face: 'Face', neck: 'Neck' };

export const CROW_COUNT = 24; // hidden crows on the map (src/game/crows.js)

const crows = (p) => popCount(p.crowBits || 0);

export const ITEMS = [
  { id: 'feather', slot: 'hat', name: 'Crow feather', need: 'Find a hidden crow', test: (p) => crows(p) >= 1 },
  { id: 'cap', slot: 'hat', name: 'Crow Wood cap', need: 'Earn 3 stars', test: (p) => (p.stars || 0) >= 3 },
  { id: 'headband', slot: 'hat', name: 'Sweatband', need: 'Jump 5 m off a swing', test: (p) => (p.swingJump || 0) >= 5 },
  { id: 'beanie', slot: 'hat', name: 'Bobble hat', need: 'Earn 12 stars', test: (p) => (p.stars || 0) >= 12 },
  { id: 'bucket', slot: 'hat', name: 'Bucket hat', need: 'Find 10 crows', test: (p) => crows(p) >= 10 },
  { id: 'crown', slot: 'hat', name: 'Crow King crown', need: `Find all ${CROW_COUNT} crows`, test: (p) => crows(p) >= CROW_COUNT },
  { id: 'shades', slot: 'face', name: 'Shades', need: 'Bank a 1,000-point drift', test: (p) => (p.driftBest || 0) >= 1000 },
  { id: 'specs', slot: 'face', name: 'Round specs', need: 'Get 1 s of air on the skateboard', test: (p) => (p.skateAir || 0) >= 1 },
  { id: 'scarf', slot: 'neck', name: 'Park scarf', need: 'Earn 25 stars', test: (p) => (p.stars || 0) >= 25 },
  { id: 'medal', slot: 'neck', name: 'Once Bounce medal', need: 'Beat Lano at Once Bounce 3 times', test: (p) => (p.onceBounceWins || 0) >= 3 },
];

export const itemById = (id) => ITEMS.find((i) => i.id === id) || null;

export const unlocked = (progress = {}) => new Set(ITEMS.filter((i) => i.test(progress)).map((i) => i.id));

/** Known item ids only, at most one per slot (the last one wins). */
export function cleanEquipped(list) {
  const bySlot = new Map();
  for (const id of Array.isArray(list) ? list : []) {
    const item = itemById(id);
    if (item) bySlot.set(item.slot, id);
  }
  return [...bySlot.values()];
}

/** Put an item on (replacing whatever is in its slot) or take it off. */
export function toggle(list, id) {
  const item = itemById(id);
  const clean = cleanEquipped(list);
  if (!item) return clean;
  if (clean.includes(id)) return clean.filter((x) => x !== id);
  return [...clean.filter((x) => itemById(x).slot !== item.slot), id];
}
