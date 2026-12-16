/**
 * Your health (issue 55): one number, 0–HEALTH.MAX, that everything that can hurt you takes from,
 * so fights and crashes (and the combat to come) all go through the same place.
 *
 * What hurts (the numbers are below, with the rules that turn a hit into damage):
 *  - a punch or a kick from another player (src/game/Brawl.js hitBy / takeHit)
 *  - the park keeper's swings in a showdown (src/game/Showdown.js: his HURT table; the showdown's
 *    "You" bar is this health)
 *  - crashing a car hard, or landing a big jump in one (src/game/Vehicles.js)
 *  - a flying wheelie bin (Vehicles.binHits)
 *  - a Sur-Ron owner's knife (src/game/bikes/Owners.js: OWNER.STAB a stab, in bikes/ownerRules.js)
 *  - a long drop on foot (src/player/Player.js; not being flung off the swings: that's a game)
 *
 * What heals: food (Player.eat; how much is in interiors/stock.js), and resting: a while after the last
 * hit it comes back on its own.
 *
 * At 0 you're knocked out: the screen goes dark and you come round at the start, healed
 * (src/main.js knockOut). In a showdown the showdown does that itself (outside the park gates).
 *
 * This file has no browser or three.js imports, so the tests can use it.
 */

export const HEALTH = {
  MAX: 100,
  // a punch or a kick from another player (the park keeper's are SHOWDOWN.HURT in dayNightRules.js)
  HIT: { punch: 7, kick: 12 },
  // a car: impacts (m/s of speed lost, Vehicles.drive) above CRASH_SAFE hurt, CRASH_PER m/s above it
  CRASH_SAFE: 9, // ≈ 20 mph into a wall: a bump
  CRASH_PER: 3, // 20 m/s (45 mph) into a wall ≈ 33; 35 m/s (78 mph) ≈ 78
  CRASH_MAX: 85, // one crash never quite kills you from full; two will
  LAND_SAFE: 8, // a car coming down off a jump: m/s down when it lands
  // a wheelie bin knocked flying into you (m/s)
  BIN_SAFE: 3,
  BIN_PER: 2,
  // a drop on foot: m/s down when you land. An ordinary jump lands at about 6; FALL_SAFE is a
  // drop of about 3.4 m
  FALL_SAFE: 11,
  FALL_PER: 6,
  // getting better
  REGEN_DELAY: 8, // s after the last hit before it starts coming back
  REGEN_RATE: 3, // a second, after that (empty to full in about half a minute)
  FOOD: 35, // Player.eat() with no amount (the shops give each item its own: interiors/stock.js)
  LOW: 30, // at or below this the screen edge stays red and the bar pulses
  // a car or a bin hitting you over several frames is one hit: the same source can't hurt you
  // again for this long (s). Punches and kicks are each their own hit
  REPEAT: 0.4,
};

const ONE_HIT = new Set(['punch', 'kick', 'keeper', 'knife']); // (sources that are always a fresh hit)

/** Damage from a car crash at `impact` m/s (0 for a bump). */
export const crashDamage = (impact, H = HEALTH) => (impact > H.CRASH_SAFE ? Math.min(H.CRASH_MAX, Math.round((impact - H.CRASH_SAFE) * H.CRASH_PER)) : 0);

/** Damage from a car landing at `hit` m/s downwards. */
export const landingDamage = (hit, H = HEALTH) => (hit > H.LAND_SAFE ? Math.min(H.CRASH_MAX, Math.round((hit - H.LAND_SAFE) * H.CRASH_PER)) : 0);

/** Damage from a bin flying into you at `speed` m/s. */
export const binDamage = (speed, H = HEALTH) => (speed > H.BIN_SAFE ? Math.round(speed * H.BIN_PER) : 0);

/** Damage from landing on your feet at `vy` m/s downwards. */
export const fallDamage = (vy, H = HEALTH) => (vy > H.FALL_SAFE ? Math.round((vy - H.FALL_SAFE) * H.FALL_PER) : 0);

/** Damage from another player's punch or kick. */
export const hitDamage = (kind, H = HEALTH) => H.HIT[kind] || 0;

/**
 * Your health. Listeners:
 *  - onChange(hp, max, delta, source): any change (the HUD bar)
 *  - onHurt(amount, source): damage taken (the red flash)
 *  - onDown(source): it reached 0 (knocked out). Damage stops counting until revive().
 */
export class Health {
  constructor(H = HEALTH) {
    this.H = H;
    this.max = H.MAX;
    this.hp = H.MAX;
    this.down = false; // knocked out, till revive()
    this.since = Infinity; // s since the last damage
    this.lastBy = null; // what did the last damage
    this.recent = new Map(); // source → s since it last hurt you (REPEAT)
    this.onChange = null;
    this.onHurt = null;
    this.onDown = null;
    this.immune = null; // () => true while nothing should hurt you (a lobby game: a crash in a race is part of the race)
  }

  get fraction() {
    return this.hp / this.max;
  }

  get low() {
    return !this.down && this.hp <= this.H.LOW;
  }

  /**
   * Takes `amount` (rounded, 0 and less does nothing) for `source` ('punch', 'kick', 'keeper',
   * 'crash', 'bin', 'fall'…). Returns the damage done (0 if none: knocked out already, immune, or
   * the same car or bin within REPEAT s).
   */
  damage(amount, source = 'hit') {
    amount = Math.round(amount);
    if (!(amount > 0) || this.down || this.immune?.()) return 0;
    if (!ONE_HIT.has(source) && (this.recent.get(source) ?? Infinity) < this.H.REPEAT) return 0;
    this.recent.set(source, 0);
    const done = Math.min(this.hp, amount);
    this.hp -= done;
    this.since = 0;
    this.lastBy = source;
    this.onHurt?.(done, source);
    this.onChange?.(this.hp, this.max, -done, source);
    if (this.hp <= 0) {
      this.down = true;
      this.onDown?.(source);
    }
    return done;
  }

  /** Gets `amount` back (not while knocked out). Returns how much. */
  heal(amount, source = 'heal') {
    if (this.down || !(amount > 0)) return 0;
    const done = Math.min(this.max - this.hp, amount);
    if (done <= 0) return 0;
    this.hp += done;
    this.onChange?.(this.hp, this.max, done, source);
    return done;
  }

  /** Back on your feet, full (after a knock-out, a respawn). */
  revive() {
    const was = this.hp;
    this.down = false;
    this.hp = this.max;
    this.since = Infinity;
    this.recent.clear();
    if (was !== this.hp) this.onChange?.(this.hp, this.max, this.hp - was, 'revive');
  }

  /** Each frame: resting brings it back, REGEN_DELAY s after the last hit. */
  update(dt) {
    for (const [k, t] of this.recent) {
      if (t + dt >= this.H.REPEAT) this.recent.delete(k);
      else this.recent.set(k, t + dt);
    }
    this.since += dt;
    if (this.down || this.hp >= this.max || this.since < this.H.REGEN_DELAY) return;
    const before = Math.floor(this.hp);
    const rest = Math.min(dt, this.since - this.H.REGEN_DELAY); // (only the part of dt after the wait)
    this.hp = Math.min(this.max, this.hp + this.H.REGEN_RATE * rest);
    // (the bar only needs to hear about whole points)
    if (Math.floor(this.hp) !== before || this.hp === this.max) this.onChange?.(this.hp, this.max, 0, 'rest');
  }
}
