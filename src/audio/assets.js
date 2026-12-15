/**
 * The sampled sounds in public/audio (built by tools/audio/build.sh; sources and licences in
 * public/audio/CREDITS.md, all CC0). Files are fetched once audio is unlocked, decoded once and
 * shared. A sound that hasn't loaded yet simply doesn't play (callers fall back to synthesis
 * where it matters, e.g. the engine).
 *
 * Two layouts:
 *  - sprites: several short takes in fixed-length slots (footsteps, menu clicks, car doors).
 *    Each slot starts with 50 ms of silence that playback skips.
 *  - loops: [PAD s][the loop, LEN s][PAD s], looped between PAD and PAD + LEN, so the encoder's
 *    start-up delay (kept by some browsers, stripped by others) never lands on the seam.
 */
import { ready, whenReady } from './mixer.js';

const BASE = `${import.meta.env?.BASE_URL ?? '/'}audio/`;

export const SPRITES = {
  'steps-grass': { slot: 0.5, count: 5 },
  'steps-hard': { slot: 0.5, count: 5 },
  'steps-wood': { slot: 0.5, count: 5 },
  'steps-gravel': { slot: 0.5, count: 5 },
  'steps-soft': { slot: 0.5, count: 5 },
  ui: { slot: 0.5, count: 5, names: ['click', 'select', 'back', 'confirm', 'switch'] },
  car: { slot: 2.5, count: 4, names: ['start', 'stop', 'doorOpen', 'doorClose'] },
};
const LEAD = 0.05; // the silence at the head of each sprite slot

export const LOOPS = {
  'amb-birds': { pad: 0.25, len: 45 },
  'amb-wind': { pad: 0.25, len: 40 },
  'amb-traffic': { pad: 0.25, len: 45 },
  engine: { pad: 0.08, len: 0.82 },
  'music-menu': { pad: 0.5, len: 115 },
};

const buffers = new Map(); // name → AudioBuffer
const pending = new Map(); // name → Promise
let started = false;

/** Starts fetching `names` (all of them by default) once audio is unlocked. */
export function preload(names = [...Object.keys(SPRITES), ...Object.keys(LOOPS)]) {
  whenReady(() => { for (const n of names) load(n); });
}

/** Promise<AudioBuffer | null>. */
export function load(name) {
  if (buffers.has(name)) return Promise.resolve(buffers.get(name));
  if (pending.has(name)) return pending.get(name);
  const a = ready();
  if (!a) return Promise.resolve(null);
  started = true;
  const p = fetch(`${BASE}${name}.mp3`)
    .then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.arrayBuffer(); })
    // the callback form: older Safari has no promise-returning decodeAudioData
    // (newer browsers also return a promise that rejects alongside the callback: catch it too, or
    // a file that won't decode, e.g. a missing one served as index.html, is an unhandled page error)
    .then((data) => new Promise((res, rej) => { a.decodeAudioData(data, res, rej)?.catch?.(() => {}); }))
    .then((buf) => { buffers.set(name, buf); return buf; })
    .catch((e) => { console.warn(`[audio] ${name}: ${e?.message || e}`); return null; });
  pending.set(name, p);
  return p;
}

/** The decoded buffer, or null if it isn't loaded (yet). */
export const get = (name) => buffers.get(name) || null;
export const isLoading = () => started && pending.size > buffers.size;
/** Names of the sounds decoded so far. */
export const loadedNames = () => [...buffers.keys()];

/**
 * Plays take `index` (or a slot name, for named sprites) of sprite `name` into `dest`.
 * Returns the source node, or null if it couldn't play.
 */
export function playSprite(name, index, dest, { rate = 1, gain = 1, when = 0 } = {}) {
  const a = ready(), buf = buffers.get(name), def = SPRITES[name];
  if (!a || !buf || !def || !dest) return null;
  if (typeof index === 'string') index = def.names?.indexOf(index) ?? -1;
  if (index < 0 || index >= def.count) return null;
  const src = a.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(g).connect(dest);
  const t = Math.max(a.currentTime, when || 0);
  src.start(t, index * def.slot + LEAD, def.slot - LEAD);
  src.onended = () => g.disconnect();
  return src;
}

/** A looping source for loop `name` (not started, not connected), or null if not loaded. */
export function loopSource(name) {
  const a = ready(), buf = buffers.get(name), def = LOOPS[name];
  if (!a || !buf || !def) return null;
  const src = a.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.loopStart = def.pad;
  src.loopEnd = def.pad + def.len;
  return src;
}

/** Starts a loop source at a random point in the loop (so two beds never line up). */
export function startLoop(src, randomOffset = true) {
  src.start(0, src.loopStart + (randomOffset ? Math.random() * (src.loopEnd - src.loopStart) : 0));
}
