/**
 * Once Bounce: the rules and score, with no three.js or DOM, so they can be tested in Node
 * (src/game/onceBounceRules.test.mjs). Football.js turns ball physics and key presses into
 * the events below and shows the result.
 *
 * Players: 0 = you, 1 = Lano. Each player owns one half of the court.
 *
 *  1. The server drops the ball from their hands and keeps it up.
 *  2. Every turn needs at least MIN_TOUCHES keepy-uppies before the ball can be returned.
 *  3. A return must land inside the lines, in the other player's half. It may bounce there
 *     ONCE; the receiver must then catch it with a keepy-uppy before it lands again.
 *     (A tap before that bounce doesn't count: let it bounce first.)
 *  4. You lose the point if the ball hits the ground on your turn (after the one allowed
 *     bounce), or if your return lands outside the lines, short (in your own half) or hits
 *     the fence on the full.
 *  5. Trick bonus: BONUS_TOUCHES keepy-uppies in one turn earns +1 point (once per turn).
 *  6. Serve alternates each point. First to WIN_SCORE wins.
 */

export const WIN_SCORE = 7;
export const MIN_TOUCHES = 2;
export const BONUS_TOUCHES = 6;

export const NAMES = ['You', 'Lano'];

/**
 * phase:
 *  'intro'  rules card, waiting for the player to start
 *  'serve'  the server holds the ball (turn = server)
 *  'juggle' the player whose turn it is is keeping the ball up
 *  'flight' a return is in the air towards the receiver (turn = receiver); bounced = it has
 *           had its one bounce in the receiver's half
 *  'point'  a point has just been won (lastPoint says why); next serve follows
 *  'over'   someone reached WIN_SCORE
 */
export function createMatch({ winScore = WIN_SCORE, minTouches = MIN_TOUCHES, bonusTouches = BONUS_TOUCHES } = {}) {
  return {
    winScore, minTouches, bonusTouches,
    score: [0, 0],
    phase: 'intro',
    server: 0,
    firstServer: 0,
    turn: 0,
    touches: 0,
    bounced: false,
    bonusTaken: false,
    lastKicker: -1,
    rally: 0, // returns in this point
    points: 0, // points played
    lastPoint: null, // { winner, loser, reason, text }
    winner: null,
    best: [0, 0], // most keepy-uppies in one turn, per player
  };
}

/** From the intro card (or after a point) to the next serve. */
export function startPoint(m) {
  if (m.phase === 'over') return m;
  m.phase = 'serve';
  m.turn = m.server;
  m.touches = 0;
  m.bounced = false;
  m.bonusTaken = false;
  m.lastKicker = -1;
  m.rally = 0;
  return m;
}

/** The server lets go of the ball: it's in play, and the next ground touch is a drop. */
export function release(m, who) {
  if (m.phase !== 'serve' || who !== m.server) return { ok: false, why: 'not-serving' };
  m.phase = 'juggle';
  m.bounced = true; // a serve doesn't get a bounce
  return { ok: true };
}

/**
 * A keepy-uppy by `who`. Returns { ok, why?, bonus?, over? }.
 * why: 'not-your-turn' | 'bounce-first' | 'not-in-play'
 */
export function tap(m, who) {
  if (m.phase === 'flight') {
    if (who !== m.turn) return { ok: false, why: 'not-your-turn' };
    if (!m.bounced) return { ok: false, why: 'bounce-first' };
    m.phase = 'juggle';
  } else if (m.phase !== 'juggle') {
    return { ok: false, why: 'not-in-play' };
  }
  if (who !== m.turn) return { ok: false, why: 'not-your-turn' };
  m.touches++;
  m.best[who] = Math.max(m.best[who], m.touches);
  if (m.touches >= m.bonusTouches && !m.bonusTaken) {
    m.bonusTaken = true;
    m.score[who]++;
    const over = checkOver(m, who);
    return { ok: true, bonus: true, over };
  }
  return { ok: true };
}

/** Can `who` return the ball now (enough keepy-uppies)? */
export function canReturn(m, who) {
  return m.phase === 'juggle' && who === m.turn && m.touches >= m.minTouches;
}

/** `who` sends the ball to the other half. Returns { ok, why? }. why: 'need-touches' | … */
export function kick(m, who) {
  if (m.phase !== 'juggle' || who !== m.turn) return { ok: false, why: 'not-your-turn' };
  if (m.touches < m.minTouches) return { ok: false, why: 'need-touches' };
  m.phase = 'flight';
  m.lastKicker = who;
  m.turn = 1 - who;
  m.touches = 0;
  m.bounced = false;
  m.bonusTaken = false;
  m.rally++;
  return { ok: true };
}

/**
 * The ball touched the ground.
 * where: { inCourt: inside the lines, half: 0 | 1 whose half it landed in }
 * Returns the point result ({ winner, loser, reason }) or null if play goes on.
 */
export function landed(m, { inCourt, half }) {
  if (m.phase === 'juggle') return fault(m, m.turn, 'drop');
  if (m.phase !== 'flight') return null;
  if (!m.bounced) {
    if (!inCourt) return fault(m, m.lastKicker, 'out');
    if (half !== m.turn) return fault(m, m.lastKicker, 'short');
    m.bounced = true;
    return null;
  }
  return fault(m, m.turn, 'two-bounces');
}

/** The ball hit the cage fence. On the full from a return, that's out. */
export function hitFence(m) {
  if (m.phase === 'flight' && !m.bounced) return fault(m, m.lastKicker, 'fence');
  return null;
}

const REASONS = {
  drop: (l) => (l === 0 ? 'You dropped it!' : 'Lano dropped it!'),
  'two-bounces': (l) => (l === 0 ? 'It bounced twice — catch it after one bounce.' : 'Two bounces — Lano missed it!'),
  out: (l) => (l === 0 ? 'Out! Your return missed the court.' : 'Out! Lano\'s return missed the court.'),
  fence: (l) => (l === 0 ? 'Out! Your return hit the fence on the full.' : 'Out! Lano\'s return hit the fence on the full.'),
  short: (l) => (l === 0 ? 'Short! Your return didn\'t reach Lano\'s half.' : 'Short! Lano\'s return didn\'t reach your half.'),
  forfeit: (l) => (l === 0 ? 'You stopped playing.' : 'Lano gave up the point.'),
};

/** `loser` loses the point. Serve alternates. */
export function fault(m, loser, reason) {
  if (m.phase === 'point' || m.phase === 'over' || m.phase === 'intro') return null;
  const winner = 1 - loser;
  m.score[winner]++;
  m.points++;
  m.lastPoint = { winner, loser, reason, text: (REASONS[reason] || (() => reason))(loser) };
  m.server = (m.firstServer + m.points) % 2;
  m.turn = -1;
  if (!checkOver(m, winner)) m.phase = 'point';
  return m.lastPoint;
}

function checkOver(m, who) {
  if (m.score[who] < m.winScore) return false;
  m.phase = 'over';
  m.winner = who;
  m.turn = -1;
  return true;
}

/** Rematch: same settings, scores back to 0, straight to the first serve. */
export function restart(m) {
  const fresh = createMatch(m);
  Object.assign(m, fresh);
  return startPoint(m);
}
