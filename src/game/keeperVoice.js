import { running, getVolumes } from '../audio/mixer.js';

/**
 * The park keeper's voice: his lines (src/game/DayNight.js) spoken aloud with the browser's own
 * speech synthesis (no sound files), in a British voice where the browser has one, quieter the
 * further away he is. Silent until the page has had a key press or tap (like all the game's sound),
 * when the sound is muted, or in a browser without speech.
 *
 * Each keeper has his own voice: pitch and rate, and a different British voice where there's a choice.
 */
const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
let voices = [];
const load = () => { voices = synth?.getVoices?.() || []; };
if (synth) {
  load();
  synth.addEventListener?.('voiceschanged', load);
}

/** British English voices first (any English after), the male-sounding ones first where named. */
function pickVoice(which) {
  if (!voices.length) load();
  const en = voices.filter((v) => /^en[-_]GB/i.test(v.lang));
  const list = en.length ? en : voices.filter((v) => /^en/i.test(v.lang));
  if (!list.length) return null;
  const male = list.filter((v) => /male|daniel|arthur|george|oliver|ryan|thomas|guy/i.test(v.name) && !/female/i.test(v.name));
  const pool = male.length ? male : list;
  return pool[which % pool.length];
}

/**
 * Says `text` as keeper `who` (0 the usual keeper, 1 Yusuf) from `distance` metres away (heard to
 * about 45 m). A new line cuts off one he's still saying.
 */
export function speak(text, { who = 0, distance = 0 } = {}) {
  if (!synth || !running() || typeof SpeechSynthesisUtterance === 'undefined') return;
  const vol = getVolumes();
  if (vol.muted) return;
  const near = Math.max(0, 1 - Math.max(0, distance - 4) / 41);
  const level = near * vol.master * Math.max(0.3, vol.sfx);
  if (level < 0.04) return;
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice(who);
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-GB';
  u.pitch = who === 1 ? 0.95 : 0.8;
  u.rate = who === 1 ? 1.0 : 0.95;
  u.volume = Math.min(1, level);
  try {
    synth.cancel();
    synth.speak(u);
  } catch { /* some browsers refuse speech outright */ }
}

/** Stops him mid-sentence (he's gone, or you went online). */
export function hush() {
  try { synth?.cancel(); } catch { /* ignore */ }
}
