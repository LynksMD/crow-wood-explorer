// Usage: node sysprof.mjs <url> [quality=high] [seconds=12]
// Main-thread cost per frame, split by game system and render pass. Wraps each system's
// update() (and the composer's passes) with performance.now() timers, stands at the park, then
// runs through it. `THROTTLE=4` slows the CPU 4× (CDP), a stand-in for a weak laptop's CPU.
// `W`/`H`/`DPR` set the viewport. Prints mean ms per frame for each, sorted.
import puppeteer from 'puppeteer-core';
const [url, quality = 'high', secs = '12'] = process.argv.slice(2);
const W = +(process.env.W || 1470), H = +(process.env.H || 920), DPR = +(process.env.DPR || 2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: [`--window-size=${W},${H}`, '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.setViewport({ width: W, height: H, deviceScaleFactor: DPR });
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0');
  const raf = window.requestAnimationFrame.bind(window);
  window.__frameMs = [];
  window.requestAnimationFrame = (cb) => raf((t) => { const a = performance.now(); cb(t); if (window.__prof) window.__frameMs.push(performance.now() - a); });
}, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 100 });
await page.evaluate(() => {
  const g = window.game; g.startFreeRoam(); g.player.teleport(69.7, -27.8, 0.6); g.follow.reset(g.player);
  const acc = window.__acc = new Map();
  const wrap = (obj, name, key) => {
    const f = obj?.[name]; if (typeof f !== 'function' || f.__w) return;
    const w = function (...a) { const t = performance.now(); try { return f.apply(this, a); } finally { if (window.__prof) acc.set(key, (acc.get(key) || 0) + performance.now() - t); } };
    w.__w = true; obj[name] = w;
  };
  for (const k of ['vehicles', 'shepVan', 'pavilion', 'player', 'john', 'follow', 'life', 'night', 'football', 'brawl', 'story', 'play', 'interiors', 'lobbyGames', 'hideSeek', 'world', 'atmosphere', 'online', 'pcsos', 'board', 'money', 'weather', 'sound', 'onboarding', 'perf']) wrap(g[k], 'update', k);
  wrap(g.interiors, 'interact', 'interiors.interact');
  wrap(g.world.gates, 'update', 'gates');
  for (const n of g.npcs) wrap(n, 'update', 'npcs');
  wrap(g.graphics, 'render', 'RENDER total');
  wrap(g.graphics, 'trickleUpload', 'render: trickleUpload');
  const c = g.graphics.composer;
  if (c) for (const p of new Set([...c.passes, g.graphics.bloomPass, g.graphics.plainPass, g.graphics.smaaPass])) wrap(p, 'render', 'render: ' + (p.name || p.constructor.name));
  const sm = g.renderer.shadowMap; wrap(sm, 'render', 'render: shadowMap');
});
await new Promise((r) => setTimeout(r, 5000));
const cdp = await page.target().createCDPSession();
if (process.env.THROTTLE) await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.THROTTLE });
async function section(label, fn) {
  await page.evaluate(() => { window.__acc.clear(); window.__frameMs = []; window.__prof = true; window.__t0 = performance.now(); });
  await fn();
  const r = await page.evaluate(() => { window.__prof = false; const n = Math.max(1, window.__frameMs.length); const el = performance.now() - window.__t0; return { n, el, frame: window.__frameMs.reduce((a, b) => a + b, 0) / n, acc: [...window.__acc.entries()].map(([k, v]) => [k, v / n]), stats: window.game.graphics.stats() }; });
  console.log(`\n== ${label}: ${r.n} frames, ${(r.n / r.el * 1000).toFixed(1)} fps, main-thread rAF ${r.frame.toFixed(2)} ms/frame; draw calls ${r.stats.calls}, tris ${(r.stats.triangles / 1e6).toFixed(2)}M, ${r.stats.width}x${r.stats.height}`);
  for (const [k, v] of r.acc.sort((a, b) => b[1] - a[1])) if (v > 0.02) console.log(`  ${v.toFixed(2).padStart(6)}  ${k}`);
}
await section('standing, park', () => new Promise((r) => setTimeout(r, +secs * 1000)));
await section('running through the park', async () => {
  await page.keyboard.down('KeyW'); await page.keyboard.down('ShiftLeft');
  for (let i = 0; i < secs; i++) { await new Promise((r) => setTimeout(r, 1000)); await page.evaluate(() => { window.game.follow.yaw += 0.5; }); }
  await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
});
await page.evaluate(() => { const g = window.game; g.player.teleport(60, 40, 0); g.follow.reset(g.player); });
await new Promise((r) => setTimeout(r, 3000));
await section('estate street', () => new Promise((r) => setTimeout(r, +secs * 1000)));
await browser.close();
