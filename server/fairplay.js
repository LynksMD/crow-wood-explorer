import { START_POUNDS } from '../src/game/money.js';
import { CROW_COUNT, cleanEquipped, unlocked } from '../src/game/cosmetics.js';
import { STARS, PER_SET } from '../src/game/challenges.js';

/**
 * Fair play for saved progress (Room.onSave). A player's browser does the playing, so anyone can
 * change what it says (the console, editing localStorage, a hand-made WebSocket message). The
 * server can't see the playing, but it can refuse progress no one could have earned, so that
 * cheated numbers never reach the save, the friends leaderboard or what other players see you wear:
 *
 *  - money: what you've earned can only go up as fast as the jobs pay (src/game/jobs), MONEY_EARN_PER_MIN,
 *    and a save being loaded can't have more than MONEY_EARN_PER_DAY for every day there's been work.
 *    A new job that pays better: raise them.
 *  - records: each one has a ceiling well past anything seen in play; past it, the record is dropped.
 *  - stars: at most what every daily and weekly challenge since the park opened would have paid.
 *  - crows: only the 24 that exist.
 *  - cosmetics: only items your (checked) progress has unlocked.
 *
 * In single-player, whatever runs in your own browser is yours to change: that can't be stopped,
 * and it only changes your own game. This keeps it out of everyone else's.
 */

/** The most money (pence) a player can earn per minute of play: a quick paper round's £2.50 in about a minute. */
export const MONEY_EARN_PER_MIN = 300;

/** Minutes of that which can be saved up: the bonus at the end of a job lands all at once. */
export const MONEY_BANK_MIN = 5;

/**
 * When a player's next earnings count from, after a save at `now`: only the time their wages used up
 * is gone (the rest is kept, up to MONEY_BANK_MIN), so saving often doesn't cost them any.
 */
export function earningSince(since, earnedBefore, earnedAfter, now) {
  const used = (Math.max(0, pence(earnedAfter) - pence(earnedBefore)) / MONEY_EARN_PER_MIN) * 60000;
  return Math.min(now, Math.max(now - MONEY_BANK_MIN * 60000, since + used));
}

/** …and a day, on average, in a save being loaded (there's no telling how long they played): eight rounds. */
export const MONEY_EARN_PER_DAY = 2000;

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
 * `before`: what the server last kept for this player (or null), `minutes`: how long since then.
 */
export function fairProgress(progress, { now, before = null, minutes = 0 } = {}) {
  const out = { ...progress };
  for (const [key, ceiling] of Object.entries(RECORD_CEILING)) {
    if (typeof out[key] === 'number' && out[key] > ceiling) delete out[key];
  }
  if (typeof out.crowBits === 'number') out.crowBits = (out.crowBits >>> 0) & ((1 << CROW_COUNT) - 1);
  if (typeof out.stars === 'number' && out.stars > maxStars(now)) out.stars = maxStars(now);

  // money: what you've spent only goes up; what you've earned can only be what the game could have
  // paid you, plus the top-up money.js makes when the starting amount is cut below what you'd spent
  if ('moneyEarned' in out || 'moneySpent' in out) {
    const spent = Math.max(pence(out.moneySpent), pence(before?.moneySpent));
    const topUp = Math.max(0, spent - START_POUNDS * 100);
    const paid = before ? pence(before.moneyEarned) + Math.floor(Math.max(0, minutes) * MONEY_EARN_PER_MIN) : maxEarned(now);
    out.moneySpent = spent;
    out.moneyEarned = Math.min(pence(out.moneyEarned), Math.max(topUp, paid));
  }
  return out;
}

/** Only cosmetics this progress has unlocked, one per slot. */
export function fairEquipped(equipped, progress) {
  const have = unlocked(progress);
  return cleanEquipped(equipped).filter((id) => have.has(id));
}
