/**
 * The records friends compare on the leaderboard, shared by the game (src/game/challenges.js)
 * and the lobby server (server/room.js, which sends each player's records to the others).
 * Keys are Profile.progress keys; `crows` is counted from the crowBits bit set.
 */
export const RECORDS = [
  { key: 'swingJump', label: 'Swing jump', unit: ' m', digits: 1 },
  { key: 'slideSpeed', label: 'Slide', unit: ' mph', digits: 1 },
  { key: 'roundaboutSpins', label: 'Roundabout', unit: ' spins', digits: 0 },
  { key: 'skateAir', label: 'Skate air', unit: ' s', digits: 2 },
  { key: 'skateSpin', label: 'Skate spin', unit: '°', digits: 0 },
  { key: 'driftBest', label: 'Best drift', unit: ' pts', digits: 0 },
  { key: 'onceBounceWins', label: 'Once Bounce wins', unit: '', digits: 0 },
  { key: 'crows', label: 'Crows found', unit: '', digits: 0 },
  { key: 'stars', label: 'Stars', unit: '', digits: 0 },
];

export const popCount = (n) => { let c = 0; n >>>= 0; while (n) { c += n & 1; n >>>= 1; } return c; };

/** { swingJump: 4.2, …, crows: 5 } from a progress object (only positive, finite numbers). */
export function recordsOf(progress = {}) {
  const out = {};
  for (const r of RECORDS) {
    const v = r.key === 'crows' ? popCount(progress.crowBits || 0) : progress[r.key];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[r.key] = Math.round(v * 100) / 100;
  }
  return out;
}

/** A records object from someone else: known keys, sane numbers only. */
export function cleanRecords(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const r of RECORDS) {
    const v = raw[r.key];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e7) out[r.key] = v;
  }
  return out;
}
