// Usage: node cpuprof.mjs <url> [quality=high] [seconds=8]. CPU profile of play (standing at the park, then running),
// top functions by self time and by total time, per frame. W/H/DPR as sysprof.mjs.
import puppeteer from 'puppeteer-core';
const [url, quality = 'high', secs = '8'] = process.argv.slice(2);
const W = +(process.env.W || 1470), H = +(process.env.H || 920), DPR = +(process.env.DPR || 2);
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: [`--window-size=${W},${H}`, '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: DPR });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 100 });
await page.evaluate(() => { const g = window.game; g.startFreeRoam(); g.player.teleport(69.7, -27.8, 0.6); g.follow.reset(g.player); window.__n = 0; const f = () => { window.__n++; requestAnimationFrame(f); }; requestAnimationFrame(f); });
await new Promise((r) => setTimeout(r, 5000));
const cdp = await page.target().createCDPSession();
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
const n0 = await page.evaluate(() => window.__n);
await cdp.send('Profiler.start');
await new Promise((r) => setTimeout(r, secs * 500));
await page.keyboard.down('KeyW'); await page.keyboard.down('ShiftLeft');
await new Promise((r) => setTimeout(r, secs * 500));
await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
const { profile } = await cdp.send('Profiler.stop');
const frames = (await page.evaluate(() => window.__n)) - n0;
const byId = new Map(profile.nodes.map((n) => [n.id, n])); const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
const self = new Map(), total = new Map();
const name = (cf) => `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`;
profile.samples.forEach((id, i) => {
  const dt = (profile.timeDeltas[i + 1] ?? profile.timeDeltas[i]) / 1000;
  const k = name(byId.get(id).callFrame); self.set(k, (self.get(k) || 0) + dt);
  const seen = new Set(); for (let x = id; x; x = parent.get(x)) { const kk = name(byId.get(x).callFrame); if (seen.has(kk)) continue; seen.add(kk); total.set(kk, (total.get(kk) || 0) + dt); }
});
const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(v / frames).toFixed(3).padStart(7)}  ${k}`).join('\n');
const busy = [...self.entries()].filter(([k]) => !k.startsWith('(idle)')).reduce((a, [, v]) => a + v, 0);
console.log(`${frames} frames in ${secs}s; main thread busy ${(busy / frames).toFixed(2)} ms/frame (GC ${((self.get('(garbage collector) :0') || 0) / frames).toFixed(2)})`);
console.log('--- self ms/frame\n' + top(self, Number(process.env.TOP || 45)));
console.log('--- total ms/frame\n' + top(total, Number(process.env.TOP || 45)));
await browser.close();
