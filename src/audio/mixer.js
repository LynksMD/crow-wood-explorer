/**
 * The game's one AudioContext and its mixing graph (audio-design skill: control groups, not clips).
 *
 *   sfx ──────────────┐
 *   ambience ─► muffle┤   (muffle: a low-pass for being indoors or in a car)
 *   ui ───────────────┼──► master ──► limiter ──► speakers
 *   music ─► musicDuck┘
 *
 * Every sound plays into one of the buses; the volume sliders (saved in localStorage) set bus
 * gains, and ducking moves `musicDuck`, never the player's Music level. Sliders are squared
 * before use, so the audible change is spread over the whole slider travel.
 *
 * Positional sounds go through `panner(pos)`: a PannerNode in world metres, heard from the
 * listener that Soundscape moves with the camera each frame.
 *
 * Browsers block audio until the page has had a key press or a tap: until then `ready()` is
 * null and every sound quietly does nothing. If Web Audio is missing it stays null for good.
 */

const KEY = 'explorer.audio';
export const BUSES = ['master', 'sfx', 'ambience', 'music', 'ui'];
const DEFAULTS = { master: 0.8, sfx: 1, ambience: 0.8, music: 0.6, ui: 0.8, muted: false };

let ctx = null;
let failed = false;
const bus = {};
let limiter = null;
const readyCallbacks = [];

function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}
const settings = loadSettings();

const busGain = (name) => {
  if (name === 'master') return settings.muted ? 0 : settings.master ** 2;
  return settings[name] ** 2;
};

function build() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { failed = true; return; }
  try {
    ctx = new AC({ latencyHint: 'interactive' });
  } catch { failed = true; ctx = null; return; }
  // Safety net, not the mixer: catches the odd pile-up (a crash during rain next to traffic).
  limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  limiter.connect(ctx.destination);
  for (const name of BUSES) {
    bus[name] = ctx.createGain();
    bus[name].gain.value = busGain(name);
  }
  bus.master.connect(limiter);
  bus.musicDuck = ctx.createGain();
  bus.music.connect(bus.musicDuck).connect(bus.master);
  bus.muffle = ctx.createBiquadFilter();
  bus.muffle.type = 'lowpass'; bus.muffle.frequency.value = 20000; bus.muffle.Q.value = 0.5;
  bus.muffleGain = ctx.createGain();
  bus.ambience.connect(bus.muffle).connect(bus.muffleGain).connect(bus.master);
  for (const name of ['sfx', 'ui']) bus[name].connect(bus.master);
  ctx.onstatechange = () => { if (ctx.state === 'running') flushReady(); };
}

function flushReady() {
  while (readyCallbacks.length) {
    try { readyCallbacks.shift()(ctx); } catch (e) { console.warn('[audio]', e); }
  }
}

/** The running context, or null (not unlocked yet, or no Web Audio). Creates it on first call. */
export function ready() {
  if (failed) return null;
  if (!ctx) build();
  if (!ctx) return null;
  if (ctx.state !== 'running') { ctx.resume().catch(() => {}); return null; }
  return ctx;
}

/** True once audio is unlocked and playing (never creates or resumes the context). */
export const running = () => !!ctx && ctx.state === 'running';

/**
 * Runs fn(ctx) once audio is running (now, if it already is). Doesn't make the context itself:
 * creating one can block the page for 100 ms or more (starting the browser's audio service), so
 * that waits for prepareSoon() or the first key press or tap (the unlock below), not the loading screen.
 */
export function whenReady(fn) {
  const a = ctx ? ready() : null;
  if (a) fn(a); else readyCallbacks.push(fn);
}

/**
 * Makes the context in the first quiet moment (Soundscape calls it as the loading screen ends),
 * so where the browser lets sound start without a key press, it starts as before.
 */
export function prepareSoon() {
  if (typeof window === 'undefined' || ctx || failed) return;
  const go = () => { if (!ctx && !failed && ready()) flushReady(); };
  if (window.requestIdleCallback) window.requestIdleCallback(go, { timeout: 1500 });
  else setTimeout(go, 200);
}

/** A bus's input node: 'sfx' | 'ambience' | 'music' | 'ui' (null until the context exists). */
export function out(name = 'sfx') {
  if (!ctx) ready();
  return bus[name] || null;
}

/* ------------------------------------------------------------------ unlock and tab visibility */

if (typeof window !== 'undefined') {
  const unlock = () => {
    const a = ready();
    if (a) { flushReady(); for (const ev of ['keydown', 'pointerdown', 'touchend']) window.removeEventListener(ev, unlock, true); }
  };
  // capture phase, not once: the first gesture can land before the context exists
  for (const ev of ['keydown', 'pointerdown', 'touchend']) window.addEventListener(ev, unlock, { capture: true, passive: true });
  // a hidden tab is paused (THREE.Timer stops), so stop the sound too and pick up where it was
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else ctx.resume().catch(() => {});
  });
}

/* ------------------------------------------------------------------ volume settings */

/** { master, sfx, ambience, music, ui: 0..1, muted } */
export function getVolumes() { return { ...settings }; }

/** Sets one slider (0..1) or `muted`, applies it with a short ramp and saves it. */
export function setVolume(name, value) {
  if (name === 'muted') settings.muted = !!value;
  else if (BUSES.includes(name)) settings[name] = Math.min(1, Math.max(0, Number(value) || 0));
  else return;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  if (!ctx) return;
  const target = name === 'muted' ? 'master' : name;
  bus[target].gain.setTargetAtTime(busGain(target), ctx.currentTime, 0.03);
}

export function toggleMute() {
  setVolume('muted', !settings.muted);
  return settings.muted;
}

/** Dips the music (0..1 of its level) for menus, stingers or big moments; 1 restores it. */
export function duckMusic(level = 0.35, time = 0.25) {
  if (!ctx) return;
  bus.musicDuck.gain.setTargetAtTime(Math.max(0.0001, level), ctx.currentTime, time / 3);
}

/** Muffles the outside world (ambience and rain): cutoff in Hz (20000 = open air) and a level. */
export function muffleAmbience(cutoff = 20000, level = 1) {
  if (!ctx) return;
  const t = ctx.currentTime;
  bus.muffle.frequency.setTargetAtTime(cutoff, t, 0.15);
  bus.muffleGain.gain.setTargetAtTime(level, t, 0.15);
}

/**
 * An AnalyserNode on the final output (after the limiter), for meters and tools/perf/soundtest.mjs.
 * Created on first call; it only listens.
 */
export function analyser() {
  if (!ctx) return null;
  if (!bus.analyser) {
    bus.analyser = ctx.createAnalyser();
    bus.analyser.fftSize = 2048;
    limiter.connect(bus.analyser);
  }
  return bus.analyser;
}

/* ------------------------------------------------------------------ 3D */

/**
 * A panner at `pos` ({x,y,z}, world metres) feeding `busName`. Full volume within `ref` metres,
 * then an inverse falloff, silent past `max`. Disconnect it when the sound is done.
 */
export function panner(pos, { ref = 4, max = 120, rolloff = 1, bus: busName = 'sfx' } = {}) {
  const a = ready();
  if (!a) return null;
  const p = a.createPanner();
  p.panningModel = 'equalpower'; // HRTF is a lot more CPU for little gain on laptop speakers
  p.distanceModel = 'inverse';
  p.refDistance = ref;
  p.maxDistance = max;
  p.rolloffFactor = rolloff;
  setPannerPosition(p, pos);
  p.connect(bus[busName]);
  return p;
}

export function setPannerPosition(p, pos, smooth = 0) {
  if (!p || !pos) return;
  const y = pos.y ?? 0;
  if (p.positionX) {
    const t = ctx.currentTime;
    if (smooth > 0) {
      p.positionX.setTargetAtTime(pos.x, t, smooth);
      p.positionY.setTargetAtTime(y, t, smooth);
      p.positionZ.setTargetAtTime(pos.z, t, smooth);
    } else {
      p.positionX.value = pos.x; p.positionY.value = y; p.positionZ.value = pos.z;
    }
  } else {
    p.setPosition(pos.x, y, pos.z);
  }
}

/**
 * Moves the ears: at `pos`, facing `forward` with `up` (unit vectors). Soundscape puts them at
 * the player's head, facing the way the camera looks.
 */
export function setListener(pos, forward, up) {
  if (!ctx || ctx.state !== 'running') return;
  const L = ctx.listener, t = ctx.currentTime;
  if (L.positionX) {
    L.positionX.setTargetAtTime(pos.x, t, 0.02);
    L.positionY.setTargetAtTime(pos.y, t, 0.02);
    L.positionZ.setTargetAtTime(pos.z, t, 0.02);
    L.forwardX.setTargetAtTime(forward.x, t, 0.02);
    L.forwardY.setTargetAtTime(forward.y, t, 0.02);
    L.forwardZ.setTargetAtTime(forward.z, t, 0.02);
    L.upX.setTargetAtTime(up.x, t, 0.02);
    L.upY.setTargetAtTime(up.y, t, 0.02);
    L.upZ.setTargetAtTime(up.z, t, 0.02);
  } else {
    L.setPosition(pos.x, pos.y, pos.z);
    L.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
  }
}
