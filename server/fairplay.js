import { START_POUNDS } from '../src/game/money.js';
import { CROW_COUNT, cleanEquipped, unlocked } from '../src/game/cosmetics.js';
import { STARS, PER_SET } from '../src/game/challenges.js';
import { popCount } from '../shared/records.js';

/**
 * Fair play for saved progress (Room.onSave). A player's browser does the playing, so anyone can
 * change what it says (the console, editing localStorage, a hand-made WebSocket message). The
 * server can't see the playing, but it can refuse progress no one could have earned, so that
 * cheated numbers never reach the save, the friends leaderboard or what other players see you wear:
 *
 *  - money: a save being loaded, or one an account sends (its own copy), can't have more than
 *    MONEY_EARN_PER_DAY for every day there's been work (claiming a fortune), and money spent never goes back down.
 *  - records: each one has a ceiling well past anything seen in play; past it, the record is dropped.
 *  - stars: at most what every daily and weekly challenge since the park opened would have paid.
 *  - crows: only the 24 that exist.
 *  - cosmetics: only items your (checked) progress has unlocked.
 *
 * In single-player, whatever runs in your own browser is yours to change: that can't be stopped,
 * and it only changes your own game. This keeps it out of everyone else's.
 *
 * Online it goes further (`witnessed`): progress only goes up past what the server already kept
 * for you when the server saw you earn it. A record needs you to have just been on the thing it's
 * for (a swing for a swing jump, the slide, the roundabout, the skateboard, the driver's seat for
 * a drift); stars, crows and Once Bounce wins can only come as fast as anyone could earn them in
 * the time you've been in the lobby; a keeper win needs a showdown the server saw you win. Money
 * is only what the server saw you earn (server/jobs.js: a job it watched you do, paid by the job's
 * own rules), less what you've told it you spent. So progress made offline stays in your own
 * browser (and counts there) but only reaches the leaderboard once it's been earned again online.
 */

/**
 * The most money (pence) a save can say you've earned, per day since the jobs came in, on average: no claim
 * gets past it (a fortune). Online money is only what the server watched you earn, so this is a backstop
 * there; for an account's own copy (what it earned on its own, which the server can't see) it's the only
 * limit. Eight hours a day of back-to-back paper rounds, flat out (about a round every 75 s).
 */
export const MONEY_EARN_PER_DAY = 8 * 48 * 250;

/** The day the first job (the paper round) came in. */
export const JOBS_MS = Date.UTC(2026, 11, 16);

/** The most anyone could have earned by `now`. */
export const maxEarned = (now) => Math.max(0, Math.floor((now - JOBS_MS) / 86400000) + 1) * MONEY_EARN_PER_DAY;

/** Records past these aren't believable (each is several times the best seen in play). */
export const RECORD_CEILING = {
  swingJump: 150, // m (a mega swing flings you at up to 30 m/s: about 90-100 m flat out)
  slideSpeed: 60, // mph
  roundaboutSpins: 500,
  skateAir: 8, // s
  skateSpin: 3600, // degrees
  driftBest: 500000, // points
  onceBounceWins: 5000,
  onceBounceGames: 10000,
};

/** The day the park opened (the first commit): no one has played longer than this. */
export const OPENED_MS = Date.UTC(2026, 11, 13);

/** The most stars anyone could have by `now`: every challenge of every day and week since the park opened. */
export function maxStars(now) {
  const days = Math.max(0, Math.floor((now - OPENED_MS) / 86400000)) + 1;
  const weeks = Math.floor(days / 7) + 1;
  return days * (PER_SET * STARS.day + STARS.dayAll) + weeks * (PER_SET * STARS.week + STARS.weekAll);
}

const pence = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/**
 * Progress made believable (a new object; the input is a sanitised profile's progress).
 * `before`: what the server last kept for this player (or null).
 */
export function fairProgress(progress, { now, before = null } = {}) {
  const out = { ...progress };
  for (const [key, ceiling] of Object.entries(RECORD_CEILING)) {
    if (typeof out[key] === 'number' && out[key] > ceiling) delete out[key];
  }
  if (typeof out.crowBits === 'number') out.crowBits = (out.crowBits >>> 0) & ((1 << CROW_COUNT) - 1);
  if (typeof out.stars === 'number' && out.stars > maxStars(now)) out.stars = maxStars(now);

  // money: what you've spent only goes up; what you've earned can't be a fortune nobody could have earned
  // (past the top-up money.js makes when the starting amount is cut below what you'd spent)
  if ('moneyEarned' in out || 'moneySpent' in out) {
    const spent = Math.max(pence(out.moneySpent), pence(before?.moneySpent));
    const topUp = Math.max(0, spent - START_POUNDS * 100);
    out.moneySpent = spent;
    out.moneyEarned = Math.min(pence(out.moneyEarned), Math.max(topUp, maxEarned(now)));
  }
  return out;
}

/** Only cosmetics this progress has unlocked, one per slot. */
export function fairEquipped(equipped, progress) {
  const have = unlocked(progress);
  return cleanEquipped(equipped).filter((id) => have.has(id));
}

/** What each record needs the server to have seen you on (Room: p.seen, from the `r` in your position updates). */
export const RECORD_EVIDENCE = {
  swingJump: 'swing', slideSpeed: 'slide', roundaboutSpins: 'roundabout', skateAir: 'skate', skateSpin: 'skate', driftBest: 'drive',
};
/** How recently (ms) you must have been on it: you jump off a swing, then the record is set and saved. */
export const EVIDENCE_MS = 30000;
/** The fastest anyone earns these, per minute in a lobby (generous: a challenge can take seconds). */
export const RATE_PER_MIN = { stars: 4, crows: 2, onceBounceWins: 1, onceBounceGames: 1 };

/** Which kind of evidence a ride (`st.r`) or mode is: 'swing:2/1' → 'swing', 'p:Slide' → 'slide', 'skate'. */
export function evidenceOf(ride, driving) {
  if (driving) return 'drive';
  if (typeof ride !== 'string') return null;
  if (/^(?:swing|arch):/.test(ride) || ride === 'p:Flip' || ride === 'p:Fall') return 'swing'; // (a flip off a swing)
  if (ride === 'p:Slide') return 'slide';
  if (/^roundabout:/.test(ride)) return 'roundabout';
  if (ride === 'skate') return 'skate';
  return null;
}

/**
 * Progress limited to what the server saw being earned (a new object). `base`: what the server
 * kept for this player when they joined, `before`: what it kept at their last save, `seen`:
 * { swing: ms, … } when it last saw them on each, `minutes`: how long they've been in the lobby,
 * `wins`: showdowns with the keeper the server saw them win since they joined.
 */
export function witnessed(progress, { now, base = {}, before = {}, seen = {}, minutes = 0, wins = 0 }) {
  const out = { ...progress };
  base ||= {};
  before ||= {};
  const keep = (key) => { if (typeof before[key] === 'number') out[key] = before[key]; else delete out[key]; };
  for (const [key, kind] of Object.entries(RECORD_EVIDENCE)) {
    if (typeof out[key] !== 'number' || out[key] <= (before[key] || 0)) continue;
    if (!(now - (seen[kind] ?? -Infinity) <= EVIDENCE_MS)) keep(key);
  }
  const m = Math.max(0, minutes);
  const capAt = (key, max) => { if (typeof out[key] === 'number' && out[key] > max) out[key] = Math.max(max, before[key] || 0); };
  capAt('stars', (base.stars || 0) + Math.floor(m * RATE_PER_MIN.stars));
  capAt('onceBounceGames', (base.onceBounceGames || 0) + Math.floor(m * RATE_PER_MIN.onceBounceGames));
  capAt('onceBounceWins', Math.min((base.onceBounceWins || 0) + Math.floor(m * RATE_PER_MIN.onceBounceWins), out.onceBounceGames ?? Infinity));
  capAt('keeperBeaten', (base.keeperBeaten || 0) + wins);
  if (typeof out.crowBits === 'number') {
    // the crows you had when you joined, plus new ones (lowest first) no faster than anyone could find them
    const had = ((base.crowBits || 0) | (before.crowBits || 0)) >>> 0;
    const fresh = (out.crowBits & ~had) >>> 0;
    let room = Math.floor(m * RATE_PER_MIN.crows) - popCount(had & ~(base.crowBits || 0));
    let bits = had;
    for (let i = 0; i < 32 && room > 0; i++) if (fresh & (1 << i)) { bits |= 1 << i; room--; }
    out.crowBits = bits >>> 0;
  }
  return out;
}

/**
 * Online money (Room.onSave): the server's own count of what you've earned (`kept`: { moneyEarned, moneySpent }
 * as it last kept them; earnings only come from jobs it watched, server/jobs.js) and what you've told it you've
 * spent. `claimed`: the moneySpent your browser says now; `mark`: the moneySpent it said at its last save in this
 * lobby (null before its first). Only spending since then counts: what you spent on your own, before you joined,
 * came out of what you earned on your own, which the server never saw either. And it never takes you below
 * nothing: spending more than the server knows you had comes out of money it didn't see. Returns
 * { moneyEarned, moneySpent, mark }.
 */
export function onlineMoney(kept, claimed, mark) {
  const earned = pence(kept?.moneyEarned), spent = pence(kept?.moneySpent), now = pence(claimed);
  if (mark === null || mark === undefined) return { moneyEarned: earned, moneySpent: spent, mark: now };
  const have = Math.max(0, START_POUNDS * 100 + earned - spent);
  return { moneyEarned: earned, moneySpent: spent + Math.min(have, Math.max(0, now - pence(mark))), mark: Math.max(pence(mark), now) };
}
