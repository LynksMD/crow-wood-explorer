/**
 * Daily and weekly challenges, built from the records the game already keeps (swing jumps,
 * slide speed, roundabout spins, monkey bars, skateboard air and spins, drifts, Once Bounce,
 * the hidden crows). Pure logic: no three.js, no DOM, so it's tested in challenges.test.mjs.
 *
 * Everyone gets the same challenges on the same day: they're picked with a random generator
 * seeded by the date, so friends can compare notes. Daily ones change at local midnight,
 * weekly ones on Monday.
 *
 * Saved in Profile.progress (so it goes to the lobby server with the rest of your progress):
 *   day     'YYYY-MM-DD|v0,v1,v2'   today's date and how far you've got with each daily challenge
 *   week    'YYYY-MM-DD|v0,v1,v2'   the same for this week (the date is the Monday)
 *   streak  'YYYY-MM-DD|n'          days in a row you finished at least one daily challenge
 *   stars   n                       stars earned in total (they unlock cosmetics: cosmetics.js)
 */

/** Things the game reports (see Challenges.note): event name → what the value means. */
export const EVENTS = {
  swingJump: 'metres flown off a swing',
  slideSpeed: 'mph at the bottom of the slide',
  roundaboutSpins: 'turns in one go on the roundabout',
  monkeyBars: 'one crossing of the monkey bars',
  skateAir: 'seconds in the air on the skateboard',
  skateSpin: 'degrees of spin landed on the skateboard',
  drift: 'drift points banked in one slide',
  onceBounceGame: 'a finished Once Bounce match',
  onceBounceWin: 'a Once Bounce match won',
  crow: 'a hidden crow found',
};

/**
 * Challenge kinds: 'best' = reach the target in one go, 'count' = do it N times,
 * 'sum' = add up to the target. `day` is [easy, medium], `week` the weekly target.
 */
export const TEMPLATES = [
  { id: 'swing', ev: 'swingJump', kind: 'best', day: [3, 4.5], week: 6, text: (n) => `Jump ${n} m off a swing` },
  { id: 'swings', ev: 'swingJump', kind: 'count', min: 2, day: [3, 5], week: 15, text: (n) => `Do ${n} swing jumps of 2 m or more` },
  { id: 'slide', ev: 'slideSpeed', kind: 'best', day: [8, 10], week: 12, text: (n) => `Hit ${n} mph on the slide` },
  { id: 'spin', ev: 'roundaboutSpins', kind: 'best', day: [3, 5], week: 8, text: (n) => `Ride ${n} spins on the roundabout in one go` },
  { id: 'bars', ev: 'monkeyBars', kind: 'count', day: [1, 2], week: 6, text: (n) => (n === 1 ? 'Cross the monkey bars' : `Cross the monkey bars ${n} times`) },
  { id: 'air', ev: 'skateAir', kind: 'best', day: [0.5, 0.8], week: 1.1, text: (n) => `Get ${n} s of air on the skateboard` },
  { id: 'skatespin', ev: 'skateSpin', kind: 'best', day: [180, 360], week: 540, text: (n) => `Land a ${n}° spin on the skateboard` },
  { id: 'drift', ev: 'drift', kind: 'best', day: [200, 600], week: 1500, text: (n) => `Bank a ${n.toLocaleString('en-GB')}-point drift` },
  { id: 'drifts', ev: 'drift', kind: 'sum', day: [800, 2000], week: 8000, text: (n) => `Score ${n.toLocaleString('en-GB')} drift points` },
  { id: 'obplay', ev: 'onceBounceGame', kind: 'count', day: [1, 2], week: 5, text: (n) => (n === 1 ? 'Play a Once Bounce match against Lano' : `Play ${n} Once Bounce matches`) },
  { id: 'obwin', ev: 'onceBounceWin', kind: 'count', day: [1, 1], week: 3, text: (n) => (n === 1 ? 'Beat Lano at Once Bounce' : `Beat Lano at Once Bounce ${n} times`) },
  { id: 'crow', ev: 'crow', kind: 'count', day: [1, 2], week: 4, crow: true, text: (n) => (n === 1 ? 'Find a hidden crow' : `Find ${n} hidden crows`) },
];

export const PER_SET = 3;
export const STARS = { day: 1, dayAll: 1, week: 3, weekAll: 3 };

/* ------------------------------------------------------------------ dates */

const pad = (n) => String(n).padStart(2, '0');

/** Local calendar date as 'YYYY-MM-DD'. */
export function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The Monday of the week `date` is in, as 'YYYY-MM-DD'. */
export function weekKey(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dayKey(d);
}

/** Whole days from key a to key b (b - a). */
export function daysBetween(a, b) {
  const t = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(b) - t(a)) / 86400000);
}

/* ------------------------------------------------------------------ picking */

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function rng(seed) {
  let a = typeof seed === 'string' ? hash(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The challenges for a day ('day', key) or week ('week', key): PER_SET of them, each about a
 * different event. opts.noCrows leaves out "find a crow" (you've found them all).
 * @returns {{ id, ev, kind, min?, target, text }[]}
 */
export function pick(period, key, { noCrows = false } = {}) {
  const rand = rng(`${period}:${key}`);
  const pool = TEMPLATES.filter((t) => !(noCrows && t.crow));
  const out = [], usedEv = new Set();
  // shuffle (Fisher–Yates) and take the first ones with different events
  const order = pool.map((t, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (const i of order) {
    const t = pool[i];
    if (usedEv.has(t.ev)) continue;
    usedEv.add(t.ev);
    // one easy, one medium, then whatever the dice say (weekly: always the weekly target)
    const target = period === 'week' ? t.week : t.day[out.length === 0 ? 0 : out.length === 1 ? 1 : Math.floor(rand() * 2)];
    out.push({ id: t.id, ev: t.ev, kind: t.kind, min: t.min, target, text: t.text(target) });
    if (out.length === PER_SET) break;
  }
  return out;
}

/* ------------------------------------------------------------------ progress */

/** 'YYYY-MM-DD|1,2.5,0' → { key, values } (or a fresh one for `key` if it's another date). */
export function parseSlot(str, key) {
  const fresh = { key, values: new Array(PER_SET).fill(0) };
  if (typeof str !== 'string') return fresh;
  const [k, rest = ''] = str.split('|');
  if (k !== key) return fresh;
  const values = rest.split(',').map(Number).slice(0, PER_SET);
  while (values.length < PER_SET) values.push(0);
  return { key, values: values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)) };
}

export function formatSlot({ key, values }) {
  return `${key}|${values.map((v) => Math.round(v * 100) / 100).join(',')}`;
}

/** Applies one event to a challenge's value; returns the new value. */
export function apply(ch, value, ev, amount) {
  if (ch.ev !== ev) return value;
  if (ch.kind === 'best') return Math.max(value, amount);
  if (ch.kind === 'sum') return value + Math.max(0, amount);
  if (ch.kind === 'count') return ch.min && amount < ch.min ? value : value + 1;
  return value;
}

export const isDone = (ch, value) => value >= ch.target - 1e-9;

/** 0–1 for a progress bar. */
export const fraction = (ch, value) => Math.max(0, Math.min(1, value / ch.target));

/**
 * One event against a set of challenges. Returns { values, completed: [index…], all }, where
 * `completed` lists the challenges this event finished and `all` is true if it finished the set.
 */
export function step(challenges, values, ev, amount) {
  const next = values.slice();
  const completed = [];
  challenges.forEach((ch, i) => {
    const before = values[i] || 0;
    next[i] = apply(ch, before, ev, amount);
    if (!isDone(ch, before) && isDone(ch, next[i])) completed.push(i);
  });
  const all = completed.length > 0 && challenges.every((ch, i) => isDone(ch, next[i]));
  return { values: next, completed, all };
}

/** The daily streak after finishing a daily challenge on `today`: 'YYYY-MM-DD|n'. */
export function bumpStreak(str, today) {
  const [k, n] = typeof str === 'string' ? str.split('|') : [];
  if (k === today) return str;
  const prev = Number(n) || 0;
  return `${today}|${k && daysBetween(k, today) === 1 ? prev + 1 : 1}`;
}

/** Days in the streak as it stands today (0 if it lapsed: no daily done yesterday or today). */
export function currentStreak(str, today) {
  if (typeof str !== 'string') return 0;
  const [k, n] = str.split('|');
  const gap = daysBetween(k, today);
  return gap === 0 || gap === 1 ? Number(n) || 0 : 0;
}

/* ------------------------------------------------------------------ saving */

/**
 * How two copies of a progress value combine (this browser's and the lobby server's):
 * bit sets ('…Bits') are joined, dated slots keep the later date (the same date: the higher
 * of each value), other numbers keep the higher.
 */
export function mergeValue(key, mine, theirs) {
  if (mine === undefined) return theirs;
  if (theirs === undefined) return mine;
  if (key.endsWith('Bits') && typeof mine === 'number' && typeof theirs === 'number') return (mine | theirs) >>> 0;
  if (typeof mine === 'number' && typeof theirs === 'number') return Math.max(mine, theirs);
  const dated = /^\d{4}-\d\d-\d\d\|/;
  if (typeof mine === 'string' && typeof theirs === 'string' && dated.test(mine) && dated.test(theirs)) {
    const [a, ra] = mine.split('|'), [b, rb] = theirs.split('|');
    if (a !== b) return a > b ? mine : theirs;
    const va = ra.split(',').map(Number), vb = rb.split(',').map(Number);
    return `${a}|${va.map((v, i) => Math.max(v || 0, vb[i] || 0)).join(',')}`;
  }
  return mine;
}

/* ------------------------------------------------------------------ records for the leaderboard */

export { RECORDS, popCount, recordsOf, cleanRecords } from '../../shared/records.js';

/** Leaderboard rows for one record: [{ name, value, you }] best first, players without one left out. */
export function rank(key, people) {
  return people
    .filter((p) => typeof p.rec?.[key] === 'number')
    .map((p) => ({ name: p.name, value: p.rec[key], you: !!p.you, online: !!p.online }))
    .sort((a, b) => b.value - a.value || (a.you ? -1 : b.you ? 1 : a.name.localeCompare(b.name)));
}
