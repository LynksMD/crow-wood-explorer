// Load-time breakdown: how long each loading-screen step takes, World.build() step timings and the
// total to menu-ready, on a fresh cache each run (a first visit).
//   node loadtime.mjs [url] [runs=3]
//   node loadtime.mjs <urlA>,<urlB> [rounds=3]   A/B in ABBA order, then medians per build
//   MBPS=80 …   download speed of a home connection (20 ms latency), so downloads count too
import puppeteer from 'puppeteer-core';

const [urlArg = 'http://localhost:5191/', runsArg = '3'] = process.argv.slice(2);
const urls = urlArg.split(',');
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', timeout: 300000, protocolTimeout: 900000, args: ['--window-size=1440,900', '--ignore-gpu-blocklist'] });

async function measure(url) {
  const ctx = await browser.createBrowserContext(); // fresh cache and storage
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  if (+process.env.MBPS) { // a home connection instead of localhost: MBPS=80 node loadtime.mjs …
    const cdp = await page.createCDPSession();
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: (process.env.MBPS * 1e6) / 8, uploadThroughput: 10e6 / 8 });
  }
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('explorer.drs', '0');
    // every shader program ever linked (a recompile shows up here, not in renderer.info.programs)
    window.__linked = 0;
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const link = C.prototype.linkProgram;
      C.prototype.linkProgram = function (p) { window.__linked++; return link.call(this, p); };
    }
    window.__steps = [];
    new MutationObserver(() => {
      const t = document.getElementById('loading-text')?.textContent;
      if (t && window.__steps.at(-1)?.[0] !== t) window.__steps.push([t, Math.round(performance.now())]);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto(url, { waitUntil: 'load', timeout: 0 }); // a busy machine can take minutes
  await page.waitForFunction(() => window.game && window.game.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 50 });
  const r = await page.evaluate(() => ({ ready: Math.round(performance.now()), steps: window.__steps, world: window.game.world.timings, programs: window.game.renderer.info.programs.length, linked: window.__linked, marks: window.__loadMarks || [], warmUp: window.game.graphics.warmUpStats }));
  await ctx.close();
  // duration of each step = start of the next one
  r.durations = {};
  r.steps.forEach(([t, ms], i) => { r.durations[t] = (r.durations[t] || 0) + (r.steps[i + 1]?.[1] ?? r.ready) - ms; });
  return r;
}

const print = (label, r) => console.log(`--- ${label}: ready at ${r.ready} ms, ${r.programs} programs (${r.linked} linked)\n${Object.entries(r.durations).map(([t, ms]) => `${String(ms).padStart(6)} ms  ${t}`).join('\n')}\nworld.timings ${JSON.stringify(r.world)}\nmarks (ms since page open, +step) ${r.marks.map(([n, t], i) => `${n} ${t} (+${t - (r.marks[i - 1]?.[1] ?? 0)})`).join(', ')}\nwarmUp ${JSON.stringify(r.warmUp)}`);

if (urls.length === 1) {
  for (let i = 0; i < +runsArg; i++) print(`run ${i + 1}`, await measure(urls[0]));
} else {
  const res = urls.map(() => []);
  const order = [];
  for (let i = 0; i < +runsArg; i++) order.push(...(i % 2 ? [1, 0] : [0, 1])); // A B B A A B ...
  for (const [n, k] of order.entries()) {
    const r = await measure(urls[k]);
    res[k].push(r);
    print(`${'AB'[k]} #${n + 1} ${urls[k]}`, r);
  }
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const keys = [...new Set(res.flatMap((rs) => rs.flatMap((r) => Object.keys(r.durations))))];
  console.log('\n=== medians (ms)   ' + urls.map((u, k) => `${'AB'[k]}`.padStart(8)).join(''));
  console.log('ready to menu      ' + res.map((rs) => String(median(rs.map((r) => r.ready))).padStart(8)).join(''));
  console.log('programs linked    ' + res.map((rs) => String(median(rs.map((r) => r.linked))).padStart(8)).join(''));
  for (const key of keys) console.log(key.slice(0, 18).padEnd(19) + res.map((rs) => String(median(rs.map((r) => r.durations[key] ?? 0))).padStart(8)).join(''));
}
await browser.close();
