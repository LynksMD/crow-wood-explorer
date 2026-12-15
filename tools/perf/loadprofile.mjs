// CPU profile of the page load (main thread) up to menu-ready; prints the hottest functions by self
// and total time. Build with `vite build --minify false` for readable names.
//   node loadprofile.mjs [url] [top=40] [out.cpuprofile]
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
const [url = 'http://localhost:5191/', top = '40', out] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', timeout: 300000, protocolTimeout: 900000, args: ['--window-size=1440,900', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
await page.evaluateOnNewDocument(() => localStorage.setItem('explorer.drs', '0'));
const cdp = await page.createCDPSession();
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
await cdp.send('Profiler.start');
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 50 });
const { profile } = await cdp.send('Profiler.stop');
if (out) writeFileSync(out, JSON.stringify(profile));
// self time per node from samples
const dt = new Map(); const byId = new Map(profile.nodes.map((n) => [n.id, n]));
for (let i = 0; i < profile.samples.length; i++) dt.set(profile.samples[i], (dt.get(profile.samples[i]) || 0) + (profile.timeDeltas[i] || 0) / 1000);
const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
const key = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`;
const self = new Map(), total = new Map();
for (const [id, ms] of dt) {
  const n = byId.get(id); self.set(key(n), (self.get(key(n)) || 0) + ms);
  const seen = new Set(); for (let p = id; p; p = parent.get(p)) { const k = key(byId.get(p)); if (!seen.has(k)) { seen.add(k); total.set(k, (total.get(k) || 0) + ms); } }
}
const show = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, +top).map(([k, v]) => `${v.toFixed(0).padStart(7)} ms  ${k}`).join('\n');
console.log('== self\n' + show(self) + '\n== total\n' + show(total));
await browser.close();
