/**
 * Hide and seek: the numbers and the small decisions, kept apart from the 3D side so they can
 * be tested (src/game/hide.test.mjs). Used by the game against Lano (HideSeek.js) and the
 * online one (src/game/lobby/HideMode.js; the server's referee is server/games.js → Hide).
 */

export const SEARCH_REACH = 2.4; // m from a spot's middle or one of its openings: close enough to look in it
export const FIND_TOUCH = 1.6; // m: a seeker this close to someone out in the open has found them
export const LANO_SIGHT = 9; // m: Lano spots you out in the open this close, if no wall is in the way
export const LANO_HEARS = 35; // m: Lano has a hunch about a spot you're in this close to him

/** Offline (you v Lano). */
export const SOLO = {
  countMs: 15000, // you count, Lano hides
  lanoCountMs: 30000, // Lano counts, you hide
  seekMs: 180000, // you look for Lano
  lanoSeekMs: 150000, // Lano looks for you
  shoutMs: 40000, // Lano shouts "Coo-ee!" this often while you look
  lanoSpots: 8, // he hides in one of the nearest few spots to where you started
  lanoRange: 140, // m: and no further away than this
};

const WORDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** Compass word for a direction (x east, z south, as in the world). */
export function compass(dx, dz) {
  const a = Math.atan2(dx, -dz); // 0 = north, clockwise
  const i = Math.round(a / (Math.PI / 4));
  return WORDS[((i % 8) + 8) % 8];
}

export function howFar(d) {
  return d < 35 ? 'close by' : d < 90 ? 'not far off' : 'a long way off';
}

/** "from the north-west, not far off" */
export function shoutHint(from, to) {
  const dx = to.x - from.x, dz = to.z - from.z;
  return `from the ${compass(dx, dz)}, ${howFar(Math.hypot(dx, dz))}`;
}

/**
 * Lano picks where to hide: one of the `near` spots nearest to `from`, no further than `range`.
 * @param spots [{ x, z, … }]  @param rnd () => [0, 1)
 */
export function pickSpot(spots, from, rnd = Math.random, { near = SOLO.lanoSpots, range = SOLO.lanoRange } = {}) {
  const byDist = spots
    .map((s) => ({ s, d: Math.hypot(s.x - from.x, s.z - from.z) }))
    .filter((o) => o.d <= range && o.d > 6) // (not the one right next to you)
    .sort((a, b) => a.d - b.d)
    .slice(0, near);
  if (!byDist.length) return spots.length ? spots[Math.floor(rnd() * spots.length)] : null;
  return byDist[Math.floor(rnd() * byDist.length)].s;
}

/**
 * Which spot Lano looks in next: one of the three nearest he hasn't checked. If you're hiding in
 * a spot he's close to (LANO_HEARS), he goes for it half the time.
 * @param checked Set of spots already looked in  @param hiding the spot you're in, or null
 */
export function nextSpot(spots, from, checked, hiding = null, rnd = Math.random) {
  if (hiding && !checked.has(hiding) && Math.hypot(hiding.x - from.x, hiding.z - from.z) < LANO_HEARS && rnd() < 0.5) return hiding;
  const left = spots.filter((s) => !checked.has(s))
    .map((s) => ({ s, d: Math.hypot(s.x - from.x, s.z - from.z) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3);
  if (!left.length) return null;
  return left[Math.floor(rnd() * left.length)].s;
}


/**
 * Hide and seek's play area: The Bongs (the biggest area of that name) and Crow Wood Park,
 * each cut down to at most 60 corners (the server takes 64): [[[x, z]…], [[x, z]…]]. The same
 * on every machine: online it's the server's arena.
 */
export function arenaPolys(areas) {
  const named = (re) => areas.filter((a) => re.test(a.name || '')).sort((a, b) => b.area - a.area)[0];
  const out = [];
  for (const a of [named(/^the bongs$/i), named(/^crow wood park$/i)]) {
    const ring = a?.rings?.[0];
    if (!ring || ring.length < 3) continue;
    const pts = ring.map((p) => (Array.isArray(p) ? p : [p.x, p.z]));
    if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
    const step = Math.ceil(pts.length / 60);
    out.push(pts.filter((_, i) => i % step === 0).map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]));
  }
  return out;
}
