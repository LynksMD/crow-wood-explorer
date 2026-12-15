// Usage: node hitch.mjs <url> [seconds]. Walks the realtest route headless with the CPU profiler on; for each frame over 40 ms, lists what ran in it.
import puppeteer from 'puppeteer-core';
const [url, secs = '30'] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1470,920', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1470, height: 920, deviceScaleFactor: 2 });
await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', 'high'); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 100 });
await page.evaluate(() => { const g = window.game; g.startFreeRoam(); g.player.teleport(69.7, -27.8, 0.6); g.follow.reset(g.player); });
await new Promise((r) => setTimeout(r, 3000));
const cdp = await page.target().createCDPSession();
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
await cdp.send('Profiler.start');
await page.keyboard.down('KeyW'); await page.keyboard.down('ShiftLeft');
const frames = await page.evaluate((ms) => new Promise((res) => { const out = []; let l = performance.now(); const t0 = l; let k = 0;
  const f = () => { const n = performance.now(); out.push([l, n]); l = n; const g = window.game; if (++k % 90 === 0) g.follow.yaw += 1.2; if (n - t0 < ms) requestAnimationFrame(f); else res({ out, origin: performance.timeOrigin }); }; requestAnimationFrame(f); }), +secs * 1000);
await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
const { profile } = await cdp.send('Profiler.stop');
const byId = new Map(profile.nodes.map((n) => [n.id, n])); const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
// profile times are in µs on the monotonic clock; performance.now() is ms since timeOrigin. Align by the first/last sample to frames.
const ts = []; let t = profile.startTime; for (const d of profile.timeDeltas) { t += d; ts.push(t / 1000); }
const long = frames.out.filter(([a, b]) => b - a > 40);
console.log(`frames ${frames.out.length}, over 40 ms: ${long.length}: ${long.map(([a, b]) => (b - a).toFixed(0)).join(', ')}`);
// offset between clocks: assume the profile's monotonic ms ≈ timeOrigin-relative + C; estimate C from rAF frames vs samples isn't exact: use performance.timeOrigin vs Date
const pageNow = await page.evaluate(() => performance.now()); const mono = (await cdp.send('Runtime.evaluate', { expression: 'performance.now()' })).result.value;
// Chrome profiler timestamps are TimeTicks (µs); performance.now() is relative to timeOrigin in TimeTicks too, so C = timeOrigin ticks: estimate as min over samples
const C = ts[0] - frames.out[0][0] + 0; // rough: profiling started just before the first frame
for (const [a, b] of long.slice(0, 8)) {
  const agg = new Map();
  ts.forEach((tm, i) => { const x = tm - C; if (x >= a && x <= b) { const seen = new Set(); for (let id = profile.samples[i]; id; id = parent.get(id)) { const cf = byId.get(id).callFrame; const k = `${cf.functionName || '(anon)'}:${cf.lineNumber}`; if (seen.has(k)) continue; seen.add(k); agg.set(k, (agg.get(k) || 0) + (profile.timeDeltas[i] || 0) / 1000); } } });
  console.log(`-- frame ${(b - a).toFixed(0)} ms at ${a.toFixed(0)}: ` + [...agg.entries()].filter(([k]) => !/^\(root\)|^\(program\)|^\(idle\)/.test(k)).sort((x, y) => y[1] - x[1]).slice(0, 14).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(' | '));
}
await browser.close();
