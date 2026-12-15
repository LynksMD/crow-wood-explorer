// Fixed-view screenshots for before/after look comparisons (HUD hidden, same camera every run).
//   usage: node shots.mjs <url> <quality> <outDir> [prefix=] [views=all]
// Views are third-person play views plus an overview and a view into the sun.
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const [url = 'http://localhost:5191/', quality = 'high', outDir = '.', prefix = '', only = ''] = process.argv.slice(2);
// [name, x, z, yaw, pitch, distance]
const VIEWS = [
  ['spawn', 69.7, -27.8, 0.6, 0.3, 7.5],
  ['park-west', 30, -10, 1.57, 0.22, 8],
  ['into-sun', 10, -40, 2.36, 0.1, 6.5],
  ['skate-bongs', -32, -36, 2.0, 0.28, 9],
  ['street', 149, 60, 0.9, 0.3, 9],
  ['overview', 20, -20, -0.5, 0.75, 55],
].filter((v) => !only || only.split(',').includes(v[0]));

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
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality); // full render size, no dynamic resolution
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 100 });
await page.evaluate(() => {
  window.game.startFreeRoam();
  const s = document.createElement('style');
  s.textContent = 'body > *:not(#app) { display: none !important; }';
  document.head.appendChild(s);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const [name, x, z, yaw, pitch, dist] of VIEWS) {
  await page.evaluate((x, z, yaw, pitch, dist) => {
    const g = window.game, f = g.follow;
    g.player.teleport(x, z, yaw);
    f.reset(g.player);
    f.yaw = f.goalYaw = yaw; f.pitch = f.goalPitch = pitch;
    f.distance = f.zoomGoal = f.currentDistance = dist;
    f.idleLook = -1e9; // never swing back behind the player
  }, x, z, yaw, pitch, dist);
  await sleep(2500);
  const file = `${outDir}/${prefix}${name}.png`;
  await page.screenshot({ path: file });
  console.log(file);
}
await browser.close();
