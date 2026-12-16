// Story Mode, "Ball on the Roof" (src/game/story): start it from the menu, talk to Lano, climb the
// pavilion's drainpipe with real A/D presses, grab the ball, jump down, hand it in; then a second
// go where Barry the keeper sees you, the PCSOs come and catch you; then Free Roam, where the pipe
// still works and the mission doesn't show. Real key presses in headless Chrome.
// Usage: node storytest.mjs [url] [quality] [screenshot dir]
// Story Mode is off in a normal build (src/game/story/enabled.js): test the dev server, or a build
// made with VITE_STORY=1 npx vite build.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [url = 'http://localhost:5251/', quality = 'low', shots = ''] = process.argv.slice(2);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', timeout: 300000, protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0');
  localStorage.removeItem('explorer.save'); // (the story's progress is in the save now: src/account/SaveStore.js)
}, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 900000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tap = async (k, ms = 60) => { await page.keyboard.down(k); await sleep(ms); await page.keyboard.up(k); };
const prompt = () => ev(() => document.getElementById('prompt').textContent);
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const frames = (n = 6) => ev((n) => new Promise((res) => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const state = () => ev(() => { const g = window.game, p = g.player.position; return { step: g.story.step, roof: g.pavilion.state, heat: g.pcsos.sim.state, y: +p.y.toFixed(2), carrying: g.story.carrying, active: g.story.active }; });
// hand over hand, driven from inside the page as real key events (the same path as the keyboard),
// paced on the game's own clock: the next hand once 0.28 s of game time has passed since the last
// pull. (Driving each pull over the DevTools connection lags by seconds on a busy machine while
// the grip keeps draining, which tests the machine, not the climb.)
const climbUp = async (shotAt = -1) => {
  const climbing = ev((shotAt) => new Promise((res) => {
    const g = window.game, key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code }));
    let i = 0, down = null;
    window.__climbShot = false;
    const step = () => {
      const pv = g.pavilion, c = pv.game;
      if (pv.state !== 'pipe' || !c) { if (down) key('keyup', down); return res(); }
      // let go once the game has taken the pull (or slipped), so the next push counts as a new one
      if (down && (c.sinceGrab < 0.1 || c.stun > 0)) { key('keyup', down); down = null; if (i - 1 === shotAt) window.__climbShot = true; }
      else if (!down && c.sinceGrab > 0.28 && c.stun === 0) { down = i++ % 2 ? 'KeyD' : 'KeyA'; key('keydown', down); }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), shotAt);
  if (shotAt >= 0) { await waitFor(() => window.__climbShot || window.game.pavilion.state !== 'pipe', 60); await shot('03-climbing'); }
  await climbing;
  return ev(() => window.game.pavilion.lastClimb);
};
const waitFor = async (f, secs, arg) => { const t0 = Date.now(); while (Date.now() - t0 < secs * 1000) { if (await ev(f, arg)) return true; await sleep(100); } return false; };

// --- Story Mode from the menu
check('Story Mode button is enabled', await ev(() => !document.getElementById('btn-story').disabled && document.getElementById('btn-story').getAttribute('aria-disabled') !== 'true'));
await page.click('#btn-story');
await page.waitForSelector('#btn-pick', { visible: true });
check('character screen says Story Mode', /Story Mode/.test(await ev(() => document.getElementById('chars-mode').textContent)));
await page.click('#btn-pick');
await sleep(800);
await frames(10);
let s = await state();
check('story is running', s.active && s.step === 'talk', JSON.stringify(s));
check('mission panel shows', await ev(() => !document.getElementById('mission').hidden && /Ball on the Roof/.test(document.getElementById('mission').textContent)));
check('Lano\'s guide is off in Story Mode', await ev(() => document.getElementById('guide').hidden));
await shot('01-start');

// keep the first go quiet: nobody walking about, Barry stood far off looking away
await ev(() => {
  const g = window.game;
  g.life.enabled = false; g.life.walkers.walkers.length = 0;
  const k = g.story.kw, far = g.pavilion.at(-60, 30);
  Object.assign(k, { x: far.x, z: far.z, wait: 9999, baseYaw: Math.PI, look: 0 });
});

// --- talk to Lano
const toLano = () => ev(() => {
  const g = window.game, l = g.lano || g.npcs[0], q = l.object.position;
  l.wander = 0; l.target = null;
  g.player.teleport(q.x + 1.6, q.z, Math.PI / 2);
  g.follow.reset(g.player);
});
await ev(() => { window.game.lano = window.game.npcs.find((n) => n.def.character === 'friend'); });
await toLano();
await frames(8);
check('prompt to talk to Lano', /F talk to Lano/.test(await prompt()), JSON.stringify(await prompt()));
for (let i = 0; i < 3; i++) { await tap('KeyF'); await frames(4); }
s = await state();
check('after Lano\'s three lines: climb', s.step === 'climb', JSON.stringify(s));
check('Lano mentions the drainpipe and Barry', /drainpipe|Barry|PCSOs/.test(await ev(() => document.getElementById('speech').textContent)));

// --- the drainpipe
const toPipe = () => ev(() => {
  const g = window.game, f = g.pavilion.foot;
  g.player.teleport(f.x, f.z, g.pavilion.wallYaw);
  g.player.position.set(f.x, g.world.heightAt(f.x, f.z), f.z); // (exactly at the foot)
  g.follow.reset(g.player);
});
await toPipe();
await frames(8);
check('prompt at the foot of the pipe', /F climb the drainpipe/.test(await prompt()), JSON.stringify(await prompt()));
await shot('02-pipe-foot');
await tap('KeyF');
await frames(3);
s = await state();
check('F starts the climb', s.roof === 'pipe', JSON.stringify(s));
check('grip meter shows', await ev(() => !document.getElementById('climb-meter').hidden));
// hand over hand, steadily
console.log('climb:', JSON.stringify(await climbUp(5)));
await frames(4);
s = await state();
check('on the roof', s.roof === 'roof' && s.y > 3.3, JSON.stringify(s));
check('mission moves on to the ball', s.step === 'grab', JSON.stringify(s));
check('nobody noticed (quiet run)', s.heat === 'calm', JSON.stringify(s));

// walk on the roof: it holds you up, and its edges stop you
await ev(() => { const g = window.game; g.follow.yaw = g.pavilion.wallYaw + Math.PI; });
await page.keyboard.down('KeyW'); await sleep(1200); await page.keyboard.up('KeyW');
await frames(4);
const onRoof = await ev(() => { const g = window.game, p = g.player.position; const [lx, lz] = g.pavilion.local(p.x, p.z); return { y: +p.y.toFixed(2), lx: +lx.toFixed(2), lz: +lz.toFixed(2), surf: !!g.player.surface }; });
check('walking about on the roof', onRoof.surf && onRoof.y > 3.3 && onRoof.lz > -7 && onRoof.lz < 3, JSON.stringify(onRoof));
await shot('04-on-roof');

// over to the ball (set down next to it: the walk there isn't what's being tested)
await ev(() => { const g = window.game, b = g.story.ball.position; g.player.position.set(b.x - 0.9, g.pavilion.surface.heightAt(b.x - 0.9, b.z), b.z); g.follow.reset(g.player); });
await frames(6);
check('prompt to grab the ball', /F grab the ball/.test(await prompt()), JSON.stringify(await prompt()));
await tap('KeyF');
await frames(4);
s = await state();
check('carrying the ball', s.carrying && s.step === 'return', JSON.stringify(s));
await shot('05-got-ball');

// jump off the front edge of the café roof
await ev(() => { const g = window.game, p = g.pavilion.at(10.6, 2.5); g.player.position.set(p.x, 3.62, p.z); });
await frames(4);
check('Space to jump down at the edge', /Space.*jump down/.test(await prompt()), JSON.stringify(await prompt()));
await tap('Space');
await sleep(1200);
await frames(4);
s = await state();
check('down on the ground', s.roof === 'ground' && s.y < 1, JSON.stringify(s));
const free = await ev(() => { const g = window.game, p = g.player.position; return !g.world.collision.insideBuilding(p.x, p.z); });
check('landed outside the building', free);

// hand it in
await toLano();
await frames(6);
check('prompt to give Lano his ball', /F give Lano his ball/.test(await prompt()), JSON.stringify(await prompt()));
await tap('KeyF');
await frames(6);
s = await state();
check('mission complete', s.step === 'done', JSON.stringify(s));
check('banner says so', /Mission complete/.test(await ev(() => document.getElementById('ob-banner').textContent)));
const saved = await ev(() => JSON.parse(localStorage.getItem('explorer.save'))?.story);
check('progress saved, done unseen', saved?.missions?.['roof-ball']?.done === 1 && saved.missions['roof-ball'].clean === true, JSON.stringify(saved));
await shot('06-complete');

// --- go again: this time Barry's watching
await sleep(400);
await tap('KeyF');
await frames(4);
s = await state();
check('go again from Lano', s.step === 'climb', JSON.stringify(s));
await ev(() => {
  const g = window.game, k = g.story.kw, f = g.pavilion.foot, spot = g.pavilion.at(2.2, -18);
  Object.assign(k, { x: spot.x, z: spot.z, wait: 9999, look: 0 });
  k.baseYaw = Math.atan2(-(f.x - spot.x), -(f.z - spot.z)); // looking straight at the pipe
});
await toPipe();
await frames(4);
await tap('KeyF');
console.log('climb:', JSON.stringify(await climbUp()));
check('Barry gets suspicious', await waitFor(() => window.game.pcsos.sim.state !== 'calm' || window.game.pcsos.sim.suspicion > 0.4, 10));
await shot('07-spotted');
check('Barry rings the PCSOs', await waitFor(() => window.game.pcsos.sim.state === 'called' || window.game.pcsos.sim.state === 'chase', 12));
const navMs = await ev(() => { const g = window.game, N = g.pcsos.nav.constructor, t0 = performance.now(); new N(g.world.collision, g.pavilion.ax, g.pavilion.az, { half: 90 }).build(); return Math.round(performance.now() - t0); });
check('the PCSOs\' route grid builds quickly', navMs < 400, `${navMs} ms`);
const pathMs = await ev(() => { const g = window.game, n = g.pcsos.nav, a = g.pavilion.at(-40, 40), b = g.pavilion.at(30, -30), t0 = performance.now(); for (let i = 0; i < 10; i++) n.path(a.x, a.z, b.x, b.z); return +((performance.now() - t0) / 10).toFixed(2); });
check('a route across the park plans quickly', pathMs < 15, `${pathMs} ms`);
check('heat strip shows', await ev(() => !document.getElementById('heat').hidden), await ev(() => document.getElementById('heat').textContent));
check('the PCSOs arrive', await waitFor(() => window.game.pcsos.sim.state === 'chase' && window.game.pcsos.chars.every((c) => c.object.visible), 12));
// they can't get you on the roof; they come and wait below (game time runs slow headless: wait on them, not the clock)
const came = await waitFor(() => { const g = window.game, p = g.player.position; return g.pcsos.sim.officers.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 14); }, 90);
check('the PCSOs run round to the pavilion', came);
await sleep(1500);
s = await state();
check('not caught while on the roof', s.heat === 'chase' && (s.roof === 'roof' || s.roof === 'pipe'), JSON.stringify(s));
const cops = await ev(() => { const g = window.game, p = g.player.position; return g.pcsos.sim.officers.map((o) => ({ mode: o.mode, d: +Math.hypot(o.x - p.x, o.z - p.z).toFixed(1) })); });
check('they wait below, shouting', cops.some((o) => o.d < 16 && o.mode === 'chase'), JSON.stringify(cops));
await ev(() => { const g = window.game, o = g.pcsos.sim.officers[0]; g.follow.yaw = Math.atan2(g.player.position.x - o.x, g.player.position.z - o.z); });
await frames(6);
await shot('08-pcsos-below');
// down off the roof right in front of them, and stand still: caught
await ev(() => { const g = window.game; g.pavilion.reset(); const o = g.pcsos.sim.officers[0]; g.player.teleport(o.x + 4, o.z + 1); });
check('caught', await waitFor(() => /Caught/.test(document.getElementById('ob-banner').textContent) && document.getElementById('ob-banner').classList.contains('show'), 10));
await frames(4);
await shot('09-caught');
s = await state();
check('mission back to the climb, ball back on the roof', s.step === 'climb' && !s.carrying, JSON.stringify(s));
check('held while they have a word', await ev(() => window.game.player.frozen));
check('let go after', await waitFor(() => !window.game.player.frozen, 6));

// --- Free Roam: the mission goes, the pipe stays
await ev(() => window.game.openMenu());
await sleep(300);
await page.click('#btn-freeroam');
await page.waitForSelector('#btn-pick', { visible: true });
await page.click('#btn-pick');
await sleep(600);
await frames(6);
s = await state();
check('Free Roam: story stopped', !s.active && await ev(() => document.getElementById('mission').hidden), JSON.stringify(s));
check('Free Roam: Barry and the ball are gone', await ev(() => !window.game.story.keeper.object.visible && !window.game.story.ball.visible));
await toPipe();
await frames(6);
check('Free Roam: the drainpipe still climbs', /F climb the drainpipe/.test(await prompt()), JSON.stringify(await prompt()));
// a slip: the same hand twice
await tap('KeyF');
await frames(2);
await tap('KeyA'); await sleep(250); await tap('KeyA');
await frames(3);
check('the same hand twice slips', await ev(() => window.game.pavilion.game?.slips === 1));
await tap('KeyS', 3000);
await frames(4);
s = await state();
check('S climbs back down to the ground', s.roof === 'ground', JSON.stringify(s));

console.log(`\n${ok.length} ok, ${fail.length} failed`);
if (errors.length) console.log('page errors:\n' + [...new Set(errors)].slice(0, 20).join('\n'));
check('no page errors', !errors.filter((e) => !/favicon|404|Failed to load resource/.test(e)).length);
await browser.close();
process.exit(fail.length ? 1 : 0);
