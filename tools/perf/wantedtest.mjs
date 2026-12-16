// The wanted system (src/game/wanted): stealing cars and running people over until the PCSOs come,
// being caught, getting away, and the settings. Usage: node wantedtest.mjs [url] [quality] [screenshot dir]
// SLOW_FRAME_MS=200 makes every frame take at least that long, the way a loaded machine does.
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5292/', quality = 'low', shots = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean)] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message} ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.character', 'explorer'); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
if (process.env.SLOW_FRAME_MS) await page.evaluate((ms) => { const G = window.game.graphics, draw = G.render.bind(G); G.render = (dt) => { const t = performance.now(); draw(dt); while (performance.now() - t < ms); }; }, Number(process.env.SLOW_FRAME_MS));
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(name); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000, ...a) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(f, ...a)) return true; await sleep(60); } return false; };
// What the officers do (walk over, search, give up, walk off) takes their time, not ours: the game moves on at
// most 0.05 s a frame (main.js), so where frames take longer (a busy machine, CI's software renderer) a minute
// of ours can be twenty seconds of theirs. These wait up to `secs` on the PCSOs' own clock (and 10 min of ours).
const clock = () => ev(() => window.game.pcsos.t);
const untilGame = async (f, secs, ...a) => {
  const t0 = await clock(), w0 = Date.now();
  while (Date.now() - w0 < 600000) { if (await ev(f, ...a)) return true; if (await clock() - t0 > secs) return false; await sleep(60); }
  return false;
};
const tap = async (k) => { await page.keyboard.down(k); await sleep(90); await page.keyboard.up(k); };
const shot = async (n) => { if (shots) await page.screenshot({ path: `${shots}/${n}.png` }); };
const state = () => ev(() => { const g = window.game; return { heat: Math.round(g.wanted.trouble.heat), stars: g.wanted.stars, n: g.pcsos.sim.officers.length, sim: g.pcsos.sim.state, strip: document.getElementById('heat').textContent, held: g.pcsos.held > 0 }; });

await page.click('#btn-freeroam');
await sleep(800);
await ev(() => { const g = window.game; g.startFreeRoam?.(); g.john.update = () => {}; g.onboarding.skip?.(); });
await sleep(1500);

// the first car with a real F, the rest the same way without the walk between them
const steal = async (key) => {
  await ev(() => { const g = window.game; if (g.vehicles.driving) g.vehicles.exit(true); });
  const found = await ev(() => {
    const g = window.game, V = g.vehicles, s = V.slots.filter((s) => !V.live.has(s.id) && Math.abs(s.x) < 400 && Math.abs(s.z) < 400)[Math.floor(Math.random() * 200)];
    const f = g.world.collision.findFreeSpot(s.x + Math.cos(s.rot) * 1.7, s.z - Math.sin(s.rot) * 1.7, 0.4);
    g.player.teleport(f.x, f.z, Math.atan2(-(s.x - f.x), -(s.z - f.z))); g.follow.reset(g.player);
    window.__slot = s; return s.id;
  });
  if (key) { await until(() => /F break into/.test(document.getElementById('prompt').textContent), 5000); await tap('KeyF'); } else await ev(() => window.game.vehicles.startBreakIn({ slot: window.__slot }));
  await until(() => !!window.game.vehicles.driving, 15000);
  return found;
};
await steal(true);
let s = await state();
check('breaking into a car counts, and one is nothing to worry about', s.heat === 20 && s.stars === 0, JSON.stringify(s));
await ev(() => { const v = window.game.vehicles; v.exit(true); });
await ev(() => { const g = window.game, v = [...g.vehicles.live.values()].find((v) => !v.locked && !v.bike); g.vehicles.startBreakIn({ v }); });
await until(() => !!window.game.vehicles.driving);
check('getting back in it doesn\'t', (await state()).heat === 20);

// running someone over
const splat = () => ev(() => {
  const g = window.game, w = g.life.walkers.walkers.find((w) => w.mode === 'walk' || w.mode === 'pause'), v = g.vehicles.driving;
  if (!w || !v) return false;
  Object.assign(v.state, { x: w.x, z: w.z + 4, yaw: 0, vx: 0, vz: -12 }); v.ground = null; w.mode = 'pause'; w.t = 0; w.pauseFor = 5;
  return true;
});
let hit = false;
for (let i = 0; i < 12 && !hit; i++) { const h = (await state()).heat; if (!await splat()) { await sleep(500); continue; } hit = await until((h) => window.game.wanted.trouble.heat > h, 1500, h); }
s = await state();
check('running someone over counts for less', hit && s.heat > 20 && s.heat <= 30 && s.stars === 0, JSON.stringify(s));
check('nobody\'s after you yet', s.n === 0 && s.strip === '');

for (let i = 0; i < 8 && (await state()).stars === 0; i++) await steal(false);
s = await state();
check('enough of it and you\'ve a star, with a PCSO on the way', s.stars === 1 && s.n === 1 && s.sim === 'chase', JSON.stringify(s));
check('the star\'s on the strip', await until(() => /^★PCSOs/.test(document.getElementById('heat').textContent)), (await state()).strip);

// away in the car
await ev(() => { // (8 m off, on a side with nothing in the way)
  const g = window.game, o = g.pcsos.sim.officers[0], v = g.vehicles.driving;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, x = v.state.x + Math.sin(a) * 8, z = v.state.z + Math.cos(a) * 8;
    if (!g.world.collision.isFree(x, z, 0.4) || !g.pcsos.see(x, 1.6, z, v.state.x, 1.2, v.state.z)) continue;
    Object.assign(o, { x, z, yaw: a, mode: 'respond', path: null, replan: 0 });
    break;
  }
});
check('he sees you', await until(() => window.game.pcsos.sim.officers[0]?.sawYou));
await shot('wanted-chase');
await ev(() => { const g = window.game, v = g.vehicles.driving; const o = g.pcsos.sim.officers[0]; const r = g.world.collision.findFreeSpot(v.state.x + (v.state.x > 0 ? -70 : 70), v.state.z, 1.5); v.state.x = r.x; v.state.z = r.z; v.ground = null; void o; });
check('far enough away and you\'ve lost them', await untilGame(() => window.game.wanted.stars === 0, 8), JSON.stringify(await state()));
check('and you start again from nothing', (await state()).heat === 0);
check('they walk off and go', await untilGame(() => window.game.pcsos.sim.officers.length === 0 && !window.game.pcsos.away, 60));

// caught on foot, standing still; the officer comes from wherever he starts, by himself
await ev(() => { const g = window.game; g.vehicles.exit(true); g.player.teleport(184, -26); g.follow.reset(g.player); });
await sleep(300);
const built = await ev(() => { const t = performance.now(); window.game.wanted.set(2); return performance.now() - t; });
s = await state();
check('two stars: two of them (set, as a mission would)', s.stars === 2 && s.n === 2, `${built.toFixed(0)} ms to send them`);
const from = await ev(() => { const g = window.game, o = g.pcsos.sim.officers[0]; return Math.hypot(o.x - g.player.position.x, o.z - g.player.position.z); });
check('they come from a way off', from > 25, `${from.toFixed(0)} m`);
check('stand there and they catch you', await untilGame(() => window.game.pcsos.held > 0, 60), JSON.stringify(await state()));
await shot('wanted-caught');
check('caught: no stars, nothing held against you', await until(() => window.game.wanted.stars === 0 && window.game.wanted.trouble.heat === 0));
check('and they let you go', await untilGame(() => window.game.pcsos.held <= 0 && !window.game.player.frozen, 15));

// hiding
await untilGame(() => window.game.pcsos.sim.officers.length === 0, 60);
const hid = await clock();
await ev(() => { const g = window.game; g.wanted.set(1); g.interiors.enter(g.interiors.entrances.find((e) => e.name === 'the corner shop')); });
check('sit it out in a shop and they give up', await untilGame(() => window.game.wanted.stars === 0 && window.game.pcsos.held <= 0, 60), `${JSON.stringify(await state())} after ${(await clock() - hid).toFixed(0)} s`);
await ev(() => window.game.interiors.leave());
await until(() => !window.game.interiors.inside && !window.game.interiors.busy);

// let off
await ev(() => window.game.wanted.set(1));
await ev(() => window.game.wanted.set(0));
s = await state();
check('set(0) lets you off there and then', s.stars === 0 && s.n === 0 && s.strip === '' && !s.held, JSON.stringify(s));
check('Story Mode is still off', await ev(() => !document.getElementById('btn-story') || document.getElementById('btn-story').disabled || /soon/i.test(document.body.textContent)));
check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
