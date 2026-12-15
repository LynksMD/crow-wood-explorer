/**
 * The weather's timeline, as pure functions (no three.js, no DOM), so it can be unit-tested
 * (src/game/weather.test.mjs). Widnes showers: dry spells of a few minutes, then a shower that
 * builds over ~20 s, rains for a minute or two (heavier and lighter in waves) and eases off.
 * Cloud ("overcast") builds before the rain and clears after it. The ground soaks in about half
 * a minute of steady rain and dries over about four minutes.
 */

export function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit seed from a string (FNV-1a). */
export function seedFrom(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export const SHOWER = {
  firstDry: [150, 330], // seconds before the first shower
  dry: [100, 420],
  length: [45, 150],
  peak: [0.35, 1],
  rampIn: 18,
  rampOut: 30,
  cloudLead: 60, // overcast builds this long before the rain
  cloudLag: 90, // and clears this long after
  soak: 1 / 35, // wetness gained per second in heavy rain
  dryRate: 1 / 240, // wetness lost per second once it stops
};

/** Showers [{ start, end, peak }] in seconds of play, up to `horizon`, from a seed. */
export function makeShowers(seed, horizon = 4 * 3600, o = SHOWER) {
  const r = mulberry32(seed);
  const span = ([a, b]) => a + (b - a) * r();
  const out = [];
  let t = span(o.firstDry);
  while (t < horizon) {
    const len = span(o.length);
    out.push({ start: t, end: t + len, peak: span(o.peak) });
    t += len + span(o.dry);
  }
  return out;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function showerAt(showers, t, pad = 0) {
  // showers are sorted and never overlap: binary search for the last one starting before t + pad
  let lo = 0, hi = showers.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (showers[mid].start - pad <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

/** Rain intensity 0..1 at time t (s): ramps in and out, with slow heavier/lighter waves. */
export function rainAt(showers, t, o = SHOWER) {
  const i = showerAt(showers, t);
  if (i < 0) return 0;
  const s = showers[i];
  if (t >= s.end) return 0;
  const env = smooth(s.start, s.start + o.rampIn, t) * (1 - smooth(s.end - o.rampOut, s.end, t));
  const waves = 0.78 + 0.22 * Math.sin((t - s.start) * 0.21 + s.peak * 9);
  return Math.min(1, s.peak * env * waves);
}

/** Cloud cover 0..1 at time t: leads the rain and lingers after it. */
export function overcastAt(showers, t, o = SHOWER) {
  let best = 0;
  for (const i of [showerAt(showers, t, o.cloudLead), showerAt(showers, t, o.cloudLead) - 1]) {
    const s = showers[i];
    if (!s) continue;
    const env = smooth(s.start - o.cloudLead, s.start, t) * (1 - smooth(s.end, s.end + o.cloudLag, t));
    best = Math.max(best, env * (0.55 + 0.45 * s.peak));
  }
  return best;
}

/** Surface wetness after dt seconds of `rain` (0..1). Soaks quickly, dries slowly. */
export function stepWetness(wet, rain, dt, o = SHOWER) {
  if (rain > 0.02) return Math.min(1, wet + o.soak * (0.3 + rain) * dt);
  return Math.max(0, wet - o.dryRate * dt);
}
