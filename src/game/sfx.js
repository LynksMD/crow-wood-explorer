/**
 * Sound effects. Most are synthesised (Web Audio oscillators and noise, no files); footsteps,
 * car doors, the starter motor, the engine and menu clicks are CC0 samples (src/audio/assets.js).
 * Everything plays into the mixer's buses (src/audio/mixer.js), so the volume sliders reach it.
 * Silent until the page has had a key press or tap (browsers block audio before that), and
 * silent if Web Audio is missing.
 *
 * Positional: `sfx.at(pos).caw()` plays any of these at a world position ({x,y,z}), panned and
 * fading with distance from the listener (the player's head, facing where the camera looks).
 */
import { ready, running, out, panner, setPannerPosition } from '../audio/mixer.js';
import { load as loadSample, loopSource, playSprite } from '../audio/assets.js';

const audio = ready;
// The synth sounds were levelled against a 0.35 master; the mixer's default master is 0.64.
const SYNTH_LEVEL = 0.55;
let synthBus = null;
/** Where sounds go right now: { synth, sample } (a panner, inside `sfx.at`), or the SFX bus. */
let dest = null;
function synthOut() {
  if (dest) return dest.synth;
  if (!synthBus) {
    synthBus = audio().createGain();
    synthBus.gain.value = SYNTH_LEVEL;
    synthBus.connect(out('sfx'));
  }
  return synthBus;
}
const sampleOut = () => (dest ? dest.sample : out('sfx'));

// Small seeded jitter so repeated hits don't sound machine-gunned (audio-design: SFX variation).
let seed = 0x9e3779b9;
function rnd() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** 1 ± amount, seeded. */
const jitter = (amount) => 1 + (rnd() * 2 - 1) * amount;

function tone({ freq = 440, to = null, dur = 0.12, type = 'sine', vol = 0.6, delay = 0, pj = 0, vj = 0 }) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  if (pj) { const k = jitter(pj); freq *= k; if (to) to *= k; }
  if (vj) vol *= jitter(vj);
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(synthOut());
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
  kick() { tone({ freq: 180, to: 70, dur: 0.16, type: 'triangle', vol: 0.9, pj: 0.05, vj: 0.1 }); },
  bounce() { tone({ freq: 140, to: 90, dur: 0.07, type: 'sine', vol: 0.4, pj: 0.06, vj: 0.15 }); },
  miss() { tone({ freq: 220, to: 160, dur: 0.12, type: 'square', vol: 0.12 }); },
  bonus() { [660, 880, 1100].forEach((f, i) => tone({ freq: f, dur: 0.12, type: 'triangle', vol: 0.4, delay: i * 0.07 })); },
  whistle() { tone({ freq: 1900, to: 2100, dur: 0.35, type: 'sine', vol: 0.25 }); },
  pointWon() { [523, 659, 784].forEach((f, i) => tone({ freq: f, dur: 0.16, type: 'triangle', vol: 0.4, delay: i * 0.09 })); },
  pointLost() { [392, 311].forEach((f, i) => tone({ freq: f, dur: 0.2, type: 'triangle', vol: 0.35, delay: i * 0.12 })); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, dur: 0.22, type: 'triangle', vol: 0.45, delay: i * 0.12 })); },
};

/* ------------------------------------------------------------------ cars */

let noiseBuf = null;
let crankUntil = 0; // the starter's still turning until then (engine() fades in after it)
function noise(a) {
  if (!noiseBuf) {
    noiseBuf = a.createBuffer(1, a.sampleRate * 1.5, a.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = a.createBufferSource();
  src.buffer = noiseBuf;
  return src;
}

function burst({ dur = 0.3, vol = 0.6, freq = 600, q = 0.8, type = 'lowpass', delay = 0, pj = 0, vj = 0 }) {
  const a = audio();
  if (!a) return;
  if (pj) freq *= jitter(pj);
  if (vj) vol *= jitter(vj);
  const t = a.currentTime + delay;
  const src = noise(a), f = a.createBiquadFilter(), g = a.createGain();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(synthOut());
  src.start(t);
  src.stop(t + dur + 0.05);
}

Object.assign(sfx, {
  /** Rattling a car door handle. */
  jiggle() {
    burst({ dur: 0.05, vol: 0.5, freq: 2400, q: 3, type: 'bandpass' });
    tone({ freq: 900, to: 600, dur: 0.04, type: 'square', vol: 0.08, delay: 0.03 });
  },
  /** Door open / shut (a real door: the sample, once loaded). */
  door() {
    if (playSprite('car', 'doorClose', sampleOut(), { gain: 0.9, rate: jitter(0.04) })) return;
    tone({ freq: 120, to: 60, dur: 0.14, type: 'triangle', vol: 0.8 });
    burst({ dur: 0.08, vol: 0.4, freq: 900 });
  },
  /** Starter motor, then the engine catches (an engine() started now fades in as it catches). */
  crank() {
    const a = audio();
    if (a && playSprite('car', 'start', sampleOut(), { gain: 0.8 })) { crankUntil = a.currentTime + 1.1; return; }
    for (let i = 0; i < 5; i++) tone({ freq: 70, to: 55, dur: 0.07, type: 'sawtooth', vol: 0.25, delay: i * 0.09 });
  },
  horn() {
    tone({ freq: 415, dur: 0.38, type: 'square', vol: 0.18 });
    tone({ freq: 523, dur: 0.38, type: 'square', vol: 0.14 });
  },
  /** A bicycle bell: ding-ding. */
  bell() {
    for (const delay of [0, 0.16]) {
      tone({ freq: 2350, dur: 0.5, type: 'sine', vol: 0.16, delay });
      tone({ freq: 3520, dur: 0.3, type: 'sine', vol: 0.06, delay });
    }
  },
  /** A moped's or motorbike's horn: a thin, high beep. */
  bikeHorn() {
    tone({ freq: 620, dur: 0.26, type: 'square', vol: 0.12 });
    tone({ freq: 740, dur: 0.26, type: 'square', vol: 0.08 });
  },
  /** A small petrol engine starting: a whirr of the starter, then it catches. */
  bikeStart() {
    for (let i = 0; i < 4; i++) tone({ freq: 140, to: 110, dur: 0.05, type: 'sawtooth', vol: 0.12, delay: i * 0.07 });
    tone({ freq: 70, to: 120, dur: 0.25, type: 'sawtooth', vol: 0.2, delay: 0.3 });
  },
  /**
   * An electric bike's motor: a whine that climbs with the speed (0..1) and bites under load. Like
   * engine(): { set(speed, load), setPosition(pos), stop() }; with `pos` it's someone else's, out in the world.
   */
  motor({ pos = null } = {}) {
    const a = audio();
    const silent = { set() {}, setPosition() {}, stop() {} };
    if (!a) return silent;
    const pan = pos ? panner(pos, { ref: 4, max: 90 }) : null;
    const o = a.createOscillator(), f = a.createBiquadFilter(), g = a.createGain();
    o.type = 'sawtooth'; f.type = 'bandpass'; f.Q.value = 1.5; g.gain.value = 0.0001;
    o.connect(f).connect(g).connect(pan || synthOut());
    o.start();
    return {
      set(speed, load) {
        const t = a.currentTime, hz = 90 + speed * 620;
        o.frequency.setTargetAtTime(hz, t, 0.06);
        f.frequency.setTargetAtTime(hz * 2, t, 0.06);
        g.gain.setTargetAtTime(speed < 0.02 && !load ? 0.0001 : (0.03 + load * 0.07) * (pan ? SYNTH_LEVEL : 1), t, 0.08);
      },
      setPosition(p) { if (pan) setPannerPosition(pan, p, 0.03); },
      stop() {
        g.gain.setTargetAtTime(0.0001, a.currentTime, 0.05);
        o.stop(a.currentTime + 0.4);
        if (pan) setTimeout(() => pan.disconnect(), 1000);
      },
    };
  },
  /**
   * A small single-cylinder petrol engine (a 125 moped or motorbike): a buzzy note that rises
   * through the gears, a thump on each firing (a tremolo at a quarter of the note), rasping under load.
   * { set(rpm 0..1, load 0..1), setPosition(pos), stop() }; with `pos` it's positional (someone else's).
   */
  moto({ pos = null } = {}) {
    const a = audio();
    const silent = { set() {}, setPosition() {}, stop() {} };
    if (!a) return silent;
    const pan = pos ? panner(pos, { ref: 5, max: 120 }) : null;
    const level = a.createGain();
    level.gain.value = 0.0001;
    level.connect(pan || synthOut());
    const lp = a.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1200; lp.Q.value = 2;
    lp.connect(level);
    const o1 = a.createOscillator(), o2 = a.createOscillator();
    o1.type = 'sawtooth'; o2.type = 'square';
    const g2 = a.createGain(); g2.gain.value = 0.4;
    // the firing thump: the note's loudness pulsing
    const thump = a.createGain(); thump.gain.value = 0.6;
    const lfo = a.createOscillator(), depth = a.createGain();
    lfo.type = 'sine'; depth.gain.value = 0.4;
    lfo.connect(depth).connect(thump.gain);
    o1.connect(thump); o2.connect(g2).connect(thump); thump.connect(lp);
    const t0 = a.currentTime + 0.35; // (after the starter)
    o1.start(t0); o2.start(t0); lfo.start(t0);
    level.gain.setTargetAtTime(0.09 * (pan ? SYNTH_LEVEL : 1), t0, 0.08);
    let stopped = false;
    return {
      set(rpm, load) {
        if (stopped) return;
        const t = a.currentTime, f = 55 + rpm * 190;
        o1.frequency.setTargetAtTime(f, t, 0.04);
        o2.frequency.setTargetAtTime(f * 0.5, t, 0.04);
        lfo.frequency.setTargetAtTime(f / 4, t, 0.04);
        lp.frequency.setTargetAtTime(900 + load * 1800 + rpm * 1600, t, 0.06);
        if (t > t0 + 0.2) level.gain.setTargetAtTime((0.06 + load * 0.06) * (pan ? SYNTH_LEVEL : 1), t, 0.08);
      },
      setPosition(p) { if (pan) setPannerPosition(pan, p, 0.03); },
      stop() {
        if (stopped) return;
        stopped = true;
        const t = a.currentTime;
        level.gain.setTargetAtTime(0.0001, t, 0.1);
        for (const n of [o1, o2, lfo]) n.stop(Math.max(t, t0) + 0.5);
        setTimeout(() => { level.disconnect(); pan?.disconnect(); }, 1500);
      },
    };
  },
  /** One wail of a car alarm (call every ~0.5 s while it's going off). */
  alarm() {
    tone({ freq: 1250, to: 1650, dur: 0.22, type: 'square', vol: 0.1 });
    tone({ freq: 1650, to: 1250, dur: 0.22, type: 'square', vol: 0.1, delay: 0.24 });
  },
  /** Hitting something: strength 0..1. */
  crash(strength = 0.5) {
    const s = Math.max(0.1, Math.min(1, strength));
    burst({ dur: 0.18 + s * 0.35, vol: 0.4 + s * 0.6, freq: 500 + s * 1500 });
    tone({ freq: 95, to: 45, dur: 0.25, type: 'triangle', vol: 0.5 + s * 0.5 });
    if (s > 0.5) burst({ dur: 0.4, vol: 0.25, freq: 4200, q: 2, type: 'bandpass', delay: 0.05 }); // glass / trim
  },
  /**
   * A running engine with tyre squeal: a recorded engine loop pitched with the revs, over a
   * synthesised growl that thickens under load. Returns
   *   { set(rpm 0..1, load 0..1, squeal 0..1), setPosition(pos), stop() }
   * or a silent stand-in when audio isn't available yet. With `pos` ({x,y,z}) it's positional
   * (someone else's car, traffic); move it with setPosition each frame.
   */
  engine({ pos = null } = {}) {
    const a = audio();
    const silent = { set() {}, setPosition() {}, stop() {} };
    if (!a) return silent;
    const pan = pos ? panner(pos, { ref: 5, max: 140 }) : null;
    const target = pan || out('sfx');
    const level = a.createGain(); // everything, at the synth level
    level.gain.value = SYNTH_LEVEL;
    level.connect(target);
    const mix = a.createGain();
    mix.gain.value = 0.0001;
    mix.connect(level);
    const lp = a.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 1.2;
    lp.connect(mix);
    // synth growl (all of it until the recording has loaded)
    const o1 = a.createOscillator(), o2 = a.createOscillator();
    o1.type = 'sawtooth'; o2.type = 'square';
    const g2 = a.createGain(); g2.gain.value = 0.35;
    const growl = a.createGain(); growl.gain.value = 1;
    o1.connect(growl); o2.connect(g2).connect(growl); growl.connect(lp);
    // the recording
    let rec = null, recGain = null, rpmNow = 0.1;
    const attach = () => {
      if (stopped || rec) return;
      rec = loopSource('engine');
      if (!rec) return;
      recGain = a.createGain(); recGain.gain.value = 0.0001;
      rec.connect(recGain).connect(lp);
      rec.playbackRate.value = 0.75 + rpmNow * 1.5;
      rec.start(0, rec.loopStart + Math.random() * (rec.loopEnd - rec.loopStart));
      recGain.gain.setTargetAtTime(1.6, a.currentTime, 0.15);
      growl.gain.setTargetAtTime(0.3, a.currentTime, 0.15);
    };
    // squeal: band-passed noise, straight out (not through the engine's low-pass)
    const sq = noise(a); sq.loop = true;
    const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 6;
    const sg = a.createGain(); sg.gain.value = 0.0001;
    sq.connect(bp).connect(sg).connect(level);
    const t0 = a.currentTime, from = Math.max(t0, crankUntil - 0.25);
    o1.start(t0); o2.start(t0); sq.start(t0);
    mix.gain.setTargetAtTime(0.28, from, 0.1);
    let stopped = false;
    attach();
    if (!rec) loadSample('engine').then(attach);
    return {
      set(rpm, load, squeal = 0) {
        if (stopped) return;
        const t = a.currentTime, f = 38 + rpm * 120;
        rpmNow = rpm;
        o1.frequency.setTargetAtTime(f, t, 0.05);
        o2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
        if (rec) {
          rec.playbackRate.setTargetAtTime(0.75 + rpm * 1.5, t, 0.06);
          growl.gain.setTargetAtTime(0.15 + load * 0.35, t, 0.1);
        }
        lp.frequency.setTargetAtTime(700 + load * 1800 + rpm * 1400, t, 0.08);
        if (t > from + 0.3) mix.gain.setTargetAtTime(0.16 + load * 0.16, t, 0.08);
        sg.gain.setTargetAtTime(Math.max(0.0001, squeal * 0.22), t, 0.05);
      },
      setPosition(p) { if (pan) setPannerPosition(pan, p, 0.03); },
      stop() {
        if (stopped) return;
        stopped = true;
        const t = a.currentTime;
        mix.gain.setTargetAtTime(0.0001, t, 0.12);
        sg.gain.setTargetAtTime(0.0001, t, 0.05);
        // a car that had been running a while winds down (the recording, once loaded)
        if (t - t0 > 1.5) playSprite('car', 'stop', level, { gain: 0.7 });
        for (const n of [o1, o2, sq, rec]) n?.stop(t + 0.6);
        setTimeout(() => { level.disconnect(); pan?.disconnect(); }, 3000);
      },
    };
  },
});

/* ------------------------------------------------------------------ playground (src/game/playground) */

Object.assign(sfx, {
  /** A swing chain creaking at the end of its swing. */
  creak() { tone({ freq: 520, to: 430, dur: 0.18, type: 'sawtooth', vol: 0.035 }); },
  /** Letting go of a swing / off the end of the slide. */
  whoosh() { burst({ dur: 0.35, vol: 0.25, freq: 900, q: 0.6, type: 'bandpass' }); },
  /** The see-saw's end hitting its tyre. */
  thump() { tone({ freq: 95, to: 55, dur: 0.12, type: 'sine', vol: 0.7 }); },
  /** Feet (or a board) back on the ground. */
  land() { tone({ freq: 120, to: 70, dur: 0.08, type: 'triangle', vol: 0.45 }); burst({ dur: 0.06, vol: 0.2, freq: 500 }); },
  /** Leaves and twigs: someone moving in a den or a bush (hide and seek). */
  rustle(strong = false) {
    const n = strong ? 6 : 4;
    for (let i = 0; i < n; i++) burst({ dur: 0.06 + rnd() * 0.05, vol: strong ? 0.32 : 0.22, freq: 2400 + rnd() * 1800, q: 0.9, type: 'bandpass', delay: i * (0.05 + rnd() * 0.05) });
    burst({ dur: 0.04, vol: 0.18, freq: 4200, q: 4, type: 'bandpass', delay: n * 0.06 }); // a twig snaps
  },
  /** "Coo-ee!" from a hider (two notes, up then down). */
  cooee() {
    tone({ freq: 640, to: 720, dur: 0.3, type: 'triangle', vol: 0.32 });
    tone({ freq: 720, to: 540, dur: 0.55, type: 'triangle', vol: 0.32, delay: 0.36 });
  },
  /** Grabbing the monkey bars. */
  clank() { tone({ freq: 1250, to: 1150, dur: 0.12, type: 'triangle', vol: 0.12 }); },
  /** Skateboard wheels over a joint in the concrete; faster = brighter. */
  roll(speed = 2) { burst({ dur: 0.05, vol: 0.12, freq: 300 + speed * 80, q: 1.2 }); },
  /** Pop of an ollie. */
  ollie() { tone({ freq: 260, to: 140, dur: 0.07, type: 'square', vol: 0.18 }); burst({ dur: 0.05, vol: 0.35, freq: 1500 }); },
  /** Board clattering away from you. */
  bail() { for (let i = 0; i < 3; i++) burst({ dur: 0.08, vol: 0.3, freq: 700 + i * 300, delay: i * 0.09 }); },
});

/* ------------------------------------------------------------------ football impacts (src/game/feel.js) */

const clamp01 = (x) => Math.max(0, Math.min(1, x));

Object.assign(sfx, {
  /** A strike of the ball, strength 0..1: a fuller thump and a sharper leather slap when hit hard. */
  strike(strength = 0.5) {
    const s = clamp01(strength);
    tone({ freq: 190 - s * 40, to: 62, dur: 0.14 + s * 0.08, type: 'triangle', vol: 0.65 + s * 0.35, pj: 0.05, vj: 0.08 });
    burst({ dur: 0.05 + s * 0.03, vol: 0.18 + s * 0.3, freq: 1800 + s * 1400, q: 0.9, type: 'bandpass', pj: 0.1, vj: 0.15 });
  },
  /** The ball off a metal post or crossbar: a ringing clang, louder for harder hits. */
  clang(strength = 0.5) {
    const s = clamp01(strength), k = jitter(0.04);
    tone({ freq: 1180 * k, to: 1120 * k, dur: 0.5 + s * 0.4, type: 'triangle', vol: 0.12 + s * 0.2 });
    tone({ freq: 1730 * k, to: 1690 * k, dur: 0.35 + s * 0.3, type: 'sine', vol: 0.07 + s * 0.12 });
    tone({ freq: 2650 * k, dur: 0.18, type: 'sine', vol: 0.05 + s * 0.06 });
    tone({ freq: 150, to: 80, dur: 0.08, type: 'triangle', vol: 0.4 + s * 0.3, vj: 0.1 });
  },
  /** Into the net: a soft swish and rattle. */
  net(strength = 0.5) {
    const s = clamp01(strength);
    burst({ dur: 0.25 + s * 0.2, vol: 0.18 + s * 0.25, freq: 2600, q: 0.7, type: 'bandpass', pj: 0.12, vj: 0.12 });
    burst({ dur: 0.12, vol: 0.12 + s * 0.12, freq: 600, pj: 0.1, delay: 0.02 });
  },
  /** Goal confetti: two soft party-popper pops, one from each post. */
  popper() {
    for (let i = 0; i < 2; i++) {
      burst({ dur: 0.06, vol: 0.22, freq: 1600, q: 0.8, type: 'bandpass', pj: 0.15, vj: 0.15, delay: i * 0.07 });
      burst({ dur: 0.35, vol: 0.05, freq: 5200, q: 0.5, type: 'highpass', delay: 0.03 + i * 0.07 }); // the paper rustle after
    }
  },
  /** Off a fence or railing: a metallic rattle. */
  rattle(strength = 0.5) {
    const s = clamp01(strength);
    for (let i = 0; i < 3; i++) burst({ dur: 0.05, vol: (0.1 + s * 0.22) * (1 - i * 0.25), freq: 2100 + i * 500, q: 4, type: 'bandpass', pj: 0.1, delay: i * 0.03 });
    tone({ freq: 140, to: 90, dur: 0.07, type: 'sine', vol: 0.3 + s * 0.2, vj: 0.1 });
  },
  /** A hard landing: a deeper bounce, with a splash on wet ground. */
  thud(strength = 0.5, wet = 0) {
    const s = clamp01(strength);
    tone({ freq: 135 - s * 25, to: 75, dur: 0.08 + s * 0.05, type: 'sine', vol: 0.35 + s * 0.35, pj: 0.06, vj: 0.12 });
    if (wet > 0.2) burst({ dur: 0.15 + s * 0.1, vol: (0.15 + s * 0.25) * wet, freq: 3200, q: 0.6, type: 'bandpass', pj: 0.15 });
  },
});

/* ------------------------------------------------------------------ kicks and punches (src/game/Brawl.js) */

Object.assign(sfx, {
  /** A swing through the air: a short rising swish (a kick is lower and longer). */
  swish(kick = false) {
    burst({ dur: kick ? 0.16 : 0.11, vol: kick ? 0.2 : 0.16, freq: kick ? 900 : 1500, q: 1.4, type: 'bandpass', pj: 0.15, vj: 0.15 });
  },
  /** A hit landing on someone, strength 0..1: a dull body thump with a slap on top (cartoon, not gory). */
  whack(strength = 0.5) {
    const s = clamp01(strength);
    tone({ freq: 150 - s * 40, to: 55, dur: 0.12 + s * 0.06, type: 'sine', vol: 0.55 + s * 0.35, pj: 0.08, vj: 0.1 });
    burst({ dur: 0.04 + s * 0.03, vol: 0.25 + s * 0.25, freq: 1100 + s * 600, q: 0.8, type: 'bandpass', pj: 0.12, vj: 0.15 });
    burst({ dur: 0.09, vol: 0.12 + s * 0.12, freq: 380, pj: 0.1, delay: 0.01 });
  },
});

/* ------------------------------------------------------------------ 20p John's knife (src/game/John.js) */

Object.assign(sfx, {
  /** The knife coming out: a thin metallic scrape rising to a ring. */
  blade() {
    burst({ dur: 0.22, vol: 0.18, freq: 4200, q: 6, type: 'bandpass', pj: 0.05 });
    tone({ freq: 2600, to: 3400, dur: 0.35, type: 'triangle', vol: 0.12, delay: 0.05 });
    tone({ freq: 5200, dur: 0.5, type: 'sine', vol: 0.05, delay: 0.08 });
  },
  /** A slowed-down heartbeat: two low thumps (lub-dub). */
  heartbeat(vol = 1) {
    tone({ freq: 62, to: 44, dur: 0.16, type: 'sine', vol: 0.75 * vol });
    tone({ freq: 56, to: 40, dur: 0.14, type: 'sine', vol: 0.55 * vol, delay: 0.2 });
  },
  /** A low boom for a big slow-motion moment (the knife going in, or out of his hand). */
  boom(vol = 1) {
    tone({ freq: 90, to: 32, dur: 0.9, type: 'sine', vol: 0.8 * vol });
    burst({ dur: 0.5, vol: 0.25 * vol, freq: 240, pj: 0.05 });
  },
});

/* ------------------------------------------------------------------ weather (src/world/weather.js) */

Object.assign(sfx, {
  /**
   * Rain on the ground: looping filtered noise on the Ambience bus. Returns
   * { set(intensity 0..1), stop() }, or null until audio is unlocked (call again later).
   */
  rain() {
    if (!running()) return null; // only once a key press / tap has unlocked audio (never create the context from a timer)
    const a = audio();
    if (!a) return null;
    const src = noise(a); src.loop = true;
    const hp = a.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 500;
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200;
    const g = a.createGain(); g.gain.value = 0.0001;
    src.connect(hp).connect(lp).connect(g).connect(out('ambience'));
    src.start();
    return {
      set(intensity) {
        const t = a.currentTime, i = clamp01(intensity);
        g.gain.setTargetAtTime(Math.max(0.0001, i * i * 0.14), t, 0.5);
        lp.frequency.setTargetAtTime(2600 + i * 3200, t, 0.5);
      },
      stop() { g.gain.setTargetAtTime(0.0001, a.currentTime, 0.3); src.stop(a.currentTime + 1.5); },
    };
  },
});

/* ------------------------------------------------------------------ footsteps (src/audio/Soundscape.js) */

const STEP_GAIN = { grass: 0.34, hard: 0.3, wood: 0.38, gravel: 0.34, soft: 0.36 };
const lastTake = {};

Object.assign(sfx, {
  /**
   * One footstep on `surface` ('grass' | 'hard' | 'wood' | 'gravel' | 'soft' | 'water'),
   * strength 0..1 (walking ~0.5, running ~0.8, landing 1), with a splash on wet ground (wet 0..1).
   */
  step(surface = 'grass', strength = 0.5, wet = 0) {
    const a = audio();
    if (!a) return;
    const s = clamp01(strength);
    if (surface === 'water') {
      burst({ dur: 0.18, vol: 0.12 + s * 0.2, freq: 1400, q: 0.7, type: 'bandpass', pj: 0.15 });
      burst({ dur: 0.1, vol: 0.1 + s * 0.1, freq: 400, pj: 0.1, delay: 0.02 });
      return;
    }
    const name = `steps-${surface}`;
    let take = Math.floor(rnd() * 5);
    if (take === lastTake[name]) take = (take + 1 + Math.floor(rnd() * 4)) % 5; // never the same take twice
    lastTake[name] = take;
    const played = playSprite(name, take, sampleOut(), {
      gain: (STEP_GAIN[surface] ?? 0.34) * (0.55 + s * 0.6) * jitter(0.12),
      rate: jitter(0.06) * (surface === 'hard' && s > 0.7 ? 1.05 : 1),
    });
    if (!played) {
      // not loaded yet: a soft scuff so walking isn't silent
      burst({ dur: 0.05, vol: 0.05 + s * 0.06, freq: surface === 'grass' ? 900 : 1600, q: 0.8, type: 'bandpass', pj: 0.2 });
    }
    if (wet > 0.15 && surface !== 'soft' && surface !== 'wood') {
      burst({ dur: 0.09 + s * 0.05, vol: wet * (0.05 + s * 0.08), freq: 3000, q: 0.8, type: 'bandpass', pj: 0.2, delay: 0.01 });
    }
  },
});

/* ------------------------------------------------------------------ the estate (src/world: crows, traffic) */

Object.assign(sfx, {
  /** A crow: one to three rasping caws. vol 0..1. Use positionally: sfx.at(pos).caw(). */
  caw(vol = 1) {
    const a = audio();
    if (!a) return;
    const v = clamp01(vol), n = 1 + Math.floor(rnd() * 3), k = jitter(0.08), out = synthOut();
    let t = a.currentTime;
    for (let i = 0; i < n; i++) {
      const len = 0.22 + rnd() * 0.08;
      const o = a.createOscillator(), lfo = a.createOscillator(), lg = a.createGain();
      const bp = a.createBiquadFilter(), g = a.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(600 * k, t);
      o.frequency.linearRampToValueAtTime(690 * k, t + 0.05);
      o.frequency.exponentialRampToValueAtTime(430 * k, t + len);
      lfo.frequency.value = 45 + rnd() * 10; // the rasp
      lg.gain.value = 70 * k;
      lfo.connect(lg).connect(o.frequency);
      bp.type = 'bandpass'; bp.frequency.value = 1350 * k; bp.Q.value = 2.2;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5 * v, t + 0.03);
      g.gain.setValueAtTime(0.42 * v, t + len * 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(bp).connect(g).connect(out);
      o.start(t); lfo.start(t);
      o.stop(t + len + 0.02); lfo.stop(t + len + 0.02);
      burst({ dur: len * 0.8, vol: 0.06 * v, freq: 2300, q: 1.5, type: 'bandpass', delay: t - a.currentTime });
      t += len + 0.1 + rnd() * 0.12;
    }
  },
  /** A passing car's horn: short and higher than the player's own. vol 0..1. */
  honk(vol = 1) {
    const v = clamp01(vol), k = jitter(0.05);
    const beep = (delay, dur) => {
      tone({ freq: 466 * k, dur, type: 'square', vol: 0.13 * v, delay });
      tone({ freq: 587 * k, dur, type: 'square', vol: 0.1 * v, delay });
    };
    beep(0, 0.16);
    if (rnd() < 0.35) beep(0.22, 0.12); // beep-beep
  },
  /** A flock taking off: a flurry of wingbeats. vol 0..1. */
  flap(vol = 1) {
    const v = clamp01(vol), n = 12 + Math.floor(rnd() * 8);
    let d = 0;
    for (let i = 0; i < n; i++) {
      burst({ dur: 0.06, vol: v * 0.3 * (1 - (i / n) * 0.7), freq: 650 + rnd() * 600, q: 0.9, type: 'bandpass', delay: d });
      d += 0.025 + rnd() * 0.05;
    }
    tone({ freq: 110, to: 70, dur: 0.12, type: 'sine', vol: 0.2 * v });
  },
});

/* ------------------------------------------------------------------ night (src/game/DayNight.js) */

/** One soft, breathy owl note: a sine gliding down from `f`, wavering if `waver`. */
function hoot(a, out, t, f, len, vol, waver = 0) {
  const o = a.createOscillator(), g = a.createGain(), lp = a.createBiquadFilter();
  o.type = 'sine';
  o.frequency.setValueAtTime(f * 1.04, t);
  o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
  o.frequency.exponentialRampToValueAtTime(f * 0.93, t + len);
  if (waver) {
    const lfo = a.createOscillator(), lg = a.createGain();
    lfo.frequency.value = 11 + rnd() * 3;
    lg.gain.value = f * 0.035 * waver;
    lfo.connect(lg).connect(o.frequency);
    lfo.start(t); lfo.stop(t + len + 0.05);
  }
  lp.type = 'lowpass'; lp.frequency.value = 1400;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.05);
  g.gain.setValueAtTime(vol * 0.8, t + len * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(lp).connect(g).connect(out);
  o.start(t); o.stop(t + len + 0.05);
  burst({ dur: len * 0.6, vol: vol * 0.05, freq: f * 2, q: 1.2, type: 'bandpass', delay: t - a.currentTime }); // breath
}

Object.assign(sfx, {
  /**
   * A tawny owl, the UK's night owl: the male's "hoo… hu-hu-hu-hooooo" or the female's sharp
   * "ke-wick". Play it positionally: sfx.at(pos, …).owl().
   */
  owl(vol = 1) {
    const a = audio();
    if (!a) return;
    const v = clamp01(vol) * 0.32, out = synthOut(), k = jitter(0.05);
    const t = a.currentTime;
    if (rnd() < 0.3) { // ke-wick
      const kw = (d, f0, f1, len) => {
        const o = a.createOscillator(), g = a.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(f0 * k, t + d);
        o.frequency.exponentialRampToValueAtTime(f1 * k, t + d + len);
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(v * 0.6, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + len);
        o.connect(g).connect(out);
        o.start(t + d); o.stop(t + d + len + 0.03);
      };
      kw(0, 1500, 1150, 0.16);
      kw(0.24, 1250, 1500, 0.2);
      return;
    }
    hoot(a, out, t, 410 * k, 0.7, v);
    let d = 1.9 + rnd() * 0.6;
    for (let i = 0; i < 3; i++) { hoot(a, out, t + d, 395 * k, 0.11, v * 0.65); d += 0.17; }
    hoot(a, out, t + d + 0.08, 400 * k, 1.1, v, 1);
  },
  /** A bunch of keys jingling (the park keeper's): a few bright metal clinks. */
  keys(vol = 1) {
    const v = clamp01(vol), n = 4 + Math.floor(rnd() * 4);
    let d = 0;
    for (let i = 0; i < n; i++) {
      tone({ freq: 2600 + rnd() * 2600, dur: 0.05 + rnd() * 0.06, type: 'triangle', vol: 0.07 * v, delay: d });
      burst({ dur: 0.03, vol: 0.05 * v, freq: 6000 + rnd() * 2000, q: 4, type: 'bandpass', delay: d });
      d += 0.025 + rnd() * 0.06;
    }
  },
  /** A key turning in a padlock, and the shackle snapping shut (or open). */
  padlock(vol = 1) {
    const v = clamp01(vol);
    sfx.keys(v * 0.7);
    burst({ dur: 0.06, vol: 0.16 * v, freq: 1800, q: 3, type: 'bandpass', delay: 0.35 });
    tone({ freq: 1250, to: 1150, dur: 0.12, type: 'triangle', vol: 0.12 * v, delay: 0.42 });
  },
  /** Pushing into (or through) a bush: a rustle of leaves and twigs. */
  rustle(vol = 1) {
    const v = clamp01(vol);
    for (let i = 0; i < 5; i++) burst({ dur: 0.08 + rnd() * 0.08, vol: (0.06 + rnd() * 0.05) * v, freq: 2500 + rnd() * 2500, q: 0.6, type: 'bandpass', delay: i * (0.03 + rnd() * 0.05) });
    burst({ dur: 0.05, vol: 0.05 * v, freq: 900, q: 2, type: 'bandpass', delay: 0.1 }); // a twig
  },
});

/* ------------------------------------------------------------------ menus */

Object.assign(sfx, {
  /** A menu sound on the UI bus: 'click' | 'select' | 'back' | 'confirm' | 'switch'. */
  ui(name = 'click') {
    playSprite('ui', name, out('ui'), { gain: 0.55, rate: jitter(0.02) });
  },
});

/* ------------------------------------------------------------------ positional */

const NOT_POSITIONAL = new Set(['at', 'engine', 'rain', 'ui']);

/**
 * `sfx.at(pos).caw()`: any sound above, played at world position `pos` ({x,y,z}): panned, and
 * fading with distance (full volume within `ref` m, silent past `max` m).
 */
sfx.at = (pos, { ref = 4, max = 120 } = {}) => new Proxy(sfx, {
  get(target, key) {
    const f = target[key];
    if (typeof f !== 'function' || NOT_POSITIONAL.has(key)) return f;
    return (...args) => {
      const p = pos && panner(pos, { ref, max });
      if (!p) return undefined;
      const g = audio().createGain();
      g.gain.value = SYNTH_LEVEL;
      g.connect(p);
      const prev = dest;
      dest = { synth: g, sample: p };
      try { return f.apply(target, args); } finally {
        dest = prev;
        setTimeout(() => { g.disconnect(); p.disconnect(); }, 5000); // every sound here is shorter
      }
    };
  },
});
