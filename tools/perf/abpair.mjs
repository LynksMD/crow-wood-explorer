// Paired A/B of two builds on the same views: both load in one headless Chrome (real GPU, 2×,
// dynamic resolution off, frame rate uncapped), and only the tab in front renders. The tabs take
// turns in short windows (A B B A …), so heat and background load hit both builds alike, unlike
// whole runs one after the other, which the fanless Air's throttling skews by 30–50%.
//   usage: node abpair.mjs <urlA> <urlB> [quality=high] [rounds=6] [views=park,spawn,skate,street]
//   WIN=1500 window length (ms); W=1440 H=900 viewport; RAIN=1 a full shower in both.
import puppeteer from 'puppeteer-core';

const [urlA, urlB, quality = 'high', roundsArg = '6', viewsArg = 'park,spawn,skate,street'] = process.argv.slice(2);
const VIEWS = { spawn: [69.7, -27.8, 0.6], park: [30, -10, 1.57], skate: [-40, -40, 2.3], street: [60, 40, 0] };
const views = viewsArg.split(',');
const WIN = +(process.env.WIN || 1500), W = +(process.env.W || 1440), H = +(process.env.H || 900);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 900000,
  args: [`--window-size=${W},${H}`, '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const open = async (url) => {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => console.log('[pageerror]', url, e.message));
  await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 200 });
  await page.evaluate((rain) => {
    const g = window.game; g.startFreeRoam();
    if (rain) { const w = g.weather; w.setMode('rain'); w._rain = 0.85; w._wet = 1; w._overcast = 1; }
  }, !!process.env.RAIN);
  return page;
};
const pages = { A: await open(urlA), B: await open(urlB) };
const measure = (page, view, ms) => page.evaluate((v, ms) => new Promise((res) => {
  const g = window.game;
  if (v) { g.player.teleport(v[0], v[1], v[2]); g.follow.reset(g.player); }
  const t = []; let last = performance.now(); const t0 = last; let n = 0;
  const tick = () => { const now = performance.now(); if (n++ > 6) t.push(now - last); last = now; if (now - t0 < ms) requestAnimationFrame(tick); else res(t); };
  requestAnimationFrame(tick);
}), VIEWS[view], ms);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length * p)]; };
const res = Object.fromEntries(views.map((v) => [v, { A: [], B: [] }]));
// warm both on every view (first visits upload and compile)
for (const k of ['A', 'B']) { await pages[k].bringToFront(); for (const v of views) await measure(pages[k], v, 1200); }
for (let r = 0; r < +roundsArg; r++) {
  const order = r % 2 ? ['B', 'A'] : ['A', 'B'];
  for (const v of views) {
    for (const k of order) {
      await pages[k].bringToFront();
      await measure(pages[k], v, 400); // settle after the switch
      res[v][k].push(pct(await measure(pages[k], v, WIN), 0.5));
    }
  }
}
const med = (a) => pct(a, 0.5);
console.log(`${quality}, ${W}x${H} @2x${process.env.RAIN ? ', rain' : ''}: median frame ms per window (A = ${urlA}, B = ${urlB})`);
for (const v of views) {
  const { A, B } = res[v];
  const ratios = A.map((a, i) => B[i] / a);
  console.log(`  ${v.padEnd(7)} A ${med(A).toFixed(2)}  B ${med(B).toFixed(2)}  B/A ${(med(ratios) * 100).toFixed(1)}%  [${ratios.map((x) => (x * 100).toFixed(0)).join(' ')}]`);
}
await browser.close();
