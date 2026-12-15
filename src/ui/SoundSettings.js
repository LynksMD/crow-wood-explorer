/**
 * The "Sound" panel on the menu's first screen: a slider per mixer bus and a mute switch,
 * saved between visits (src/audio/mixer.js). Built here so index.html needs no markup.
 */
import { getVolumes, setVolume } from '../audio/mixer.js';
import { sfx } from '../game/sfx.js';

const SLIDERS = [
  ['master', 'Volume'],
  ['music', 'Music'],
  ['sfx', 'Effects'],
  ['ambience', 'Surroundings'],
  ['ui', 'Menu sounds'],
];

export function mountSoundSettings(root = document.getElementById('step-modes')) {
  if (!root || document.getElementById('sound-settings')) return null;
  const v = getVolumes();
  const box = document.createElement('details');
  box.id = 'sound-settings';
  box.innerHTML = `<summary>Sound</summary><div class="sound-body"></div>`;
  const body = box.querySelector('.sound-body');
  for (const [key, label] of SLIDERS) {
    const row = document.createElement('label');
    row.className = 'sound-row';
    row.innerHTML = `<span>${label}</span><input type="range" min="0" max="100" step="1" value="${Math.round(v[key] * 100)}" data-bus="${key}" aria-label="${label}">`;
    body.appendChild(row);
  }
  const mute = document.createElement('label');
  mute.className = 'sound-row sound-mute';
  mute.innerHTML = `<input type="checkbox" ${v.muted ? 'checked' : ''}> <span>Mute everything (<kbd>N</kbd>)</span>`;
  body.appendChild(mute);
  body.addEventListener('input', (e) => {
    const bus = e.target.dataset.bus;
    if (bus) setVolume(bus, e.target.value / 100);
  });
  // a sample of what you've just set, when you let go of the slider
  body.addEventListener('change', (e) => {
    const bus = e.target.dataset.bus;
    if (bus === 'sfx') sfx.kick();
    else if (bus === 'ui' || bus === 'master') sfx.ui('confirm');
    if (e.target.type === 'checkbox') setVolume('muted', e.target.checked);
  });
  // keep the switch in step with the N key
  box.addEventListener('toggle', () => { mute.querySelector('input').checked = getVolumes().muted; });
  // keys on the sliders mustn't drive the menu's own arrow-key navigation
  body.addEventListener('keydown', (e) => e.stopPropagation());
  const before = document.getElementById('whats-new');
  if (before?.parentNode === root) root.insertBefore(box, before); else root.appendChild(box);
  return box;
}
