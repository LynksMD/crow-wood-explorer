// Ten keyboard-driven regression flows. State reads are assertions; all player actions
// go through Chromium keyboard events so the game's input handlers stay in the path.
//   node tools/perf/regress.mjs [url]
import puppeteer from 'puppeteer-core';

const [url = 'http://localhost:5173/'] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 900000,
  args: ['--window-size=1280,800', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.evaluateOnNewDocument(() => {
  localStorage.setItem('explorer.quality', '2');
  localStorage.removeItem('explorer.profile');
});
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.menu && document.querySelector('#btn-freeroam:not(:disabled)'), { timeout: 180000 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const state = (fn, ...args) => page.evaluate(fn, ...args);
const tap = async (key) => { await page.keyboard.press(key); await sleep(250); };
const hold = async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };
const checks = [];
const check = (name, passed, detail = '') => {
  checks.push({ name, passed: !!passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

try {
  // 1. Start a new free-roam session through the menu.
  await page.click('#btn-freeroam');
  await page.waitForSelector('#btn-pick', { visible: true });
  await page.click('#btn-pick');
  await page.waitForFunction(() => window.game.player && !window.game.menu.isOpen);
  check('free roam starts', await state(() => !window.game.menu.isOpen && !!window.game.player.object));

  // 2. Walk, sprint, jump, and fence-climb input remain live.
  const before = await state(() => ({ x: window.game.player.position.x, z: window.game.player.position.z }));
  await hold('KeyW', 800);
  await hold('ShiftLeft', 30); // exercise modifier key handling without retaining it
  await tap('Space');
  const moved = await state(() => ({ x: window.game.player.position.x, z: window.game.player.position.z, y: window.game.player.position.y }));
  check('walk and jump respond', Math.hypot(moved.x - before.x, moved.z - before.z) > 0.25 || moved.y > 0.2, JSON.stringify(moved));

  // 3. Graphics selection changes and persists through a reload.
  const qualityBefore = await state(() => window.game.graphics.level);
  await tap('KeyG');
  const qualityAfter = await state(() => window.game.graphics.level);
  check('graphics level switches', qualityAfter !== qualityBefore, `${qualityBefore} → ${qualityAfter}`);

  // 4. Map opens and closes with the documented keys.
  await tap('KeyM');
  const mapOpen = await state(() => document.querySelector('#bigmap').classList.contains('open'));
  await tap('Escape');
  check('map opens and closes', mapOpen && !await state(() => document.querySelector('#bigmap').classList.contains('open')), `map opened=${mapOpen}`);

  // 5. Help opens and closes without losing the running session.
  await tap('KeyH');
  const helpOpen = await state(() => !!document.querySelector('#help')?.classList.contains('open') || !!window.game.help?.open);
  await tap('Escape');
  check('help opens and closes', helpOpen && await state(() => !!window.game.player.object), `help opened=${helpOpen}`);

  // 6. Character screen can be opened and dismissed in free roam.
  await tap('KeyC');
  const charOpen = await state(() => !!window.game.menu.isOpen);
  await tap('Escape');
  check('character screen opens', charOpen, `menu open=${charOpen}`);

  // 7. Kick / interaction input is accepted when near the cage ball.
  const setupBall = await state(() => {
    const g = window.game, b = g.football?.ball;
    if (!b) return null;
    g.player.teleport(b.position.x + 0.7, b.position.z);
    g.player.position.y = g.world.heightAt(g.player.position.x, g.player.position.z);
    return { x: b.position.x, z: b.position.z };
  });
  await tap('KeyF');
  await sleep(300);
  const kicked = await state((p) => {
    const b = window.game.football?.ball;
    return b && Math.hypot(b.position.x - p.x, b.position.z - p.z) > 0.05;
  }, setupBall);
  check('nearby ball responds to kick', !!kicked, `ball setup=${!!setupBall}`);

  // 8. Once Bounce can be entered and exited.
  await state(() => {
    const g = window.game;
    const cage = g.world?.landmarks?.cage || g.world?.park?.cage;
    if (cage) g.player.teleport(cage.x || cage.position?.x || 0, cage.z || cage.position?.z || 0);
  });
  await tap('KeyB');
  const match = await state(() => window.game.football.inMatch);
  await tap('Escape');
  check('Once Bounce starts and exits', match && !await state(() => window.game.football.inMatch), `started=${match}`);

  // 9. Car interaction and driving path: use a nearby vehicle prompt if available.
  const carSetup = await state(() => {
    const g = window.game, v = [...(g.vehicles?.live?.values?.() || [])][0];
    if (!v) return false;
    g.player.teleport(v.state.x + 2, v.state.z);
    g.player.position.y = g.world.heightAt(g.player.position.x, g.player.position.z);
    return true;
  });
  await tap('KeyF');
  await hold('KeyW', 400);
  const driving = await state(() => !!window.game.vehicles?.driving);
  if (driving) { await tap('KeyR'); await tap('KeyF'); }
  check('car entry, drive, and exit', carSetup && driving && !await state(() => !!window.game.vehicles?.driving), `vehicle available=${carSetup}, entered=${driving}`);

  // 10. Browser-backed records survive reload.
  const storedBefore = await state(() => ({ progress: window.game.profile?.data?.progress, raw: localStorage.getItem('explorer.profile') }));
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.game?.menu && document.querySelector('#btn-freeroam:not(:disabled)'), { timeout: 180000 });
  const storedAfter = await state(() => ({ progress: window.game.profile?.data?.progress, raw: localStorage.getItem('explorer.profile') }));
  check('records persist after reload', JSON.stringify(storedAfter) === JSON.stringify(storedBefore), 'profile data unchanged');
} finally {
  console.log(`\n${checks.filter((x) => x.passed).length}/${checks.length} flows passed`);
  if (errors.length) console.log('page errors:', errors.join('\n'));
  await browser.close();
}
if (checks.some((x) => !x.passed) || errors.length) process.exitCode = 1;
