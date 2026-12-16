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
 *  - "slow" is judged on the window's mean (without its slowest 5%), not its median: with vsync a frame that misses the
 *    display's refresh shows for two, so a 45 fps window can still have a 16.7 ms median;
 *  - a scale that turned out too slow is held off: it isn't tried again for 30 s, then 60 s,
 *    120 s, 240 s, 480 s, so at worst it probes upwards once every few minutes;
 *  - after any change it waits for the new resolution to settle before judging again.
 */
export class FrameGovernor {
  /**
   * @param {object} o
   * @param {number} o.min lowest pixel ratio for this quality level
   * @param {number} o.max highest pixel ratio for this quality level
   * @param {number} [o.targetMs] frame time to hold (default 16.7 ms = 60 fps)
   * @param {number} [o.step] pixel-ratio step
   */
  constructor({ min, max, targetMs = 1000 / 60, step = 0.125, window = 1.5 } = {}) {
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

  /**
   * A new frame-time target (the display's refresh changed, e.g. 60 → 120 Hz). Keeps the
   * scale, forgets what was judged against the old target.
   */
  setTarget(ms) {
    if (Math.abs(ms - this.targetMs) < 0.01) return;
    this.targetMs = ms;
    this.burnt.clear();
    this.goodWindows = 0;
    this.slowAtFloor = 0;
    this.frames = [];
    this.acc = 0;
    this.settle = Math.max(this.settle, 1);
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
   * Ignore the frames now in progress and the next `windows` windows: the view just jumped
   * (map travel, a door, a teleport), so a second or two of streaming, uploads and a full shadow
   * redraw follows. Judged as usual, that transient stepped the scale down two or three times
   * and burnt the scales above for minutes. A slowdown that lasts is still caught afterwards.
   */
  hold(windows = 2) {
    this.frames = [];
    this.acc = 0;
    this.settle = Math.max(this.settle, windows);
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
    // mean without the slowest 5% (single hitches: a GC, a shader compile)
    const keep = s.length - Math.floor(s.length * 0.05);
    let sum = 0;
    for (let i = 0; i < keep; i++) sum += s[i];
    const mean = sum / keep;
    this.frames = [];
    this.acc = 0;
    if (this.settle > 0) { this.settle--; return null; }
    return this.decide(med, p90, mean);
  }

  decide(med, p90, mean = med) {
    const t = this.targetMs;
    // slow: under ~57.5 fps on average. No gap between this and "capped" below, so a window
    // at 55-57 fps can't sit unjudged (the burnt-scale backoff is what prevents oscillation).
    if (mean > t * 1.04 || med > t * 1.2) {
      this.goodWindows = 0;
      if (this.scale > this.min + 1e-6) {
        // the scale that was too slow isn't tried again for a while (30 s, doubling to 480 s)
        const prev = this.burnt.get(this.scale);
        const backoff = prev ? Math.min(480, prev.backoff * 2) : 30;
        this.burnt.set(this.scale, { until: this.time + backoff, backoff });
        const steps = mean > t * 1.6 ? 2 : 1; // well off the pace: two steps at once
        return this.set(Math.max(this.min, this.scale - this.step * steps));
      }
      // at the floor and still slow
      if (mean > t * 1.4 && ++this.slowAtFloor >= 3) { this.slowAtFloor = 0; return { level: -1 }; }
      return null;
    }
    this.slowAtFloor = 0;
    // fast enough: at the display's cap with no dropped frames (vsync), or clear headroom
    const capped = mean < t * 1.025 && p90 < t * 1.17;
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
