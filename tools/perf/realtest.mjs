// The player's view of the frame rate: a normal, visible Chrome window on this machine's screen
// (vsync on, the display's own pixel ratio, dynamic resolution on as shipped), not headless.
// Lets the resolution governor settle, then measures standing views and the walking route.
//   usage: node realtest.mjs <quality> <url> [settleSeconds=25] [width=1470] [height=920]
//   FULL=1 node realtest.mjs ... opens it fullscreen instead (the whole display, as a player would).
// It opens a window on the screen for about 1.5 minutes; don't cover it (macOS throttles
// occluded windows).
import puppeteer from 'puppeteer-core';

const [quality = 'high', url = 'http://localhost:5191/', settleArg = '25', wArg = '1470', hArg = '920'] = process.argv.slice(2);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: false, defaultViewport: null, protocolTimeout: 900000,
  args: [process.env.FULL ? '--start-fullscreen' : `--window-size=${wArg},${hArg}`, '--window-position=0,0', '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check'],
});
const [page] = await browser.pages();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q);
  localStorage.removeItem('explorer.drs'); // as shipped
}, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 200 });
const info = await page.evaluate(() => { window.game.startFreeRoam(); return { dpr: devicePixelRatio, w: innerWidth, h: innerHeight, sh: screen.height }; });
console.log(`window ${info.w}x${info.h} css px at ${info.dpr}x`);
if (process.env.FULL && info.h < info.sh * 0.85) console.log('WARNING: not fullscreen (macOS sometimes ignores --start-fullscreen); run it again');

// sample the governor's scale every second
await page.evaluate(() => { window.__scales = []; setInterval(() => { const g = window.game; window.__scales.push(+(g.graphics.renderScale?.() ?? g.renderer.getPixelRatio()).toFixed(3)); }, 1000); });
const VIEWS = [['park', 30, -10, 1.57], ['spawn', 69.7, -27.8, 0.6], ['street', 60, 40, 0], ['skate', -40, -40, 2.3]];
const stand = (v, ms) => page.evaluate(([name, x, z, yaw], ms) => new Promise((res) => {
  const g = window.game; g.player.teleport(x, z, yaw); g.follow.reset(g.player);
  const t = [], v = []; let last = performance.now(), lastTs = 0; const t0 = last; let n = 0;
  const tick = (ts) => { const now = performance.now(); if (n++ > 10) { t.push(now - last); v.push(ts - lastTs); } last = now; lastTs = ts; if (now - t0 < ms) requestAnimationFrame(tick); else res({ t, v }); };
  requestAnimationFrame(tick);
}), v, ms);
const walk = (ms) => page.evaluate((ms) => new Promise((res) => {
  const g = window.game;
  const route = [[69.7, -27.8], [40, -30], [0, -30], [-30, -10], [-20, 20], [30, 25], [60, 10], [69.7, -27.8]];
  g.player.teleport(route[0][0], route[0][1]);
  const times = [], v = []; let last = performance.now(), lastTs = 0; const t0 = last; let seg = 0, t = 0;
  const tick = (ts) => {
    const n = performance.now(), dt = (n - last) / 1000; times.push(n - last); v.push(ts - lastTs); last = n; lastTs = ts;
    const [ax, az] = route[seg], [bx, bz] = route[seg + 1]; const L = Math.hypot(bx - ax, bz - az);
    t += (5.5 * dt) / L; if (t >= 1) { t = 0; seg = (seg + 1) % (route.length - 1); }
    const p = g.player.position; p.x = ax + (bx - ax) * t; p.z = az + (bz - az) * t;
    g.follow.yaw = Math.atan2(-(bx - ax), -(bz - az));
    if (n - t0 < ms) requestAnimationFrame(tick); else res({ t: times.slice(10), v: v.slice(10) });
  };
  requestAnimationFrame(tick);
}), ms);
const sum = ({ t, v }) => {
  const s = [...t].sort((a, b) => a - b), total = t.reduce((a, b) => a + b, 0);
  return {
    fps: +((t.length * 1000) / total).toFixed(1),
    // onTime: callback-to-callback gaps under 18 ms (comparable with earlier passes, but main-thread
    // jitter inside a frame counts against it); vsync: the same from rAF's frame timestamps, i.e.
    // frames that really were drawn on consecutive refreshes
    onTime: `${((100 * t.filter((x) => x < 18).length) / t.length).toFixed(1)}%`,
    vsync: `${((100 * v.filter((x) => x < 18).length) / v.length).toFixed(1)}%`,
    p95: +s[Math.floor(s.length * 0.95)].toFixed(1), worst: +s[s.length - 1].toFixed(1),
  };
};

const settle = +settleArg * 1000;
await stand(VIEWS[0], settle); // the governor finds its scale at the heaviest view
const out = {};
for (const v of VIEWS) out[v[0]] = sum(await stand(v, 6000));
out.walk = sum(await walk(30000));
const scales = await page.evaluate(() => window.__scales);
const st = await page.evaluate(() => window.game.graphics.stats());
for (const [k, v] of Object.entries(out)) console.log(k.padEnd(8), JSON.stringify(v));
console.log(`render scale: start ${scales[0]}, after settling ${scales[Math.round(settle / 1000)]}, end ${scales.at(-1)}, min ${Math.min(...scales)}, max ${Math.max(...scales)}; ${st.width}x${st.height}, ${st.quality}`);
await browser.close();
