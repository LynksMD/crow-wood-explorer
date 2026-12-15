// Alpha-tested cut-outs at distance (boundary weldmesh fence, goal net, gate railings, leaves)
// under three anti-aliasing setups, to judge src/core/alphaCoverage.js:
//   smaa-mip:   SMAA + the mip-aware alpha test (High as shipped)
//   smaa-plain: SMAA + three's plain `alpha < alphaTest` cut-out
//   msaa4:      4× MSAA + alpha-to-coverage
// Stills: the park spot looking north-east (the long boundary fence on the horizon, a goal net on
// the left, the brick-post gate railings on the right), cropped, at each render scale.
// Motion: the camera dollies forward 2 cm a frame for 16 frames, saving the fence/railing band
// each frame as <variant>-<scale>-mN.png; `python3 shimmer.py <outDir>` then scores the mean
// change between consecutive frames. At 30–80 m a 2 cm step barely moves the scene, so what is
// left is mostly aliasing crawl: lower is steadier.
// usage: node cutouts.mjs <url> <outDir> [scales=1.25,1.75]
import puppeteer from 'puppeteer-core';
import fs from 'fs';
const [url, outDir, scalesArg = '1.25,1.75'] = process.argv.slice(2);
const scales = scalesArg.split(',').map(Number);
fs.mkdirSync(outDir, { recursive: true });
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1440,900', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load/.test(m.text())) console.log('[console.error]', m.text().slice(0, 400)); });
await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', 'high'); localStorage.setItem('explorer.drs', '0'); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 200 });
await page.evaluate(() => {
  const g = window.game; g.startFreeRoam(); g.player.teleport(30, -10, 1.57); g.follow.reset(g.player); g.follow.yaw = 0.9;
  for (const el of document.querySelectorAll('.panel,#minimap,#toast,#attribution,#character,#position,#place,#prompt,#labels')) el.style.visibility = 'hidden';
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(3000);
// freeze the follow camera where it settled; from here the script moves the camera itself
const pose = await page.evaluate(() => {
  const g = window.game, c = g.camera; g.follow.update = () => {};
  const e = c.matrixWorld.elements; return { p: c.position.toArray(), q: c.quaternion.toArray(), fwd: [-e[8], -e[9], -e[10]] };
});
const VARIANTS = {
  'smaa-mip': () => { const g = window.game; g.graphics.q.msaa = 0; g.graphics.apply(); },
  'smaa-plain': () => {
    const g = window.game; g.graphics.q.msaa = 0; g.graphics.apply();
    g.world.group.traverse((o) => { const m = o.material; if (m?.userData?.a2c && m.defines) { delete m.defines.ALPHA_FAR_BLEND; delete m.defines.ALPHA_MIP_KEEP; m.transparent = false; m.needsUpdate = true; } });
  },
  msaa4: () => { const g = window.game; g.graphics.q.msaa = 4; g.graphics.apply(); },
};
const CLIP = { x: 300, y: 120, width: 800, height: 500 };
const BAND = { x: 300, y: 205, width: 800, height: 60 }; // the fence line and railings inside that crop
const place = (step) => page.evaluate((pose, step) => {
  const c = window.game.camera; c.quaternion.fromArray(pose.q);
  c.position.set(pose.p[0] + pose.fwd[0] * step, pose.p[1] + pose.fwd[1] * step, pose.p[2] + pose.fwd[2] * step); c.updateMatrixWorld();
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
}, pose, step);
for (const s of scales) {
  for (const [name, fn] of Object.entries(VARIANTS)) {
    await page.evaluate(fn);
    await page.evaluate((s) => { const g = window.game; g.graphics.governor.scale = s; g.graphics.applyRenderScale(true); g.graphics.updateSharpen(); }, s);
    await place(0);
    await sleep(2000);
    const tag = `${name}-${Math.round(s * 100)}`;
    await page.screenshot({ path: `${outDir}/${tag}.png`, clip: CLIP });
    for (let f = 0; f < 16; f++) { await place(0.02 * f); await page.screenshot({ path: `${outDir}/${tag}-m${String(f).padStart(2, '0')}.png`, clip: BAND }); }
    console.log(tag, 'done');
  }
}
await browser.close();
