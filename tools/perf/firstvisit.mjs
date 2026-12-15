// First visit to each area in a fresh page: worst frame in the 2 s after arriving (all frames kept).
import puppeteer from 'puppeteer-core';
const [quality = 'high', url = 'http://localhost:5191/'] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1440,900', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const r = await page.evaluate(async () => {
  const g = window.game; const out = {};
  // frame times measured by the game loop itself (perf overlay's realDt), so nothing is dropped
  const times = []; const orig = g.perf.update.bind(g.perf); g.perf.update = (dt) => { times.push(dt * 1000); return orig(dt); };
  await new Promise((res) => setTimeout(res, 1500));
  g.startFreeRoam();
  for (const [name, x, z, yaw] of [['spawn', 69.7, -27.8, 0.6], ['park-centre', 30, -10, 1.57], ['skate', -40, -40, 2.3], ['barnes-rd', 60, 40, 0], ['cage', -10, 10, 0], ['far-west', -150, 0, -1.5], ['far-north', 0, -180, 3.1]]) {
    g.player.teleport(x, z, yaw); g.follow.reset?.(g.player); g.follow.yaw = yaw;
    times.length = 0;
    await new Promise((res) => setTimeout(res, 2000));
    const s = [...times].sort((a, b) => b - a);
    out[name] = { worst: +s[0].toFixed(0), second: +(s[1] || 0).toFixed(0), over100: s.filter((t) => t > 100).length };
  }
  return out;
});
console.log(JSON.stringify(r));
await browser.close();
