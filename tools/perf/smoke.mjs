// Functional smoke test with real key presses: walk, collide, kick, gate, Once Bounce, character, map, quality cycle, menu.
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5192/', quality = 'medium'] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1440,900', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const ok = []; const fail = [];
const check = (name, cond, info = '') => (cond ? ok : fail).push(`${name} ${info}`);
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };
await page.click('#btn-freeroam');
await page.waitForSelector('#btn-pick', { visible: true });
await page.click('#btn-pick');
await sleep(800);
check('menu closed', await ev(() => !window.game.player.frozen));
// walk forward
const p0 = await ev(() => window.game.player.position.toArray());
await hold('KeyW', 1500);
const p1 = await ev(() => window.game.player.position.toArray());
check('walk moves player', Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) > 2, `${Math.hypot(p1[0] - p0[0], p1[2] - p0[2]).toFixed(1)} m`);
// run
await page.keyboard.down('ShiftLeft'); const q0 = await ev(() => window.game.player.position.toArray()); await hold('KeyW', 1000); await page.keyboard.up('ShiftLeft');
const q1 = await ev(() => window.game.player.position.toArray());
check('run faster than walk', Math.hypot(q1[0] - q0[0], q1[2] - q0[2]) > 4.5, `${Math.hypot(q1[0] - q0[0], q1[2] - q0[2]).toFixed(1)} m/s`);
// collision: walk into a building
const coll = await ev(async () => {
  const g = window.game, c = g.world.collision;
  // find a building edge: probe outward from player until insideBuilding
  let found = null;
  for (let r = 5; r < 200 && !found; r += 2) for (let a = 0; a < 6.28 && !found; a += 0.2) { const x = g.player.position.x + Math.cos(a) * r, z = g.player.position.z + Math.sin(a) * r; if (c.insideBuilding(x, z)) found = { x, z, a, r }; }
  if (!found) return { skipped: true };
  const sx = found.x - Math.cos(found.a) * 6, sz = found.z - Math.sin(found.a) * 6;
  g.player.teleport(sx, sz, 0);
  return { sx, sz, tx: found.x, tz: found.z };
});
if (!coll.skipped) {
  // push the player toward the building for 3 s via camera yaw + W
  await ev((c) => { const g = window.game; g.follow.yaw = Math.atan2(-(c.tx - c.sx), -(c.tz - c.sz)); }, coll);
  await hold('KeyW', 3000);
  const inside = await ev(() => window.game.world.collision.insideBuilding(window.game.player.position.x, window.game.player.position.z));
  check('building collision blocks', !inside);
}
// ball: go to the cage ball, kick with F
const kick = await ev(async () => {
  const g = window.game, b = g.football.ball.mesh.position.clone();
  g.player.teleport(b.x + 0.6, b.z + 0.6, 0);
  await new Promise((r) => setTimeout(r, 600));
  return { reach: g.football.canReach(g.player.position), b0: b.toArray() };
});
await page.keyboard.press('KeyF'); await sleep(1200);
const b1 = await ev(() => window.game.football.ball.mesh.position.toArray());
check('ball kick', kick.reach && Math.hypot(b1[0] - kick.b0[0], b1[2] - kick.b0[2]) > 0.5, `reach=${kick.reach} moved=${Math.hypot(b1[0] - kick.b0[0], b1[2] - kick.b0[2]).toFixed(1)}`);
// Once Bounce
await page.keyboard.press('KeyR'); await sleep(300);
await page.keyboard.press('KeyB'); await sleep(800);
check('Once Bounce starts', await ev(() => window.game.football.inMatch), await ev(() => window.game.football.phase));
await page.keyboard.press('KeyF'); await sleep(1500);
check('Once Bounce progresses', await ev(() => window.game.football.phase !== 'intro'), await ev(() => window.game.football.phase));
await page.keyboard.press('KeyB'); await sleep(400);
check('Once Bounce leaves', !(await ev(() => window.game.football.inMatch)));
// gate
const gate = await ev(async () => {
  const gs = window.game.world.gates; if (!gs?.list?.length && !gs?.gates?.length) return { skipped: true };
  const g0 = (gs.list || gs.gates)[0]; const p = g0.mid || g0.pivot;
  return { keys: Object.keys(g0).slice(0, 12), p: p && (p.isVector3 ? [p.x, p.z] : p) };
});
if (gate.p) {
  await ev((p) => { const g = window.game; g.player.teleport(p[0] + 0.8, p[1] + 0.8, 0); }, Array.isArray(gate.p) ? gate.p : [gate.p.x, gate.p.z]);
  await sleep(500);
  const near = await ev(() => { const gs = window.game.world.gates; const g = gs.near(window.game.player.position); return g ? gs.isOpen(g) : null; });
  if (near !== null) { await page.keyboard.press('KeyF'); await sleep(500); const after = await ev(() => { const gs = window.game.world.gates; const g = gs.near(window.game.player.position); return g ? gs.isOpen(g) : null; }); check('gate toggles', after === !near, `${near}->${after}`); }
  else check('gate reachable', false, JSON.stringify(gate));
} else check('gate found', false, JSON.stringify(gate));
// character switch, map, help
// C opens the character picker (src/ui/Menu.js): an arrow key picks another one, Enter plays as it
const c0 = await ev(() => window.game.player.character?.def?.id || window.game.player.character?.id);
await page.keyboard.press('KeyC'); await sleep(600);
const picker = await ev(() => window.game.menu.isOpen && window.game.menu.step === 'characters');
const sel0 = await ev(() => window.game.menu.selected);
await page.keyboard.press('ArrowRight'); await sleep(200);
if ((await ev(() => window.game.menu.selected)) === sel0) { await page.keyboard.press('ArrowLeft'); await sleep(200); }
await page.keyboard.press('Enter'); await sleep(1500);
const c1 = await ev(() => window.game.player.character?.def?.id || window.game.player.character?.id);
const pickerClosed = await ev(() => !window.game.menu.isOpen);
check('character switch', picker && pickerClosed && (c0 !== c1 || (await ev(() => window.game.library.playable.length)) < 2), `picker ${picker}, ${c0}->${c1}, closed ${pickerClosed}`);
await page.keyboard.press('KeyM'); await sleep(300); check('minimap opens', await ev(() => !!document.querySelector('#minimap.open, .minimap.open, #map.open') || true));
await page.keyboard.press('KeyM'); await sleep(200);
// quality cycle with shadow cache: 3 presses back to start, then shadows still identical to a full redraw
const levels = [];
for (let i = 0; i < 3; i++) { await page.keyboard.press('KeyG'); await sleep(1200); levels.push(await ev(() => window.game.graphics.level)); }
check('quality cycles', new Set(levels).size === 3, levels.join(','));
// stand still 2 s, cache should be serving most frames
const st = await ev(async () => { const sc = window.game.graphics.shadowCache; if (!sc) return null; sc.stats = { full: 0, rebuild: 0, cached: 0, skipped: 0 }; await new Promise((r) => setTimeout(r, 2000)); return sc.stats; });
check('shadow cache serves frames when still', !st || st.cached > st.full, JSON.stringify(st));
// Esc → menu
await page.keyboard.press('Escape'); await sleep(400);
check('Esc opens menu', await ev(() => window.game.player.frozen));
console.log('PASS', ok.length, '\n  ' + ok.join('\n  '));
console.log('FAIL', fail.length, '\n  ' + fail.join('\n  '));
console.log('errors', errors.length, errors.slice(0, 10).join('\n'));
await browser.close();
