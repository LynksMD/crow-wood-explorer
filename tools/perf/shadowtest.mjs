// Pixel comparison: shadow cache on vs a normal full shadow redraw, same frozen state.
import puppeteer from 'puppeteer-core';
const [quality = 'high', url = 'http://localhost:5192/'] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1440,900', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && window.game.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const res = await page.evaluate(async () => {
  const g = window.game, r = g.renderer, gr = g.graphics, sc = gr.shadowCache, gl = r.getContext();
  if (!sc) return 'no shadow cache';
  g.startFreeRoam();
  const out = [];
  const views = [['cage + lano', 0, 0], ['spawn', 69.7, -27.8, 0.6], ['street', 60, 40, 0]];
  // put the player next to Lano (an NPC) for the first view
  const lano = g.npcs[0]; const lp = lano.object.position; views[0] = ['npc ' + lano.name, lp.x + 2.5, lp.z + 2.5, 0.8];
  for (const [name, x, z, yaw] of views) {
    g.player.teleport(x, z, yaw); g.follow.reset?.(g.player); g.follow.yaw = yaw;
    await new Promise((res) => setTimeout(res, 1500));
    r.setAnimationLoop(null); // freeze everything
    gr.ao.enabled = false; // N8AO accumulates over frames; compare shadows only
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const grab = () => { const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    const diff = (a, b) => { let n = 0, max = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); if (d > 0) n++; if (d > max) max = d; } return { pixelsDiffering: n, maxDiff: max }; };
    const p = g.player.object;
    for (const [label, frames, moveEach] of [['player moving', 6, true], ['all still 80f', 80, false]]) {
      sc.enabled = true; sc.stats = { full: 0, rebuild: 0, cached: 0, skipped: 0 };
      for (let k = 0; k < frames; k++) { if (moveEach) { p.position.x += 0.05; p.updateMatrixWorld(true); } gr.render(0); }
      const a = grab(); const st = { ...sc.stats, dynamic: sc.dynamic.length, statics: sc.statics.length };
      sc.enabled = false; gr.render(0); const b = grab();
      // and a reference with cache off twice, to show the noise floor of the renderer itself
      gr.render(0); const c = grab();
      out.push({ view: name, case: label, cacheVsFull: diff(a, b), fullVsFull: diff(b, c), stats: st, dynNames: sc.dynamic.slice(0, 8).map((o) => o.name || o.parent?.name || o.type) });
    }
    gr.ao.enabled = gr.q.ao; sc.enabled = true;
    r.setAnimationLoop(g.__loop || null);
  }
  return out;
});
console.log(JSON.stringify(res, null, 1));
await browser.close();
