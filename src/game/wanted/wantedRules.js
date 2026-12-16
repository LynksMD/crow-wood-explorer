import { HEAT } from '../story/heat.js';
import { WANTED } from './settings.js';

/**
 * How much trouble you're in (tested in wanted.test.mjs; no three.js). Crimes add heat, it cools off
 * when you've behaved for a bit, and enough of it is a star. Once you have a star you keep it till
 * you get away or get caught (Wanted.js), and then it all starts again from nothing.
 */
export class Trouble {
  constructor(rules = WANTED) {
    this.rules = rules;
    this.clear();
  }

  clear() {
    this.heat = 0;
    this.quiet = 0; // s since the last crime
    this.stars = 0;
  }

  /** You've done something. Returns true if that's another star. */
  crime(kind) {
    const worth = this.rules.CRIMES[kind] || 0;
    if (!this.rules.ON || !worth) return false;
    this.heat += worth;
    this.quiet = 0;
    const was = this.stars;
    this.stars = Math.max(was, starsAt(this.heat, this.rules));
    return this.stars > was;
  }

  /** Straight to this many stars, whatever MAX_STARS says (a mission, a test). 0: let off. */
  set(stars) {
    this.clear();
    this.stars = Math.max(0, Math.min(this.rules.STARS.length, Math.round(stars) || 0));
    if (this.stars) this.heat = this.rules.STARS[this.stars - 1].heat;
  }

  update(dt) {
    this.quiet += dt;
    if (!this.stars && this.quiet > this.rules.COOL_AFTER) this.heat = Math.max(0, this.heat - (this.rules.COOL_RATE / 60) * dt);
  }
}

/** How many stars this much heat is. */
export function starsAt(heat, rules = WANTED) {
  return rules.STARS.slice(0, rules.MAX_STARS).filter((s) => heat >= s.heat).length;
}

/** The PCSOs' own numbers (src/game/story/heat.js) with a star's on top. */
export function chaseRules(stars, rules = WANTED) {
  const s = rules.STARS[Math.max(1, stars) - 1];
  return { ...HEAT, OFFICERS: s.officers, CHASE: s.speed, JOG: Math.min(HEAT.JOG, s.speed), SEE_AHEAD: s.sees, LOSE_AFTER: s.loseAfter, SEARCH_TIME: s.search };
}
