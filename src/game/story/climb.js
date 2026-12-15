/**
 * Climbing the pavilion's drainpipe: a small grip game, with no three.js or DOM (climb.test.mjs
 * runs it in Node). The pavilion (Pavilion.js) feeds it one input a frame and moves you to match.
 *
 *  - Hand over hand: push left, then right, then left… (A / D, the arrow keys or the joystick).
 *    Each change of hand pulls you up one step.
 *  - The same hand twice, or snatching at the pipe faster than a hand can grab, is a slip: you
 *    slide back down a bit, lose some grip and need a moment to get hold again.
 *  - Your grip drains the whole time you're on the pipe (faster for a character with poor hops,
 *    see characters/stats.js climbTime). Run out and you fall off.
 *  - Hold back (S) to let yourself down; at the bottom you step off.
 *
 * A clean climb takes about 4 s; the grip lasts about 8 s. A couple of slips and it's tight.
 */
export const CLIMB = {
  STEP: 0.32, // m up per change of hand
  SLIP: 0.5, // m lost on a slip
  SLIP_GRIP: 0.1, // grip lost on a slip
  STEP_GRIP: 0.012, // grip used by each pull
  GRIP_TIME: 8, // s of grip from full (an average character)
  RUSH: 0.17, // s: a grab sooner than this after the last one misses the pipe
  REGRIP: 0.45, // s after a slip before a hand takes hold again
  DOWN_SPEED: 1.1, // m/s letting yourself down
};

export class ClimbGame {
  /** top: height of the roof edge (m); climbTime: the character's stat modifier (1 = average). */
  constructor({ top, climbTime = 1 } = {}) {
    this.top = top;
    this.gripTime = CLIMB.GRIP_TIME / Math.max(0.5, climbTime);
    this.h = 0; // m up the pipe (feet)
    this.grip = 1;
    this.hand = 0; // the last hand that pulled: -1 left, 1 right, 0 none yet
    this.sinceGrab = 1; // s since the last pull
    this.stun = 0; // s left before a hand can take hold again (after a slip)
    this.slips = 0;
    this.over = null; // 'top' | 'fall' | 'bottom' once finished
  }

  /**
   * side: -1 / 1 on the frame you push left / right (an edge, not held), else 0;
   * down: holding back. Returns 'up' | 'slip' | 'top' | 'fall' | 'bottom' | null.
   */
  step(dt, { side = 0, down = false } = {}) {
    if (this.over) return null;
    this.sinceGrab += dt;
    this.stun = Math.max(0, this.stun - dt);
    this.grip -= dt / this.gripTime;
    if (this.grip <= 0) { this.grip = 0; this.over = 'fall'; return 'fall'; }
    if (down && !side) {
      this.h = Math.max(0, this.h - CLIMB.DOWN_SPEED * dt);
      if (this.h <= 0) { this.over = 'bottom'; return 'bottom'; }
      return null;
    }
    if (!side || this.stun > 0) return null;
    if (side === this.hand || this.sinceGrab < CLIMB.RUSH) return this.slip();
    this.hand = side;
    this.sinceGrab = 0;
    this.grip = Math.max(0, this.grip - CLIMB.STEP_GRIP);
    this.h = Math.min(this.top, this.h + CLIMB.STEP);
    if (this.h >= this.top) { this.over = 'top'; return 'top'; }
    return 'up';
  }

  slip() {
    this.slips++;
    this.h = Math.max(0, this.h - CLIMB.SLIP);
    this.grip = Math.max(0, this.grip - CLIMB.SLIP_GRIP);
    this.stun = CLIMB.REGRIP;
    this.hand = 0; // either hand can start again
    this.sinceGrab = 1;
    if (this.grip <= 0) { this.over = 'fall'; return 'fall'; }
    return 'slip';
  }

  /** 0–1 of the way up. */
  get progress() {
    return Math.min(1, this.h / this.top);
  }
}

/**
 * Turns a stick or keys (move.x from -1 to 1) into one push per change: -1 or 1 on the frame it
 * goes past halfway to a side, 0 otherwise, so holding a key doesn't count twice.
 */
export class SideTaps {
  constructor() { this.held = 0; }

  read(x) {
    const now = x > 0.5 ? 1 : x < -0.5 ? -1 : 0;
    const tap = now && now !== this.held ? now : 0;
    if (Math.abs(x) < 0.3 || now) this.held = now; // (back near the middle: ready for the next push)
    return tap;
  }
}
