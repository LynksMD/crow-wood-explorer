/**
 * The display's refresh rate, so dynamic resolution can aim for 120 fps on a 120 Hz screen
 * instead of always 60. No three.js here, so it's unit-tested in Node (refreshRate.test.mjs).
 *
 * The first estimate comes from the frames while the page loads (`startRefreshProbe`, from
 * main.js before the map arrives: the main thread is mostly waiting on downloads then). After
 * that, `RefreshTracker.sample` keeps watching real frame timestamps: 30 frames in a row clearly
 * faster than the estimate raise it (the probe can come out low on a busy machine). In a row,
 * because on a 60 Hz screen timing jitter makes the odd frame early (each one is followed by a
 * late one), and early frames collected over minutes would add up to a false "80 Hz". The
 * estimate never goes down while playing, since slow frames are the game's, not the screen's.
 */

const RATES = [30, 48, 50, 60, 72, 75, 85, 90, 100, 120, 144, 165, 170, 180, 200, 240, 360];

/** Snaps a measured rate to the nearest common display rate (within 6%), else rounds it. */
export function snapRate(hz) {
  if (!(hz > 0) || !Number.isFinite(hz)) return 60;
  let best = Math.round(hz), err = Infinity;
  for (const r of RATES) { const e = Math.abs(hz - r) / r; if (e < err) { err = e; best = r; } }
  return err < 0.06 ? best : Math.round(hz);
}

/**
 * Refresh rate from a list of frame intervals (ms). Uses the lower quartile: some frames were
 * late (the page was busy), none can be early.
 */
export function estimateRate(intervals) {
  const s = intervals.filter((x) => x > 2 && x < 100).sort((a, b) => a - b);
  if (s.length < 6) return null;
  return snapRate(1000 / s[Math.floor(s.length * 0.25)]);
}

export class RefreshTracker {
  constructor(hz = 60) {
    this.hz = hz;
    this.run = [];
  }

  /** Feed one frame interval (ms). Returns the new rate when the estimate goes up, else null. */
  sample(ms) {
    // only an unbroken run of frames clearly shorter than the current refresh interval is news
    if (!(ms > 2) || ms >= (1000 / this.hz) * 0.8) { this.run.length = 0; return null; }
    this.run.push(ms);
    if (this.run.length < 30) return null;
    const s = this.run.sort((a, b) => a - b), med = s[s.length >> 1];
    this.run.length = 0;
    const hz = snapRate(1000 / med);
    if (hz > this.hz * 1.1) { this.hz = hz; return hz; }
    return null;
  }
}

let probe = null;
/** Starts timing animation frames now; resolves with the estimated rate after ~24 frames (or 1.5 s). */
export function startRefreshProbe() {
  if (probe) return probe;
  probe = new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'undefined') { resolve(60); return; }
    const out = [];
    let last = 0;
    const t0 = performance.now();
    const tick = (ts) => {
      if (last) out.push(ts - last);
      last = ts;
      if (out.length < 24 && performance.now() - t0 < 1500) requestAnimationFrame(tick);
      else resolve(estimateRate(out) || 60);
    };
    requestAnimationFrame(tick);
  });
  return probe;
}
