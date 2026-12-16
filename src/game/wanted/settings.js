/**
 * Every setting of the wanted system, in one place. It's a first version for testing, so it's set to
 * be very lenient: change anything here and the rest follows (Wanted.js does what this says, and
 * wanted.test.mjs checks it whatever the numbers are).
 */
export const WANTED = {
  ON: true, // false: nothing you do counts, and nobody comes after you
  ONLINE: false, // true: in a lobby too (everyone has their own; not tested with real players yet)
  IN_STORY: false, // true: crimes count in Story Mode as well (a mission can use wanted.set either way)
  MAX_STARS: 2, // the most crimes can get you. There are rows for five below

  /** What gets you wanted. Each is worth some heat; a star is at the `heat` in its row below. 0: doesn't count. */
  CRIMES: {
    car: 20, // breaking into a parked car (5 → a star)
    carjack: 20, // pulling someone out of theirs
    hotwire: 20, // a moped or a motorbike
    runOver: 5, // someone you've knocked down with a car or a bike (20 → a star)
    punch: 0, // someone on the pavement you've floored
  },
  COOL_AFTER: 120, // s without a crime before your heat starts to go…
  COOL_RATE: 10, // …and how much goes a minute from then (a full star's worth takes ten)

  /**
   * Star by star. heat: where it starts. The rest is the chase, so higher stars can be made longer
   * and harder to lose by changing their rows (3 to 5 aren't reached until MAX_STARS is raised).
   *   officers   how many come (there are two PCSOs to send at the moment)
   *   speed      m/s they run (you sprint at 8.5 while your stamina lasts and walk at 4.2)
   *   sees       m they can see you from
   *   loseAfter  s out of their sight before they stop running at you and start looking
   *   search     s they look for before giving up
   *   away       m from all of them and you've lost them, whatever they're doing
   */
  STARS: [
    { heat: 100, officers: 1, speed: 5.2, sees: 26, loseAfter: 2, search: 6, away: 45 },
    { heat: 250, officers: 2, speed: 5.4, sees: 28, loseAfter: 2.5, search: 8, away: 50 },
    { heat: 450, officers: 2, speed: 5.4, sees: 28, loseAfter: 2.5, search: 8, away: 50 },
    { heat: 700, officers: 2, speed: 5.4, sees: 28, loseAfter: 2.5, search: 8, away: 50 },
    { heat: 1000, officers: 2, speed: 5.4, sees: 28, loseAfter: 2.5, search: 8, away: 50 },
  ],

  CAUGHT_HOLD: 3, // s they keep you when they catch you
  FINE: 0, // pence it costs you
  DRIVE_OFF: 2.5, // m/s: in a car or on a bike, they can only stop you if you're going slower than this
  REACH_IN: 2.4, // m: and they're this close
};
