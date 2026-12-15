/**
 * Game feel for impacts (the football): hit-stop, trauma camera shake and an FOV punch.
 * See .claude/skills/game-feel and threejs-gameplay-systems/references/game-feel.md.
 *
 *  - Hit-stop: a brief freeze of the *ball game* (Football scales its own dt by `timeScale()`),
 *    timed in real time, so it always ends even if nothing ticks it. Overlapping stops don't
 *    restart each other: the one that ends last wins.
 *  - Shake: trauma 0..1 that decays linearly in real time; the camera moves by trauma², so a
 *    light touch barely registers and only a hard strike is felt. Summed sines at unrelated
 *    rates (smooth, deterministic), never a per-frame random buzz.
 *  - FOV punch: a few degrees wider for a moment, decaying with a ~0.18 s time constant. Applied
 *    through `camera.zoom`, which nothing else in the game touches, so it never fights the
 *    follow camera's own FOV easing.
 *
 * `applyCamera(camera)` is the only hook: call it once a frame right after the camera rig has
 * placed the camera. Its offsets are purely additive on top of that frame's transform; the rig
 * rebuilds position and orientation from scratch every frame, so nothing accumulates.
 *
 * prefers-reduced-motion (or ?shake=0) turns the shake and the FOV punch off; hit-stop stays
 * (it's a pause, not motion).
 */

export const TRAUMA_DECAY = 1.6; // trauma lost per real second (a full-strength shake lasts ~0.6 s)
const MAX_OFFSET = 0.06; // metres of camera travel at full trauma
const MAX_ANGLE = 0.011; // radians (≈0.6°) of pitch / yaw at full trauma
const MAX_ROLL = 0.014; // radians (≈0.8°) of roll at full trauma
const FOV_TAU = 0.18; // seconds
const MAX_FOV_PUNCH = 4; // degrees
const STOP_SCALE = 0.04; // how fast the ball game runs during a hit-stop

/** Trauma after `dt` seconds of linear decay. */
export function decayTrauma(trauma, dt, rate = TRAUMA_DECAY) {
  return Math.max(0, trauma - rate * Math.max(0, dt));
}

/** Adds trauma (hits add; they don't reset), capped at 1. */
export function addTrauma(trauma, amount) {
  return Math.min(1, Math.max(0, trauma + Math.max(0, amount)));
}

/** How far the camera moves for a trauma level: trauma², so small events stay small. */
export const shakeAmount = (trauma) => trauma * trauma;

/** Smooth noise in [-1, 1] from three summed sines at unrelated rates. `seed` picks the channel. */
export function wobble(t, seed) {
  return (Math.sin(t * 1.0 + seed * 1.7) * 0.5 + Math.sin(t * 2.31 + seed * 4.1) * 0.3 + Math.sin(t * 4.07 + seed * 2.9) * 0.2);
}

/** An FOV punch after `dt` seconds of exponential decay. */
export function decayPunch(punch, dt, tau = FOV_TAU) {
  const p = punch * Math.exp(-Math.max(0, dt) / tau);
  return p < 0.01 ? 0 : p;
}

/** camera.zoom that widens a camera of `fov` degrees by `punch` degrees. */
export function zoomForPunch(fov, punch) {
  const r = Math.PI / 360;
  return Math.tan(fov * r) / Math.tan((fov + punch) * r);
}

/**
 * Feedback for a strike of the ball. strength 0..1 (from the ball's speed off the foot).
 * Hard strikes only get the stop and the punch; a tap gets a whisper of shake at most.
 */
export function strikeFeel(strength) {
  const s = Math.min(1, Math.max(0, strength));
  const hard = s > 0.35;
  return {
    trauma: 0.1 + 0.28 * s, // shake = trauma²: 0.01 … 0.14 of the maximum
    stop: hard ? 0.035 + 0.045 * s : 0, // 50–80 ms
    fov: hard ? 1 + 2.2 * s : 0, // degrees
  };
}

/**
 * Feedback for the ball hitting something (post, crossbar, net, fence or the ground hard).
 * speed: m/s into the surface. dist: metres from the camera's subject (the player).
 */
export function impactFeel(kind, speed, dist) {
  const s = Math.min(1, Math.max(0, (speed - 3) / 12));
  const near = Math.max(0, 1 - dist / 12); // further than 12 m: no camera kick at all
  const frame = kind === 'post' || kind === 'bar';
  return {
    trauma: (frame ? 0.32 : kind === 'net' ? 0.18 : 0.22) * s * near,
    stop: frame && s > 0.25 ? 0.04 + 0.05 * s : kind === 'net' && s > 0.5 ? 0.035 : 0,
    fov: 0,
  };
}

/** Hit-stop that survives overlapping calls: the stop that ends last wins. Times in seconds. */
export class HitStop {
  constructor() { this.until = -Infinity; }
  start(now, duration) {
    if (duration > 0) this.until = Math.max(this.until, now + Math.min(duration, 0.15)); // never long enough to feel like lag
  }
  active(now) { return now < this.until; }
  scale(now) { return this.active(now) ? STOP_SCALE : 1; }
}

const nowS = () => performance.now() / 1000;

export class Feel {
  constructor() {
    this.trauma = 0;
    this.punch = 0;
    this.stop = new HitStop();
    this.t = 0; // shake clock (real time)
    this.last = null; // real time of the last applyCamera
    this.zoomed = false;
    this.motion = 1; // 0 = reduced motion: no shake, no FOV punch
    if (typeof window !== 'undefined') {
      const q = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      const off = new URLSearchParams(window.location.search).get('shake') === '0';
      const set = () => { this.motion = off || q?.matches ? 0 : 1; };
      set();
      q?.addEventListener?.('change', set);
    }
  }

  /** Fire one bundle: { trauma, stop (s), fov (degrees) }. */
  fire({ trauma = 0, stop = 0, fov = 0 }) {
    this.stop.start(nowS(), stop);
    if (!this.motion) return;
    this.trauma = addTrauma(this.trauma, trauma);
    this.punch = Math.min(MAX_FOV_PUNCH, this.punch + fov);
  }

  /** Time scale for the ball game this frame (0.04 during a hit-stop, else 1). */
  timeScale() {
    return this.stop.scale(nowS());
  }

  /** The one camera hook: additive shake + FOV punch on top of the rig's transform for this frame. */
  applyCamera(camera) {
    const now = nowS();
    const dt = this.last === null ? 0 : Math.min(0.1, now - this.last);
    this.last = now;
    if (this.trauma > 0) {
      this.trauma = decayTrauma(this.trauma, dt);
      this.t += dt * 9;
      const k = shakeAmount(this.trauma) * this.motion;
      if (k > 0) {
        camera.translateX(MAX_OFFSET * k * wobble(this.t, 1));
        camera.translateY(MAX_OFFSET * k * wobble(this.t, 2));
        camera.rotateX(MAX_ANGLE * k * wobble(this.t, 3));
        camera.rotateY(MAX_ANGLE * k * wobble(this.t, 4));
        camera.rotateZ(MAX_ROLL * k * wobble(this.t, 5));
      }
    }
    if (this.punch > 0 || this.zoomed) {
      this.punch = decayPunch(this.punch, dt);
      camera.zoom = this.motion ? zoomForPunch(camera.fov, this.punch) : 1;
      this.zoomed = this.punch > 0;
      camera.updateProjectionMatrix();
    }
  }
}

/** The game's one instance (Football fires it; main.js applies it to the camera). */
export const feel = new Feel();
