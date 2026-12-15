// Frame-cost attribution by ablation: switches one rendering feature off at a time, in the page,
// and compares median frame times against the unchanged frame, interleaved (base, A, base, B, …)
// over several rounds so GPU clocks and background load affect every variant the same way.
// GPU timer queries don't work on ANGLE/Metal, so this is how per-feature costs are measured.
//   usage: node ablate.mjs <quality> <url> [rounds=3] [view=park]
import puppeteer from 'puppeteer-core';

const [quality = 'high', url = 'http://localhost:5191/', roundsArg = '3', viewName = 'park'] = process.argv.slice(2);
const ROUNDS = +roundsArg;
const SCALE = process.env.SCALE; // optional render scale for every window, e.g. SCALE=0.25 isolates non-pixel costs
const VIEWS = { spawn: [69.7, -27.8, 0.6], park: [30, -10, 1.57], skate: [-40, -40, 2.3], street: [60, 40, 0] };
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 900000,
  args: ['--window-size=1440,900', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 100 });
await page.evaluate((v) => {
  const g = window.game;
  g.startFreeRoam();
  g.player.teleport(v[0], v[1], v[2]);
  g.follow.reset(g.player);
}, VIEWS[viewName]);
if (SCALE) await page.evaluate((s) => { const g = window.game; g.renderer.setPixelRatio(+s); g.graphics.composer.setSize(innerWidth, innerHeight); }, SCALE);

// Each variant: [name, on(), off()] evaluated in the page.
const variants = {
  'ao off': ['g.graphics.ao.enabled = false', 'g.graphics.ao.enabled = true'],
  'ao half-res': ['g.graphics.ao.configuration.halfRes = true', 'g.graphics.ao.configuration.halfRes = g.graphics.q.aoHalf'],
  'ao half-res neural': ["g.graphics.ao.configuration.halfRes = true; g.graphics.ao.setQualityMode('Neural-Medium')", "g.graphics.ao.configuration.halfRes = g.graphics.q.aoHalf; g.graphics.ao.setQualityMode(g.graphics.q.aoMode || 'Low')"],
  'ao transparency off': ['g.graphics.ao.configuration.transparencyAware = false', 'g.graphics.ao.configuration.transparencyAware = true'],
  'msaa off': ['g.graphics.composer.multisampling = 0', 'g.graphics.composer.multisampling = g.graphics.q.msaa'],
  'shadow map not redrawn': ['g.renderer.shadowMap.autoUpdate = false', 'g.renderer.shadowMap.autoUpdate = true'],
  'grass hidden': ["g.scene.traverse((o) => { if (o.name?.startsWith('grass')) o.visible = false; })", "g.scene.traverse((o) => { if (o.name?.startsWith('grass')) o.visible = true; })"],
  'trees hidden': ['g.world.trees.group.visible = false', 'g.world.trees.group.visible = true'],
  'bloom off': ['g.graphics.q.bloom = false; g.graphics.apply()', 'g.graphics.q.bloom = true; g.graphics.apply()'],
  'post (main pass) skipped': ['g.graphics.mainPass.enabled = false', 'g.graphics.mainPass.enabled = true'],
  'pixel ratio 1.25': ['g.renderer.setPixelRatio(1.25); g.graphics.composer.setSize(innerWidth, innerHeight)', `g.renderer.setPixelRatio(${SCALE || 'Math.min(devicePixelRatio, g.graphics.q.pixelRatio)'}); g.graphics.composer.setSize(innerWidth, innerHeight)`],
  'shadow map 2048': ['g.atmosphere.setShadowQuality(2048); g.graphics.shadowCache?.invalidate()', 'g.atmosphere.setShadowQuality(g.graphics.q.shadow); g.graphics.shadowCache?.invalidate()'],
  'shadow cache off': ['g.graphics.shadowCache.enabled = false', 'g.graphics.shadowCache.enabled = true'],
};
// Scene categories, hidden by mesh name (tiles keep their source name as a prefix).
const CATS = {
  'hide trees': '^trees', 'hide grass': '^grass', 'hide hedges': '^hedge', 'hide fences': '^fence|garden-walls',
  'hide cars+vans': '^(cars|vans)-', 'hide props+models': '^(props|model)-|wheelie|telegraph|play-equipment',
  'hide buildings': '^(building|roofs|landmarks)', 'hide roads': '^(road|garden-paths)', 'hide characters': '_mesh$',
};
for (const [k, re] of Object.entries(CATS)) {
  const sel = `g.scene.traverse((o) => { if ((o.isMesh || o.isPoints) && /${re}/.test(o.name || '')) { o.userData.__hid = o.visible; o.visible = false; } })`;
  variants[k] = [sel, `g.scene.traverse((o) => { if (o.userData.__hid !== undefined) { o.visible = o.userData.__hid; delete o.userData.__hid; } })`];
}
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const list = Object.entries(variants).filter(([k]) => !only || only.some((o) => k.includes(o)));

const measure = (ms) => page.evaluate((ms) => new Promise((res) => {
  const t = []; let last = performance.now(); const t0 = last; let warm = 0;
  const tick = () => { const n = performance.now(); if (warm++ > 8) t.push(n - last); last = n; if (n - t0 < ms) requestAnimationFrame(tick); else res(t); };
  requestAnimationFrame(tick);
}), ms);
// p30 of each window: under background GPU load the faster frames are the ones that ran alone
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length * (+process.env.PCT || 0.3))]; };

const results = Object.fromEntries(list.map(([k]) => [k, []]));
const base = [];
const WIN = +(process.env.WIN || 1500);
await measure(2000);
// Pairwise: each variant window sits between two base windows, and its cost is judged
// against their mean, so slow drift (thermal throttling, background load) cancels out.
let prev = median(await measure(WIN));
for (let r = 0; r < ROUNDS; r++) {
  for (const [name, [on, off]] of list) {
    await page.evaluate(`(() => { const g = window.game; ${on}; })()`);
    await measure(300); // let render targets / programs settle
    const v = median(await measure(WIN));
    await page.evaluate(`(() => { const g = window.game; ${off}; })()`);
    await measure(300);
    const next = median(await measure(WIN));
    base.push(prev);
    results[name].push({ v, b: (prev + next) / 2 });
    prev = next;
  }
}
const st = await page.evaluate(() => window.game.graphics.stats());
const sortMid = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const b = sortMid(base);
console.log(`${quality} @ ${viewName}: ${st.width}x${st.height}, ${st.calls} draws, ${(st.triangles / 1e6).toFixed(2)}M tris; base p${Math.round((+process.env.PCT || 0.3) * 100)} frame ${b.toFixed(1)} ms (range ${Math.min(...base).toFixed(0)}–${Math.max(...base).toFixed(0)})`);
for (const [name, xs] of Object.entries(results)) {
  const ratio = sortMid(xs.map((x) => x.v / x.b));
  console.log(`  ${name.padEnd(28)} ${(ratio * 100).toFixed(0).padStart(4)}% of base  ≈ ${((1 - ratio) * b).toFixed(1).padStart(5)} ms saved  [${xs.map((x) => `${x.v.toFixed(0)}/${x.b.toFixed(0)}`).join(' ')}]`);
}
await browser.close();
