/**
 * Kicking and punching on foot (src/game/Brawl.js does the rest): the numbers, who a strike hits,
 * and what it does to them. No three.js or DOM, so strike.test.mjs runs it in Node.
 *
 * Directions are yaws like the player's `facing`: 0 faces -z, forward is (-sin, -cos).
 *
 *   punch  quick, short reach: someone hit staggers back; a third punch in a row puts them down
 *   kick   slower, longer reach: knocks someone flat (Npc.knockDown / walkers), or kicks the ball
 */

export const STRIKES = {
  punch: {
    reach: 1.3, // m from your middle to theirs (people are ~0.35 m round)
    cone: 0.42, // cos of the half-angle in front of you that counts (~65°)
    windup: 0.13, // s from the key press to the fist landing (matches the swing)
    cooldown: 0.36, // s before the next strike
    push: 2.4, // m/s the stagger throws them back
    clip: 'Punch',
  },
  kick: {
    reach: 1.5,
    cone: 0.36,
    windup: 0.2, // the Kick clip's foot is out at ~0.2 s
    cooldown: 0.55,
    push: 4.2, // m/s: they go over
    clip: 'Kick',
  },
};

/** Punches landed this close together (s) count as one combo. */
export const COMBO_GAP = 1.6;
/** The punch in a combo that knocks someone down. */
export const COMBO_DOWN = 3;
/** How far you turn towards the nearest target when you strike (rad): forgiving aim. */
export const AUTO_AIM = 1.25;

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The best target for a strike from (x, z) facing `yaw`: the nearest one inside `reach` and in front
 * of you (within `cone`, after turning up to `aim` rad towards it). targets: [{ x, z, ... }].
 * Returns { target, yaw (the way to strike), d } or null.
 */
export function pickTarget(x, z, yaw, targets, { reach, cone }, aim = AUTO_AIM) {
  let best = null, bestScore = Infinity;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  for (const t of targets) {
    const dx = t.x - x, dz = t.z - z, d = Math.hypot(dx, dz);
    if (d > reach + (t.r ?? 0.35) - 0.35) continue;
    // right on top of you: always in front
    const facing = d < 0.25 ? 1 : (dx * fx + dz * fz) / d;
    const turn = d < 0.25 ? 0 : Math.abs(wrap(Math.atan2(-dx, -dz) - yaw));
    if (facing < cone && turn > aim) continue;
    // nearest wins, things in front over things you'd have to turn to
    const score = d + turn * 0.6;
    if (score < bestScore) { bestScore = score; best = { target: t, d, yaw: d < 0.25 ? yaw : Math.atan2(-dx, -dz) }; }
  }
  return best;
}

/**
 * Turns the strike towards a target in reach, if any (its yaw), else keeps your facing.
 * Only turns as far as AUTO_AIM.
 */
export function aimYaw(yaw, hit) {
  if (!hit) return yaw;
  const d = wrap(hit.yaw - yaw);
  return yaw + Math.max(-AUTO_AIM, Math.min(AUTO_AIM, d));
}

/**
 * Tracks punches on one person (their own `combo` record): returns how many in a row this is.
 * `now` in seconds.
 */
export function comboCount(rec, now) {
  if (!rec.at || now - rec.at > COMBO_GAP) rec.n = 0;
  rec.n = (rec.n || 0) + 1;
  rec.at = now;
  return rec.n;
}

/**
 * What a strike does to someone: { down: knocked flat?, vx, vz: the push (m/s) }. kind 'punch' |
 * 'kick'; yaw: the way the strike goes; power: the striker's Brawling stat multiplier (mods.hit);
 * combo: which punch in a row this is (comboCount); downAt: the punch that floors them
 * (mods.knockdown: 2 for a 10 in Brawling, 4 for 1–2).
 */
export function strikeOutcome(kind, yaw, { power = 1, combo = 1, downAt = COMBO_DOWN } = {}) {
  const s = STRIKES[kind];
  const down = kind === 'kick' || combo >= downAt;
  const push = s.push * power * (kind === 'punch' && down ? 1.5 : 1);
  return { down, vx: -Math.sin(yaw) * push, vz: -Math.cos(yaw) * push };
}

/**
 * Kicking the ball with the kick key: the ball goes the way you kick it (from you to the ball when
 * it's off to one side, so it never goes backwards through you). Returns the yaw, or null if the
 * ball's out of reach, behind you or up in the air.
 * ball: { x, z, h (height of its bottom above the ground) }.
 */
export function ballKickYaw(x, z, yaw, ball, reach = STRIKES.kick.reach) {
  if (ball.h > 1.1) return null;
  const dx = ball.x - x, dz = ball.z - z, d = Math.hypot(dx, dz);
  if (d > reach) return null;
  if (d < 0.3) return yaw;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  if ((dx * fx + dz * fz) / d < 0.1) return null; // behind you
  // between your facing and the line through the ball
  const to = Math.atan2(-dx, -dz);
  return yaw + wrap(to - yaw) * 0.6;
}

/** Lines for someone who's been hit (the pedestrians in walkers.js, and the characters in Brawl.js). */
export const STRUCK_SHOUTS = ['Oi! What was that for?!', 'Ow! Pack it in!', 'Do that again and see!', 'You\'re mental, you!', 'Leave it out!'];
export const FLOORED_SHOUTS = ['Ow! My back!', 'I\'m telling your mum!', 'Right, I\'m calling the police!', 'What did I do?!'];
/** Getting back up. */
export const UP_SHOUTS = ['I\'m alright… I think.', 'That\'s gonna bruise.', 'Not funny, that.', 'I felt that.'];
export const LANO_SHOUTS = ['Oi! I\'m not playing if you\'re like that!', 'Ow! I thought we were mates!', 'Do that again and you\'re getting the ball in your face!'];
/** Passers-by who see it (the 'fight' alarm, walkers.js). */
export const FIGHT_SHOUTS = ['There\'s a fight!', 'Someone call the police!', 'Leave them alone!', 'Pack it in, you lot!'];
export const HANDBALL = ['Handball!', 'That\'s a handball, that!'];
