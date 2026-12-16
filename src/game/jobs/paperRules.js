/**
 * The paper round's rules: how far apart the houses are, how long you get for the bonus, and what it
 * pays (tested in jobs.test.mjs; no three.js). Change the numbers in PAPER and the rest follows.
 */
export const PAPER = {
  houses: 8, // on a round: a paper each
  perPaper: 20, // pence each, as it lands
  bonus: 90, // pence on top for the whole round in good time
  first: [35, 150], // m from the shop to the first house
  next: [14, 75], // m from one to the next
  away: 260, // m: never further from the shop than this
  reach: 11, // m from a front door that you can throw a paper to it
  bike: 80, // m: a shop only has a round if there's a pedal bike kept this near it
  pace: 5.5, // m/s: the bonus time is the way round at this speed (a pedal bike does 11.5 flat out)…
  each: 3, // …and this many seconds a house
};

/** The most a round pays. */
export const roundPay = (rules = PAPER) => rules.houses * rules.perPaper + rules.bonus;
