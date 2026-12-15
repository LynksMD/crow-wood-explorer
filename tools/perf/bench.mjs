// Repeatable benchmark (extends the builder's perf.mjs: same views + walking route).
// usage: node bench.mjs <quality> <label> <url> <outDir> [uncapped=1]
// Reports per scene: avg fps, 1%-low fps, p50/p95/p99 frame ms, max, frames >33/50 ms,
// first-arrival hitch (max frame in the first 2 s after teleport), draw calls, triangles,
// plus load timings, JS heap + approx GC churn during the walk, long tasks.
import puppeteer from 'puppeteer-core';
import fs from 'fs';
const [quality = 'high', label = 'run', url = 'http://localhost:5191/', outDir = '.', uncapped = '1'] = process.argv.slice(2);
const args = ['--window-size=1440,900', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--enable-precise-memory-info', '--js-flags=--expose-gc'];
if (uncapped === '1') args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
const logs = [];
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q);
  localStorage.setItem('explorer.drs', '0'); // fixed render size, so builds are compared like for like
  window.__longTasks = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch {}
}, quality);
const tNav = Date.now();
await page.goto(url, { waitUntil: 'load' });
// menu ready == world built, shaders compiled, Free Roam enabled
await page.waitForFunction(() => window.game && window.game.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 50 });
const load = await page.evaluate(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  return { menuReadyMs: Math.round(performance.now()), domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd), worldSteps: window.game.world.timings, longTasksDuringLoad: window.__longTasks.length, longestLoadTaskMs: Math.round(Math.max(0, ...window.__longTasks.map((t) => t[1]))) };
});
load.wallMs = Date.now() - tNav;
await page.evaluate(() => window.game.startFreeRoam?.());
const gpu = await page.evaluate(() => { const gl = window.game.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); });

const summarise = `(times) => {
  const s = [...times].sort((a, b) => a - b), n = s.length, sum = s.reduce((a, b) => a + b, 0);
  const worst1 = s.slice(Math.floor(n * 0.99)); const w1 = worst1.reduce((a, b) => a + b, 0) / worst1.length;
  const pct = (p) => +s[Math.min(n - 1, Math.floor(n * p))].toFixed(2);
  return { frames: n, fps: +(1000 * n / sum).toFixed(1), low1Fps: +(1000 / w1).toFixed(1), p50Ms: pct(0.5), p95Ms: pct(0.95), p99Ms: pct(0.99), maxMs: +s[n - 1].toFixed(1), over33: s.filter((t) => t > 33.4).length, over50: s.filter((t) => t > 50).length };
}`;
await page.evaluate((src) => { window.__sum = eval(src); }, summarise);

const views = [
  ['spawn-apron', 69.7, -27.8, 0.6],
  ['park-centre-looking-west', 30, -10, -1.57 + 3.14],
  ['skate-area', -40, -40, 2.3],
  ['street-barnes-rd', 60, 40, 0],
];
const out = { label, quality, gpu, dpr: 2, viewport: '1440x900', uncapped: uncapped === '1', load, views: [] };
for (const [name, x, z, yaw] of views) {
  const r = await page.evaluate(async (x, z, yaw) => {
    const g = window.game;
    g.player.teleport(x, z, yaw);
    g.follow.yaw = yaw; g.follow.reset?.(g.player); g.follow.yaw = yaw;
    // arrival: frames in the first 2 s (LOD swaps, shader compiles, uploads)
    const arrive = []; let last = performance.now();
    await new Promise((res) => { const t0 = last; const tick = () => { const n = performance.now(); arrive.push(n - last); last = n; if (n - t0 < 2000) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
    const times = []; last = performance.now();
    await new Promise((res) => { const t0 = last; const tick = () => { const n = performance.now(); times.push(n - last); last = n; if (n - t0 < 6000) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
    const st = g.graphics.stats();
    return { ...window.__sum(times), arrivalMaxMs: +Math.max(...arrive).toFixed(1), calls: st.calls, tris: st.triangles, programs: st.programs, geometries: st.geometries, textures: st.textures, size: `${st.width}x${st.height}` };
  }, x, z, yaw);
  out.views.push({ name, ...r });
  console.log(name.padEnd(26), JSON.stringify(r));
}
const walk = await page.evaluate(async () => {
  const g = window.game;
  const route = [[69.7, -27.8], [40, -30], [0, -30], [-30, -10], [-20, 20], [30, 25], [60, 10], [69.7, -27.8]];
  g.player.teleport(route[0][0], route[0][1]);
  await new Promise((r) => setTimeout(r, 1000));
  window.gc?.();
  const heap0 = performance.memory.usedJSHeapSize; let prev = heap0, freed = 0, peak = heap0;
  const lt0 = window.__longTasks.length;
  const times = []; let last = performance.now(); const t0 = last; let seg = 0, t = 0;
  await new Promise((res) => {
    const tick = () => {
      const n = performance.now(), dt = (n - last) / 1000; times.push(n - last); last = n;
      const h = performance.memory.usedJSHeapSize; if (h < prev) freed += prev - h; prev = h; peak = Math.max(peak, h);
      const [ax, az] = route[seg], [bx, bz] = route[seg + 1]; const L = Math.hypot(bx - ax, bz - az);
      t += (8.5 * dt) / L; if (t >= 1) { t = 0; seg = (seg + 1) % (route.length - 1); }
      const p = g.player.position; p.x = ax + (bx - ax) * t; p.z = az + (bz - az) * t;
      g.follow.yaw = Math.atan2(-(bx - ax), -(bz - az));
      if (n - t0 < 15000) requestAnimationFrame(tick); else res();
    };
    requestAnimationFrame(tick);
  });
  const secs = (performance.now() - t0) / 1000;
  const heapEnd = performance.memory.usedJSHeapSize;
  return { ...window.__sum(times), heapStartMB: +(heap0 / 1048576).toFixed(1), heapPeakMB: +(peak / 1048576).toFixed(1), gcChurnMBps: +((freed + Math.max(0, heapEnd - heap0)) / 1048576 / secs).toFixed(2), longTasks: window.__longTasks.length - lt0 };
});
out.views.push({ name: 'walking-route', ...walk });
console.log('walking-route'.padEnd(26), JSON.stringify(walk));
const mem = await page.evaluate(() => ({ jsHeapMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1), ...window.game.renderer.info.memory }));
out.memory = mem;
const cdp = await page.createCDPSession();
const { metrics } = await cdp.send('Performance.getMetrics').catch(() => ({ metrics: [] }));
out.load.metrics = Object.fromEntries(metrics.filter((m) => /JSHeap|Nodes|LayoutCount|ScriptDuration|TaskDuration/.test(m.name)).map((m) => [m.name, m.value]));
console.log('load', JSON.stringify(load), 'memory', JSON.stringify(mem));
if (logs.length) console.log(logs.slice(0, 20).join('\n'));
fs.writeFileSync(`${outDir}/bench-${label}-${quality}-${uncapped === '1' ? 'uncapped' : 'vsync'}.json`, JSON.stringify(out, null, 1));
console.log('GPU:', gpu);
await browser.close();
