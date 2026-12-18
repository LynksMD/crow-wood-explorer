import { GRAPPLE } from './settings.js';
import { STAT_AVERAGE, normaliseStats } from '../../characters/stats.js';

/**
 * The struggle in a clinch, with no three.js (grapple.test.mjs). You press Y to tighten your grip;
 * they wriggle against it all the time, harder the stronger they are compared with you.
 */

/** Grip from a character's stats: the average of Strength (power) and Brawling. */
export const gripOf = (stats) => {
  const s = normaliseStats(stats);
  return (s.power + s.brawl) / 2;
};

export class Struggle {
  /** mine, theirs: grips (0–10). */
  constructor(mine = STAT_AVERAGE, theirs = STAT_AVERAGE, rules = GRAPPLE) {
    Object.assign(this, { mine: Math.max(1, mine), theirs: Math.max(1, theirs), rules });
    this.bar = rules.START;
  }

  /** You pressed Y. pin: they're on their back. */
  press(pin = false) {
    this.bar = Math.min(1, this.bar + (pin ? this.rules.BREAK : this.rules.PRESS) * (this.mine / STAT_AVERAGE));
  }

  /** Time passes. Returns true if they've got out of your grip. */
  tick(dt) {
    this.bar -= this.rules.RESIST * (this.theirs / this.mine) * dt;
    return this.bar <= 0;
  }

  /** A takedown or a throw: does it work? (If not, it costs you.) */
  attempt() {
    if (this.bar >= this.rules.NEED) return true;
    this.bar = Math.max(0, this.bar - this.rules.MISS);
    return false;
  }
}

/** They've got out of your grip: do they turn it round and grab you? */
export function reverses(theirs, rand = Math.random, rules = GRAPPLE) {
  return theirs >= rules.REVERSE_GRIP || rand() < rules.REVERSE_CHANCE;
}

/** You've been grabbed: mash Y up to 1 before the time's up. */
export class Escape {
  constructor(mine = STAT_AVERAGE, rules = GRAPPLE) {
    Object.assign(this, { mine: Math.max(1, mine), rules });
    this.bar = 0;
    this.t = 0;
  }

  press() {
    this.bar = Math.min(1, this.bar + this.rules.ESCAPE_PRESS * (this.mine / STAT_AVERAGE));
  }

  /** Returns 'free', 'thrown' or null (still going). */
  tick(dt) {
    this.t += dt;
    if (this.bar >= 1) return 'free';
    return this.t >= this.rules.ESCAPE ? 'thrown' : null;
  }
}
