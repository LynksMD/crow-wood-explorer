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
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: +(process.env.DPR || 2) });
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
// RAIN=1: a full shower (as ?weather=rain starts it), for the rain variants below
if (process.env.RAIN) await page.evaluate(() => { const w = window.game.weather; w.setMode('rain'); w._rain = 0.85; w._wet = 1; w._overcast = 1; });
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
  // the old settings, switched back on one at a time (a negative "saving" = what the change saved)
  'old: ao transparency on': ['g.graphics.ao.configuration.transparencyAware = true', 'g.graphics.ao.configuration.transparencyAware = false'],
  'old: post buffer msaa': ['const o = g.graphics.composer.outputBuffer; o.samples = g.graphics.q.msaa; o.dispose()', 'const o = g.graphics.composer.outputBuffer; o.samples = 0; o.dispose()'],
  'old: bloom bright-pass full': ['g.graphics.bloom.luminancePass.resolution.scale = 1', 'g.graphics.bloom.luminancePass.resolution.scale = 0.5'],
  'ao mode Low': ["g.graphics.ao.setQualityMode('Low')", "g.graphics.ao.setQualityMode(g.graphics.q.aoMode || 'Low')"],
  'ao mode Performance': ["g.graphics.ao.setQualityMode('Performance')", "g.graphics.ao.setQualityMode(g.graphics.q.aoMode || 'Low')"],
  // is the final pass's shader the cost, or presenting the frame? (empty EffectPass = plain copy to screen)
  'main pass = plain copy': ['const G = g.graphics; G.__main = G.mainPass; G.__copy ||= new G.mainPass.constructor(G.camera); const at = G.composer.passes.indexOf(G.mainPass); G.composer.removePass(G.mainPass); G.composer.addPass(G.__copy, at); G.__copy.renderToScreen = true; G.mainPass = G.__copy',
    'const G = g.graphics; const at = G.composer.passes.indexOf(G.mainPass); G.composer.removePass(G.mainPass); G.composer.addPass(G.__main, at); G.mainPass = G.__main; G.mainPass.renderToScreen = true'],
  'scene only, no post': ['g.graphics.__composer = g.graphics.composer; g.graphics.composer = null', 'g.graphics.composer = g.graphics.__composer'],
  'scene only, no post, no shadows': ['g.graphics.__composer = g.graphics.composer; g.graphics.composer = null; g.renderer.shadowMap.autoUpdate = false', 'g.graphics.composer = g.graphics.__composer; g.renderer.shadowMap.autoUpdate = true'],
  'flat material (no lighting)': ["let B; g.scene.traverse((o) => { if (!B && o.material?.isMeshBasicMaterial) B = o.material.constructor; }); g.__flat ||= new B({ color: 0x808080 }); g.scene.overrideMaterial = g.__flat", 'g.scene.overrideMaterial = null'],
  'no AO-indirect alpha': ['g.graphics.ao.enabled = false; g.graphics.ao.enabled = true', ''],
  'msaa 2': ['g.__msaa = g.graphics.q.msaa; g.graphics.q.msaa = 2; g.graphics.apply()', 'g.graphics.q.msaa = g.__msaa; g.graphics.apply()'],
};
// Scene categories, hidden by mesh name (tiles keep their source name as a prefix).
const CATS = {
  'hide trees': '^trees', 'hide grass': '^grass', 'hide hedges': '^hedge', 'hide fences': '^fence|garden-walls',
  'hide cars+vans': '^(cars|vans)-', 'hide props+models': '^(props|model)-|wheelie|telegraph|play-equipment',
  'hide buildings': '^(building|roofs|landmarks)', 'hide roads': '^(road|garden-paths)', 'hide characters': '_mesh$',
};
// Shading cost per category: its materials swapped for a flat unlit one (geometry and overdraw unchanged)
const FLAT = {
  'flat ground': '^(ground|ground-shapes|surround|apron)$', 'flat roads': '^(road-|garden-paths)', 'flat buildings': '^(building|roofs|shop|landmarks|boards)',
  'flat grass': '^grass', 'flat trees': '^trees', 'flat hedges': '^hedge', 'flat props+cars': '^(props|model|cars|vans|wheelie|telegraph|fence|garden-walls)',
};
// Apple GPUs: a draw with discard (alpha test) turns off hidden-surface removal for what's under it;
// drawing all such materials after the solid ones keeps HSR working for the solid pass.
// N8AO's fixed passes (see Graphics.js): which of them cost what at High's size
variants['ao depthMips on'] = ['g.__dm = g.graphics.ao.configuration.depthMips; g.graphics.ao.configuration.depthMips = true', 'g.graphics.ao.configuration.depthMips = g.__dm'];
variants['ao denoise 1 iteration'] = ['g.__di = g.graphics.ao.configuration.denoiseIterations; g.graphics.ao.configuration.denoiseIterations = 1', 'g.graphics.ao.configuration.denoiseIterations = g.__di'];
variants['ao no depth-aware upsample'] = ['g.graphics.ao.configuration.depthAwareUpsampling = false', 'g.graphics.ao.configuration.depthAwareUpsampling = true'];
variants['ao samples 8'] = ['g.__as = g.graphics.ao.configuration.aoSamples; g.graphics.ao.configuration.aoSamples = 8', 'g.graphics.ao.configuration.aoSamples = g.__as'];
variants['smaa off'] = ['g.graphics.smaaPass.enabled = false; g.graphics.mainPass.renderToScreen = true', 'g.graphics.smaaPass.enabled = true; g.graphics.mainPass.renderToScreen = false'];
variants['alpha-tested drawn last'] = ["g.scene.traverse((o) => { const m = o.material; if (o.isMesh && m && !Array.isArray(m) && m.alphaTest > 0 && !m.transparent) { o.userData.__ro = o.renderOrder; o.renderOrder = 1; } })",
  "g.scene.traverse((o) => { if (o.userData.__ro !== undefined) { o.renderOrder = o.userData.__ro; delete o.userData.__ro; } })"];
variants['flat sky'] = ["let B; g.scene.traverse((o) => { if (!B && o.material?.isMeshBasicMaterial) B = o.material.constructor; }); g.__flatSky ||= new B({ color: 0x8899aa, side: 1, depthWrite: false }); g.__skyMat = g.atmosphere.sky.material; g.__flatSky.uniforms = g.__skyMat.uniforms; g.atmosphere.sky.material = g.__flatSky", 'g.atmosphere.sky.material = g.__skyMat'];
variants['hide sky'] = ['g.atmosphere.sky.visible = false', 'g.atmosphere.sky.visible = true'];
variants['rain streaks hidden'] = ['g.weather.rainMesh.layers.set(5)', 'g.weather.rainMesh.layers.set(0)'];
variants['rain splashes hidden'] = ['g.weather.splashMesh.layers.set(5)', 'g.weather.splashMesh.layers.set(0)'];
variants['ground dry (in rain)'] = ['g.weather._wet = 0', 'g.weather._wet = 1'];
variants['ao minimal (1 sample, no denoise)'] = ['const c = g.graphics.ao.configuration; g.__aoc = { s: c.aoSamples, d: c.denoiseIterations }; c.aoSamples = 1; c.denoiseIterations = 0', 'const c = g.graphics.ao.configuration; c.aoSamples = g.__aoc.s; c.denoiseIterations = g.__aoc.d'];
variants['ao n8ao upsample (old)'] = ['g.graphics.ao.__fastUpsample = false; g.graphics.ao.__applyFastUpsample()', 'g.graphics.ao.__fastUpsample = true; g.graphics.ao.__applyFastUpsample()'];
variants['bloom from quarter res'] = ["const B = g.graphics.bloom, mb = B.mipmapBlurPass; mb.__set ||= mb.setSize.bind(mb); mb.setSize = (w, h) => mb.__set(w / 2, h / 2); B.luminancePass.resolution.scale = 0.25; g.graphics.applyRenderScale(true)",
  "const B = g.graphics.bloom, mb = B.mipmapBlurPass; mb.setSize = mb.__set; B.luminancePass.resolution.scale = 0.5; g.graphics.applyRenderScale(true)"];
variants['sky drawn last'] = ['g.atmosphere.sky.renderOrder = 1e6', 'g.atmosphere.sky.renderOrder = -10'];
variants['bloom 4 levels'] = ['g.graphics.bloom.mipmapBlurPass.levels = 4', 'g.graphics.bloom.mipmapBlurPass.levels = 6'];
variants['all anisotropy 4'] = ["g.__an2 = new Map(); g.scene.traverse((o) => { for (const m of [].concat(o.material || [])) for (const v of Object.values(m)) if (v?.isTexture && v.anisotropy > 4) { g.__an2.set(v, v.anisotropy); v.anisotropy = 4; v.needsUpdate = true; } })",
  "for (const [t, a] of g.__an2) { t.anisotropy = a; t.needsUpdate = true; }"];
variants['ao denoise samples 4'] = ['g.__ds = g.graphics.ao.configuration.denoiseSamples; g.graphics.ao.configuration.denoiseSamples = 4', 'g.graphics.ao.configuration.denoiseSamples = g.__ds'];
variants['smaa medium'] = ["g.graphics.smaaPass.effects[0].applyPreset(1)", "g.graphics.smaaPass.effects[0].applyPreset(2)"];
for (const [k, re] of Object.entries(FLAT)) {
  variants[k] = [`let B; g.scene.traverse((o) => { if (!B && o.material?.isMeshBasicMaterial) B = o.material.constructor; }); g.__flat ||= new B({ color: 0x808080 });
    g.scene.traverse((o) => { if (o.isMesh && /${re}/.test(o.name || '')) { o.userData.__mat = o.material; o.material = g.__flat; } })`,
  `g.scene.traverse((o) => { if (o.userData.__mat) { o.material = o.userData.__mat; delete o.userData.__mat; } })`];
}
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
