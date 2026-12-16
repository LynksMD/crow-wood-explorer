/**
 * The chippy's leaflets: how far apart the houses are, how long you get for the bonus, and what it
 * pays (tested in leaflets.test.mjs; no three.js). Change the numbers in LEAFLETS and the rest follows.
 */
export const LEAFLETS = {
  houses: 12, // on a round: a menu each
  perLeaflet: 20, // pence each, through the letterbox
  bonus: 60, // pence on top for the lot in good time
  first: [10, 110], // m from the chippy to the first house
  next: [4, 32], // m from one to the next (along the street, not all over the estate)
  away: 200, // m: never further from the chippy than this
  reach: 1.9, // m from a front door: you've got to walk up the path
  path: 6, // m straight out from the door that's got to be clear to walk
  notice: 9, // m: going by this close on wheels, you're told it's on foot only
  pace: 3.4, // m/s: the bonus time is the way round at this speed (a jog)…
  each: 5, // …and this many seconds a house, up the path and back
};

/** The most a round pays. */
export const leafletPay = (rules = LEAFLETS) => rules.houses * rules.perLeaflet + rules.bonus;
