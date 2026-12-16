// Close-up screenshots of people for look comparisons: each playable character face-on and
// three-quarter, plus the nearest pavement walkers (HUD hidden, no dynamic resolution).
//   usage: node peopleshots.mjs <url> <quality> <outDir> [prefix=] [characters=all]
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const [url = 'http://localhost:5191/', quality = 'high', outDir = '.', prefix = '', only = ''] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 900000,
  args: ['--window-size=1440,900', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 100 });
await page.evaluate(() => {
  window.game.startFreeRoam();
  const s = document.createElement('style');
  s.textContent = 'body > *:not(#app) { display: none !important; }';
  document.head.appendChild(s);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = (x, z, facing, yaw, pitch, dist) => page.evaluate((x, z, facing, yaw, pitch, dist) => {
  const g = window.game, f = g.follow;
  g.player.teleport(x, z, facing);
  f.reset(g.player);
  f.yaw = f.goalYaw = yaw; f.pitch = f.goalPitch = pitch;
  f.distance = f.zoomGoal = f.currentDistance = dist;
  f.idleLook = -1e9;
}, x, z, facing, yaw, pitch, dist);

const ids = await page.evaluate(() => window.game.library.defs.map((c) => c.id));
for (const id of ids.filter((i) => !only || only.split(',').includes(i))) {
  await page.evaluate((id) => window.game.useCharacter(id), id);
  await sleep(1500);
  // spot on the pavilion apron in the low sun; the camera in front of them (facing + π), then three-quarter
  for (const [tag, dy] of [['front', Math.PI], ['quarter', Math.PI * 0.7]]) {
    await view(60, -28, 0.6, 0.6 + dy, 0.08, 2.6);
    await sleep(1200);
    const file = `${outDir}/${prefix}char-${id}-${tag}.png`;
    await page.screenshot({ path: file });
    console.log(file);
  }
}
// walkers: the three nearest, each from 3 m (your own character hidden), side-on as they pass
await page.evaluate(() => { window.game.player.object.visible = false; });
for (let k = 0; k < 3; k++) {
  const ok = await page.evaluate((k) => {
    const g = window.game, W = (g.life?.walkers?.walkers || []).filter((w) => w.mode === 'walk' || w.mode === 'pause');
    if (!W.length) return false;
    const p = g.player.position;
    W.sort((a, b) => Math.hypot(a.x - 60, a.z + 28) - Math.hypot(b.x - 60, b.z + 28));
    const w = W[Math.min(k, W.length - 1)];
    // stand beside their path, looking at them three-quarter on
    const side = w.yaw + Math.PI * 0.35;
    const x = w.x - Math.sin(side) * 2.2, z = w.z - Math.cos(side) * 2.2;
    g.player.teleport(x, z, 0);
    const f = g.follow; f.reset(g.player);
    f.yaw = f.goalYaw = Math.atan2(x - w.x, z - w.z); f.pitch = f.goalPitch = 0.05;
    f.distance = f.zoomGoal = f.currentDistance = 1.2; f.idleLook = -1e9;
    return true;
  }, k);
  if (!ok) break;
  await sleep(250);
  const file = `${outDir}/${prefix}walker-${k}.png`;
  await page.screenshot({ path: file });
  console.log(file);
}
await browser.close();
