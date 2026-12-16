/**
 * The Sur-Ron owners (src/game/bikes/Owners.js): nobody leaves a £4,000 Sur-Ron Light Bee X on its
 * own at the skate pad, so each one has its owner sat on it. Take it off him, or hit him, and the
 * knife comes out: he comes for you and keeps coming till one of you is down.
 * The numbers and the rules, with no three.js or DOM, so owners.test.mjs runs them in Node.
 */

export const OWNER = {
  HP: 55, // his health: about six punches, or three kicks and a punch
  HIT: { punch: 9, kick: 16 }, // what your punches and kicks take off him
  STAGGER: 0.35, // s a punch rocks him back for (it spoils a stab he's winding up)
  FLOORED: 1.5, // s on the floor after a kick, or the third punch in a row
  // his knife
  STAB: 20, // health a stab takes off you (five from full; resting brings it back)
  REACH: 1.35, // m: he winds up when you're this close…
  LANDS: 1.75, // …and it lands if you're still within this, and in front of him
  CONE: 0.25, // cos of the half-angle in front of him a stab reaches (~75°)
  WINDUP: 0.5, // s from raising the knife to the thrust: your chance to step back or hit him first
  COOLDOWN: 0.85, // s after a stab before the next windup
  BIKE_SPEED: 4, // m/s: on a bike slower than this (or stopped) he can reach you, and you're stabbed off it
  // chasing
  RUN: 6.3, // m/s: about as quick as you sprinting
  WALK: 1.6, // m/s going back to his spot
  WARN_AT: 5.5, // m: come this close while he's sat on it and he tells you to keep walking
  LOSE_AT: 140, // m: past this he's lost you (on his own bike, flat out, you're gone)
  BACK_AFTER: 120, // s out cold before he's back by his bike (when you're nowhere near)
  AWAY: 60, // m you have to be away for him to come back
};

/** What he does with your hits: damage, and whether it floors him. */
export function ownerHit(kind, down, O = OWNER) {
  return { damage: O.HIT[kind] || 0, floor: !!down || kind === 'kick' };
}

/**
 * Whether a stab from (ox, oz), him facing `yaw` (0 faces -z), lands on you at (px, pz).
 * Returns the distance if it lands, else false.
 */
export function stabLands(ox, oz, yaw, px, pz, O = OWNER) {
  const dx = px - ox, dz = pz - oz, d = Math.hypot(dx, dz);
  if (d > O.LANDS) return false;
  if (d < 0.3) return d;
  const facing = (dx * -Math.sin(yaw) + dz * -Math.cos(yaw)) / d;
  return facing >= O.CONE ? d : false;
}

/**
 * Can he get at you where you are: on foot, or on a bike going slowly enough to grab, never in a
 * car (he's not getting through the window). `you`: { onFoot, bike, speed }.
 */
export const reachable = (you, O = OWNER) => you.onFoot || (you.bike && you.speed < O.BIKE_SPEED);

/** The lines. */
export const WARN = ['Keep walking, lad.', 'What you looking at?', 'Don\'t even think about it.', 'Touch the bike and see what happens.', 'Go on. Do one.'];
export const DRAWN = ['That\'s MY bike!', 'You\'re dead, you!', 'Big mistake, lad.', 'Get off my bike!', 'You don\'t touch the Sur-Ron.'];
export const CHASE = ['Come here!', 'You can\'t run forever!', 'I know where you live!', 'Get back here!'];
export const LOST = ['I\'ll find you.', 'Next time, lad.', 'Watch your back.'];
export const STAGGERED = ['Is that all you\'ve got?', 'Ha! Tickles.', 'Big mistake.'];
export const DOWN_FOR_GOOD = ['Ugh…', 'My… bike…'];
export const STABBED_OFF = ['Stabbed off the Sur-Ron!', 'He dragged you off it!'];
