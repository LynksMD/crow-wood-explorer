// Where does a frame's time go? For each view: the frame interval and the main-thread time of the
// frame callback (game update + WebGL command submission), then the same at a tiny render size.
// If the interval is much longer than the main-thread time, the frame waits on the GPU; if it
// barely drops at the tiny size, the cost isn't per-pixel (geometry, draw calls, shadow map).
//   usage: node profile.mjs <quality> <url> [views=spawn,park,skate,street] [windowMs=3000]
import puppeteer from 'puppeteer-core';

const [quality = 'high', url = 'http://localhost:5191/', viewsArg = 'spawn,park,skate,street', winArg = '3000'] = process.argv.slice(2);
const VIEWS = { spawn: [69.7, -27.8, 0.6], park: [30, -10, 1.57], skate: [-40, -40, 2.3], street: [60, 40, 0] };
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 900000,
  args: ['--window-size=1440,900', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0');
  // time every animation-frame callback on the main thread
  const raf = window.requestAnimationFrame.bind(window);
  window.__cpu = [];
  window.requestAnimationFrame = (cb) => raf((t) => { const s = performance.now(); cb(t); window.__cpu.push(performance.now() - s); });
}, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 100 });
await page.evaluate(() => window.game.startFreeRoam());

const measure = (ms) => page.evaluate((ms) => new Promise((res) => {
  const t = []; let last = performance.now(); const t0 = last; let n = 0;
  window.__cpu.length = 0;
  const tick = () => { const now = performance.now(); if (n++ > 5) t.push(now - last); last = now; if (now - t0 < ms) requestAnimationFrame(tick); else res({ t, cpu: window.__cpu.slice(6) }); };
  requestAnimationFrame(tick);
}), ms);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const fmt = ({ t, cpu }) => `frame p50 ${pct(t, 0.5).toFixed(1)} p90 ${pct(t, 0.9).toFixed(1)} ms | main-thread p50 ${pct(cpu, 0.5).toFixed(1)} p90 ${pct(cpu, 0.9).toFixed(1)} ms`;
const WIN = +winArg;

for (const name of viewsArg.split(',')) {
  const v = VIEWS[name];
  await page.evaluate((v) => { const g = window.game; g.player.teleport(v[0], v[1], v[2]); g.follow.reset(g.player); }, v);
  await measure(1500);
  const full = await measure(WIN);
  const st = await page.evaluate(() => window.game.graphics.stats());
  await page.evaluate(() => { const g = window.game; g.renderer.setPixelRatio(0.25); g.graphics.composer.setSize(innerWidth, innerHeight); });
  await measure(800);
  const tiny = await measure(WIN);
  await page.evaluate(() => { const g = window.game; g.graphics.apply(); });
  await measure(800);
  const again = await measure(WIN);
  console.log(`${quality} ${name}: ${st.width}x${st.height}, ${st.calls} draws, ${(st.triangles / 1e6).toFixed(2)}M tris`);
  console.log(`  full size : ${fmt(full)}`);
  console.log(`  ×0.25 size: ${fmt(tiny)}`);
  console.log(`  full again: ${fmt(again)}`);
}
await browser.close();
