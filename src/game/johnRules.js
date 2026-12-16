/**
 * 20p John: the numbers, what he says and how cross each answer makes him, with no three.js or
 * DOM, so they can be tested in Node (src/game/johnRules.test.mjs). John.js is the 3D side.
 *
 * Distances are metres. A degree of longitude is only 60% of a degree of latitude in Widnes, so
 * the ranges are circles rather than lat/lon boxes: 0.00005° ≈ 4.5 m, 0.0002° ≈ 18 m, 0.0004° ≈ 35 m.
 */
export const TALK_AT = 4.5; // this close, he's got you: the cutscene starts
export const SHOUT_AT = 18; // he spots you, shouts over and comes after you
export const LOSE_AT = 35; // get this far away and he gives up
export const COOLDOWN = 20; // s after an encounter before he'll bother you again
export const CHASE_SPEED = 6; // m/s, × your character's pace: quicker than a walk (4.2), slower than a run (8.5)
export const STROLL_SPEED = 1.3;
export const SEARCH = { CHANCE: 0.7, FAR: 35, FOR: [3, 7], TALK: 0.35 }; // rummaging about for change: how often, m he'll go to do it, s he's at it, how often he has something to say after
export const ROUNDS = 3; // he asks this many times, then gives it up
export const AFTER_ATTACK = 0.5; // what's left of his anger once he's had a go at you

/**
 * Say no to him and the knife comes out: a cutscene, in slow motion (src/game/John.js). Times
 * are real seconds; SLOW is how fast the rest of the game runs meanwhile.
 *   draw    close on him as the knife comes out
 *   fight   FIGHT HIM: land HITS punches before the knife reaches you (WINDOW)…
 *   disarm  …and it's out of his hand and he legs it, or
 *   stab    …it goes in. You go down, the screen goes black and you come round at the start.
 */
export const STAB = {
  DRAW: 1.3,
  WINDOW: 2.8,
  HITS: 5,
  DISARM: 2.6,
  STAB: 0.9, // the blow, nearly frozen
  DOWN: 2.8, // you on the ground, the camera rising over you
  BLACK: 1.1, // the screen black before you're back
  SLOW: { draw: 0.3, fight: 0.12, disarm: 0.3, stab: 0.05, down: 0.45 },
};

/** How the fight's going: 'won' (enough hits), 'lost' (out of time) or null (still going). */
export function fightResult(hits, t) {
  if (hits >= STAB.HITS) return 'won';
  return t >= STAB.WINDOW ? 'lost' : null;
}

/** How fast the game runs at `t` real seconds into a step of the stab scene, easing back to 1 at the end. */
export function slowAt(step, t) {
  const s = STAB.SLOW[step] ?? 1;
  if (step === 'disarm') return s + (1 - s) * Math.min(1, Math.max(0, (t - 1.2) / (STAB.DISARM - 1.2)));
  if (step === 'stab') return t < 0.12 ? 1 : s; // (the lunge at full pelt, then frozen on it)
  return s;
}

/** What he's after, and how likely (the chances add up to 1). */
export const ASKS = [
  { amount: '20p', chance: 0.5 },
  { amount: '50p', chance: 0.35 },
  { amount: '£1', chance: 0.15 },
];

/** '20p' → 20, '£1' → 100: what paying him costs you, in pence. */
export const askPence = (amount) => (amount.startsWith('£') ? Math.round(amount.slice(1) * 100) : parseInt(amount, 10));

export function pickAsk(rnd = Math.random) {
  let r = rnd();
  for (const a of ASKS) if ((r -= a.chance) < 0) return a.amount;
  return ASKS[0].amount;
}

/** How much each kind of answer adds to his anger (0–1): somewhere between the two numbers. */
// (broke: you said you'd pay, and couldn't)
export const TEMPER = { pay: [-0.3, -0.2], broke: [0.05, 0.12], polite: [0.08, 0.18], cheeky: [0.3, 0.42] };

/** His anger after an answer, 0 (calm) to 1 (he snaps). */
export function angerAfter(anger, kind, rnd = Math.random) {
  const [lo, hi] = TEMPER[kind];
  return Math.min(1, Math.max(0, anger + lo + (hi - lo) * rnd()));
}

/**
 * What happens after an answer: 'paid' is peaceful, 'again' he asks again, 'attack' the knife.
 * He snaps early once his anger's full; and if you still haven't paid by his last ask, he snaps anyway.
 */
export function outcome(kind, anger, round) {
  if (kind === 'pay') return 'paid';
  if (anger >= 1) return 'attack';
  return round + 1 >= ROUNDS ? 'attack' : 'again';
}

export const SHOUTS = ['Ey, mate! Got a sec?', 'Scuse me, pal! Pal!', 'Oi oi! Hang on a minute!', 'Mate! Don\'t walk off, mate!'];
export const FOUND = ['Nowt.', 'Who\'s had it?', 'Could\'ve sworn I dropped one here.', 'That\'s a button, that.', 'Come on, twenty pence, where are ya?'];
export const LOST = ['Suit yourself!', 'Alright, be like that!'];
export const PAID = ['Aw, you\'re a star, you are.', 'Nice one, mate. Proper gent.', 'Get in! God bless ya.'];
export const SNAPS = ['Right, that\'s it!', 'You\'ve done it now, pal!'];
export const LAST_STRAW = ['Right. Your choice, pal.', 'Wrong answer, mate.', 'All I wanted was {n}.'];
export const DISARMED = ['Argh! Me hand!', 'Alright, alright! I\'m going!', 'You\'re mental, you!'];
export const DEATH = ['All for {n}.', 'He only wanted {n}.', 'Should\'ve given him the {n}.'];
export const HUFFS = {
  broke: ['Skint as well, are ya?', 'Pull the other one.', 'You\'re worse off than me!'],
  polite: ['Hmm. Everyone says that.', 'Yeah, yeah. Heard it before.', 'Oh aye? Is that right?'],
  cheeky: ['You what?!', 'Watch your mouth, you!', 'Don\'t get clever with me!'],
};

/** Each time he asks: his line, and your three answers (pay, polite, cheeky). */
const TALK = [
  {
    ask: ['Got {n} for the bus, mate?', 'You couldn\'t lend us {n}, could ya?', 'I\'m only {n} short, pal. Help us out.'],
    polite: ['Sorry mate, I\'ve got no change on me.', 'Sorry pal, I only use my card.'],
    cheeky: ['Do I look like a cash machine?', 'What bus? You\'ve been here all week.'],
  },
  {
    ask: ['Come on, it\'s only {n}!', 'I\'ll pay you back. {n}, that\'s all.'],
    polite: ['Honestly, I\'ve got nothing. Sorry.', 'I would if I could, mate.'],
    cheeky: ['Try looking down the back of a bench.', 'I\'ll give you {n} to go away. Oh wait, no.'],
  },
  {
    ask: ['Last time I\'m asking. {n}.', 'I know you\'ve got {n}. I can hear it jingling.'],
    polite: ['They\'re just my keys. Sorry, mate.', 'Not today, pal. Take care of yourself.'],
    cheeky: ['Nice hat. Did you lose a bet?', 'Get a job, John.'],
  },
];

const pick = (list, rnd) => list[Math.min(list.length - 1, Math.floor(rnd() * list.length))];
export { pick };

/** Round 0, 1, 2…: { line, options: [{ kind, text }] } for the amount he's asking for. */
export function askRound(round, amount, rnd = Math.random) {
  const t = TALK[Math.min(round, TALK.length - 1)];
  const say = (list) => pick(list, rnd).replaceAll('{n}', amount);
  return {
    line: say(t.ask),
    options: [
      { kind: 'pay', text: `Go on then, here's ${amount}.` },
      { kind: 'polite', text: say(t.polite) },
      { kind: 'cheeky', text: say(t.cheeky) },
    ],
  };
}

/**
 * The conversation camera: an over-the-shoulder shot, just above head height, behind `near` and
 * looking at `far` (both { x, z }, y the ground). `side` (1 or -1) is which side of the line
 * between you and John the camera stays on. Both angles must use the same one, so each of you
 * keeps to your own side of the picture when it cuts (film's 180° rule): that's why it's worked
 * out from the fixed line you → John and not from whoever's in front.
 * On a tall phone screen it stands further back and tighter in, to keep both of you in view.
 */
export function overShoulder(near, far, line, side, aspect = 1.6, tighten = 1) {
  const dx = far.x - near.x, dz = far.z - near.z, d = Math.hypot(dx, dz) || 1;
  const ux = dx / d, uz = dz / d;
  const tall = aspect < 1;
  const back = (tall ? 1.7 : 1.15) * tighten, out = (tall ? 0.45 : 0.72) * tighten;
  return {
    cam: { x: near.x - ux * back - line.z * side * out, y: near.y + 1.98, z: near.z - uz * back + line.x * side * out },
    // (aimed below the face: the words and answers cover the bottom of the screen)
    look: { x: far.x - ux * 0.35, y: far.y + (tall ? 1.15 : 1.4), z: far.z - uz * 0.35 },
  };
}

/**
 * Where he stands to have a look behind something { x, z, r } (r: m from its middle to him): the far
 * side from where he's coming, or the nearest way round from there he can stand. Null if he can't.
 */
export function searchSpot(thing, from, free = () => true) {
  const a = Math.atan2(thing.x - from.x, thing.z - from.z);
  for (const turn of [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1]) {
    const x = thing.x + Math.sin(a + turn) * thing.r, z = thing.z + Math.cos(a + turn) * thing.r;
    if (free(x, z)) return { x, z, at: thing };
  }
  return null;
}
