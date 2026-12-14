/**
 * Tiny synthesised sound effects (Web Audio, no files). Silent until the page has had a key
 * press or tap (browsers block audio before that), and silent if Web Audio is missing.
 */
let ctx = null;
let master = null;

function audio() {
  if (ctx) return ctx.state === 'running' ? ctx : (ctx.resume().catch(() => {}), null);
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.35;
    master.connect(ctx.destination);
  } catch { ctx = null; return null; }
  return ctx.state === 'running' ? ctx : (ctx.resume().catch(() => {}), null);
}

// unlock on the first gesture
for (const ev of ['keydown', 'pointerdown', 'touchstart']) window.addEventListener(ev, () => audio(), { once: true, passive: true });

function tone({ freq = 440, to = null, dur = 0.12, type = 'sine', vol = 0.6, delay = 0 }) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  /** A keepy-uppy: pitch climbs with the count, brighter when perfect. */
  tap(count = 1, perfect = false) {
    const f = 300 * Math.pow(1.06, Math.min(count, 12));
    tone({ freq: f, to: f * 0.6, dur: 0.09, type: 'triangle', vol: 0.7 });
    if (perfect) tone({ freq: f * 2, dur: 0.12, type: 'sine', vol: 0.25, delay: 0.02 });
  },
  kick() { tone({ freq: 180, to: 70, dur: 0.16, type: 'triangle', vol: 0.9 }); },
  bounce() { tone({ freq: 140, to: 90, dur: 0.07, type: 'sine', vol: 0.4 }); },
  miss() { tone({ freq: 220, to: 160, dur: 0.12, type: 'square', vol: 0.12 }); },
  bonus() { [660, 880, 1100].forEach((f, i) => tone({ freq: f, dur: 0.12, type: 'triangle', vol: 0.4, delay: i * 0.07 })); },
  whistle() { tone({ freq: 1900, to: 2100, dur: 0.35, type: 'sine', vol: 0.25 }); },
  pointWon() { [523, 659, 784].forEach((f, i) => tone({ freq: f, dur: 0.16, type: 'triangle', vol: 0.4, delay: i * 0.09 })); },
  pointLost() { [392, 311].forEach((f, i) => tone({ freq: f, dur: 0.2, type: 'triangle', vol: 0.35, delay: i * 0.12 })); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, dur: 0.22, type: 'triangle', vol: 0.45, delay: i * 0.12 })); },
};
