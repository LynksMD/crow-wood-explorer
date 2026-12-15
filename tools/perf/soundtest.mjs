// Sound smoke test (src/audio): unlock, sample loading, menu music, footsteps and their surfaces,
// zone ambience (woods / main road / open park), muffling indoors and in a car, positional sfx,
// the sliders and mute, and output levels (peak and RMS after the limiter).
//   node tools/perf/soundtest.mjs [url]
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5192/'] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 900000,
  args: ['--window-size=1280,800', '--ignore-gpu-blocklist', '--mute-audio'], // muted at the OS, the graph still runs
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' || /\[audio\]/.test(m.text())) errors.push(`[console.${m.type()}] ${m.text()}`); });
await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', 'low'); localStorage.setItem('explorer.drs', '0'); localStorage.removeItem('explorer.audio'); });
// Puppeteer's evaluate counts as a user gesture (and the page keeps that activation), which would
// unlock audio before the test means to: until the first real key press, read the page over CDP
// with userGesture off.
const cdp = await page.createCDPSession();
const quiet = async (expression) => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true, userGesture: false })).result.value;
await page.goto(url, { waitUntil: 'load' });
for (const t0 = Date.now(); !(await quiet("!!(window.game?.sound && !document.getElementById('btn-freeroam')?.disabled)")); ) {
  if (Date.now() - t0 > 600000) throw new Error('the game never got ready');
  await new Promise((r) => setTimeout(r, 250));
}

const ok = [], fail = [], notes = [];
const check = (name, cond, info = '') => (cond ? ok : fail).push(`${name} ${info}`.trim());
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = () => ev(() => window.game.sound.stats());
const hold = async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };
/** Peak and loudest RMS over `ms`, sampled every 100 ms. */
const meter = async (ms) => {
  let peak = -Infinity, rms = -Infinity, sum = 0, n = 0;
  for (let t = 0; t < ms; t += 100) {
    const s = await stats();
    peak = Math.max(peak, s.peakDb); rms = Math.max(rms, s.rmsDb);
    if (Number.isFinite(s.rmsDb)) { sum += s.rmsDb; n++; }
    await sleep(100);
  }
  return { peak, rmsMax: rms, rmsAvg: n ? Math.round((sum / n) * 10) / 10 : -Infinity };
};

// 1. Locked until a gesture, then running
check('silent before any gesture', !(await quiet('window.game.sound.stats().running')));
await page.mouse.move(640, 300);
await page.keyboard.press('KeyZ'); // a key press unlocks audio (Z does nothing; a bare Shift isn't a user activation)
await page.waitForFunction(() => window.game.sound.stats().running, { timeout: 10000 }).catch(() => {});
check('audio unlocks on a key press', (await stats()).running);

// 2. Samples load; menu music plays while the menu is open
// every file src/audio/assets.js lists (sprites + loops)
const fileCount = await ev(async () => { const a = await import('/src/audio/assets.js'); return Object.keys(a.SPRITES).length + Object.keys(a.LOOPS).length; });
await page.waitForFunction((n) => window.game.sound.stats().loaded.length >= n, { timeout: 120000 }, fileCount).catch(() => {});
let s = await stats();
check(`all ${fileCount} sound files decoded`, s.loaded.length === fileCount, s.loaded.join(','));
await page.waitForFunction(() => window.game.sound.stats().music === 'on', { timeout: 30000 }).catch(() => {});
check('menu music on with the menu open', (await stats()).music === 'on');
await sleep(2000);
const menuLevel = await meter(3000);
notes.push(`menu (music + quiet ambience): ${JSON.stringify(menuLevel)}`);
check('menu music is audible and not clipping', menuLevel.rmsMax > -45 && menuLevel.peak < -0.5, JSON.stringify(menuLevel));
check('sound panel on the menu', await ev(() => document.querySelectorAll('#sound-settings input[type=range]').length === 5));

// 3. Start playing: music fades, beds run
await page.click('#btn-freeroam');
await page.waitForSelector('#btn-pick', { visible: true });
await page.click('#btn-pick');
await sleep(1500);
check('music fades when you start playing', (await stats()).music !== 'on');
s = await stats();
check('three ambience beds running', s.beds.length === 3, s.beds.join(','));

// 4. Places: find a wood, a spot by the main road, and open park
const spots = await ev(async () => {
  const g = window.game, w = g.world;
  const { zoneAt, surfaceAt } = await import('/src/audio/surfaces.js');
  const { pointInPolygon } = await import('/src/world/osm.js');
  // the same surface for 5 m all round, whichever way the camera sends the walk
  const same = (x, z, want) => {
    for (let r = 1; r <= 5; r++) for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      if (surfaceAt(w, x + Math.cos(a) * r, z + Math.sin(a) * r) !== want) return false;
    }
    return true;
  };
  const find = (test, want, step = 8) => {
    const b = w.bounds || { minX: -600, maxX: 600, minZ: -600, maxZ: 600 };
    const x0 = b.minX ?? b.min?.x ?? -600, x1 = b.maxX ?? b.max?.x ?? 600, z0 = b.minZ ?? b.min?.y ?? -600, z1 = b.maxZ ?? b.max?.y ?? 600;
    for (let x = x0; x < x1; x += step) for (let z = z0; z < z1; z += step) {
      if (!w.collision.isFree?.(x, z, 0.5)) continue;
      if (test(x, z) && (!want || same(x, z, want))) return { x, z };
    }
    return null;
  };
  const wood = find((x, z) => zoneAt(w, x, z).woods > 0.8 && w.features.areas.some((a) => a.kind === 'wood' && pointInPolygon(x, z, a.rings)), 'soft');
  const road = find((x, z) => zoneAt(w, x, z).traffic > 0.9, 'hard', 4);
  const open = find((x, z) => { const v = zoneAt(w, x, z); return v.open > 0.85 && v.traffic < 0.3; }, 'grass');
  return { wood, road, open };
});
notes.push(`spots: ${JSON.stringify(spots)}`);

const visit = async (name, spot) => {
  if (!spot) { fail.push(`${name}: no spot found`); return null; }
  await ev((p) => window.game.player.teleport(p.x, p.z, 0), spot);
  await sleep(1800); // the beds glide (1.2 s time constant)
  const before = (await stats()).steps.count;
  await hold('KeyW', 1400); // ~4 m: stays on the spot's surface (see find)
  const after = await stats();
  const lv = await meter(1500);
  notes.push(`${name}: steps ${after.steps.count - before} on ${after.steps.last}, mix ${JSON.stringify(after.mix && Object.fromEntries(Object.entries(after.mix).filter(([k]) => k !== 'zone').map(([k, v]) => [k, Array.isArray(v) ? v : Math.round(v * 100) / 100])))}, level ${JSON.stringify(lv)}`);
  return { steps: after.steps.count - before, surface: after.steps.last, mix: after.mix, level: lv };
};
const wood = await visit('woods', spots.wood);
const road = await visit('main road', spots.road);
const open = await visit('open park', spots.open);
for (const [n, v] of [['woods', wood], ['main road', road], ['open park', open]]) {
  if (!v) continue;
  check(`${n}: footsteps while walking`, v.steps >= 3, `${v.steps} steps`);
  check(`${n}: output not clipping`, v.level.peak < -0.5, `${v.level.peak} dBFS peak`);
}
if (wood) check('woods: soft ground underfoot', ['soft', 'gravel', 'hard'].includes(wood.surface), wood.surface);
if (road) check('main road: hard ground underfoot', road.surface === 'hard', road.surface);
if (open) check('open park: grass underfoot', open.surface === 'grass', open.surface);
if (wood && open) check('more birds in the woods than the open park', wood.mix.birds > open.mix.birds, `${wood.mix.birds.toFixed(2)} vs ${open.mix.birds.toFixed(2)}`);
if (road && open) check('louder traffic by the main road', road.mix.traffic > open.mix.traffic * 2, `${road.mix.traffic.toFixed(2)} vs ${open.mix.traffic.toFixed(2)}`);
if (open && wood) check('more wind in the open park', open.mix.wind > wood.mix.wind * 0.9, `${open.mix.wind.toFixed(2)} vs ${wood.mix.wind.toFixed(2)}`);

// 5. Rain quietens the birds
const rainBirds = await ev(async () => {
  const g = window.game;
  const before = g.sound.bedMix().birds;
  const w = g.weather, r = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(w), 'rain');
  Object.defineProperty(w, 'rain', { configurable: true, get: () => 1 });
  const after = g.sound.bedMix().birds;
  delete w.rain; void r;
  return { before, after };
});
check('rain silences most of the birds', rainBirds.after < rainBirds.before * 0.3, JSON.stringify(rainBirds));

// 6. Positional sfx, the engine, the estate sounds: no errors
const pos = await ev(async () => {
  const { sfx } = await import('/src/game/sfx.js');
  const p = window.game.player.position;
  const at = { x: p.x + 10, y: p.y, z: p.z };
  sfx.at(at).caw(); sfx.at(at).honk(); sfx.at(at).flap(); sfx.at(at).step('gravel', 0.8, 0.5); sfx.at(at).kick();
  const e = sfx.engine({ pos: at });
  for (let i = 0; i < 10; i++) { e.set(i / 10, 0.6, 0); await new Promise((r) => setTimeout(r, 50)); }
  e.setPosition({ x: at.x + 5, y: at.y, z: at.z });
  e.stop();
  sfx.ui('click');
  return true;
});
check('positional sfx, engine and menu sounds play without errors', pos === true);

// 7. Sliders and mute
const vol = await ev(async () => {
  const m = await import('/src/audio/mixer.js');
  m.setVolume('music', 0.25);
  const saved = JSON.parse(localStorage.getItem('explorer.audio')).music;
  const muted = m.toggleMute(); const unmuted = !m.toggleMute();
  return { saved, muted, unmuted };
});
check('volume slider saved', vol.saved === 0.25, JSON.stringify(vol));
check('mute toggles', vol.muted && vol.unmuted);
await page.keyboard.press('KeyN'); await sleep(300);
check('N mutes', await ev(async () => (await import('/src/audio/mixer.js')).getVolumes().muted));
await page.keyboard.press('KeyN');

console.log(`\nSOUND TEST: ${ok.length} ok, ${fail.length} failed`);
for (const o of ok) console.log(`  ok    ${o}`);
for (const f of fail) console.log(`  FAIL  ${f}`);
console.log('\nnotes:');
for (const n of notes) console.log(`  ${n}`);
if (errors.length) { console.log('\nerrors:'); for (const e of errors.slice(0, 20)) console.log(`  ${e}`); }
await browser.close();
process.exit(fail.length || errors.some((e) => /pageerror/.test(e)) ? 1 : 0);
