/**
 * Keeps the frame rate steady by adjusting the render scale (pixel ratio) in small steps
 * within the bounds of the current quality level, and only steps the quality level itself
 * down as a last resort. No three.js here, so it's unit-tested in Node (frameGovernor.test.mjs).
 *
 * Designed not to oscillate:
 *  - decisions use the median of a 1.5 s window, so single hitches (a shader compile, a GC)
 *    never change anything;
 *  - it steps down quickly when frames are slow, but steps up only after several good windows
 *    in a row, and only if the frame rate is at the display's cap (or has clear headroom);
 *  - a scale that turned out too slow is held off: it isn't tried again for 20 s, then 40 s,
 *    80 s, 160 s, so at worst it probes upwards once every few minutes;
 *  - after any change it waits for the new resolution to settle before judging again.
 */
export class FrameGovernor {
  /**
   * @param {object} o
   * @param {number} o.min lowest pixel ratio for this quality level
   * @param {number} o.max highest pixel ratio for this quality level
   * @param {number} [o.targetMs] frame time to hold (default 20 ms = 50 fps)
   * @param {number} [o.step] pixel-ratio step
   */
  constructor({ min, max, targetMs = 20, step = 0.125, window = 1.5 } = {}) {
    this.targetMs = targetMs;
    this.step = step;
    this.windowS = window;
    this.setBounds(min, max);
    this.frames = [];
    this.acc = 0;
    this.goodWindows = 0;
    this.slowAtFloor = 0;
    this.settle = 0; // windows to ignore after a change
    this.burnt = new Map(); // scale → { until, backoff } (seconds of play time)
    this.time = 0;
  }

  /** New quality level: new bounds, start from its top resolution. */
  setBounds(min, max) {
    this.min = Math.min(min, max);
    this.max = max;
    this.scale = max;
    this.burnt?.clear();
    this.goodWindows = 0;
    this.slowAtFloor = 0;
    this.settle = 2;
  }

  /**
   * Feed one frame's duration (ms). Returns null, or { scale } to change the render scale,
   * or { level: -1 } when even the lowest scale is too slow (step the quality level down).
   */
  sample(ms) {
    this.time += ms / 1000;
    if (ms > 250) return null; // tab switches, debugger pauses: not a rendering problem
    this.frames.push(ms);
    this.acc += ms;
    if (this.acc < this.windowS * 1000) return null;
    const s = this.frames.sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)];
    const p90 = s[Math.floor(s.length * 0.9)];
    this.frames = [];
    this.acc = 0;
    if (this.settle > 0) { this.settle--; return null; }
    return this.decide(med, p90);
  }

  decide(med, p90) {
    const t = this.targetMs;
    if (med > t * 1.2) {
      this.goodWindows = 0;
      if (this.scale > this.min + 1e-6) {
        // the scale that was too slow isn't tried again for a while (20 s, doubling to 160 s)
        const prev = this.burnt.get(this.scale);
        const backoff = prev ? Math.min(160, prev.backoff * 2) : 20;
        this.burnt.set(this.scale, { until: this.time + backoff, backoff });
        const steps = med > t * 1.7 ? 2 : 1; // well off the pace: two steps at once
        return this.set(Math.max(this.min, this.scale - this.step * steps));
      }
      // at the floor and still slow
      if (med > t * 1.4 && ++this.slowAtFloor >= 3) { this.slowAtFloor = 0; return { level: -1 }; }
      return null;
    }
    this.slowAtFloor = 0;
    // fast enough: at the display's cap with no dropped frames (vsync), or clear headroom
    const capped = med < 17.6 && p90 < 19.5;
    const headroom = med < t * 0.7;
    if (this.scale < this.max - 1e-6 && (capped || headroom)) {
      if (++this.goodWindows < 4) return null;
      const up = Math.min(this.max, this.scale + this.step);
      const b = this.burnt.get(up);
      if (b && this.time < b.until) return null;
      this.goodWindows = 0;
      return this.set(up);
    }
    this.goodWindows = 0;
    return null;
  }

  set(scale) {
    scale = Math.round(scale * 1000) / 1000;
    if (scale === this.scale) return null;
    this.scale = scale;
    this.settle = 1;
    return { scale };
  }
}
