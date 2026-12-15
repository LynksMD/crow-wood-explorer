// "Does it really hold 60 fps?" — the game as a player plays it, in a visible window on this
// machine's screen (vsync, the display's pixel ratio, dynamic resolution on as shipped).
// realtest.mjs teleports the player and, being automated, always gets dry weather
// (navigator.webdriver turns the showers off). This one:
//   - runs through the park and the estate with held keys (W + Shift), steering the camera like
//     a mouse would, so collisions, footsteps, stamina, streaming and the camera rig all run;
//   - plays the same route again in a full shower: rain streaks, splashes, puddle ripples and
//     the wet ground (what a player gets within a few minutes);
//   - breaks into a parked car and drives it round the estate in the rain;
//   - reports, per section, the frame rate, the share of frames shown on consecutive refreshes
//     (vsync), p95 / worst frame, and the render scale the resolution governor used (avg / min).
//   usage: node realplay.mjs <quality> <url> [walkSeconds=40]
//   FULL=1 opens it fullscreen (the whole display, as a player would). DRS=0 pins full resolution.
// It opens a window for about 3 minutes; don't cover it (macOS throttles occluded windows).
import puppeteer from 'puppeteer-core';

const [quality = 'high', url = 'http://localhost:5191/', walkArg = '40'] = process.argv.slice(2);
const WALK = +walkArg * 1000;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: false, defaultViewport: null, protocolTimeout: 900000,
  args: [process.env.FULL ? '--start-fullscreen' : '--window-size=1470,920', '--window-position=0,0', '--ignore-gpu-blocklist', '--no-first-run', '--no-default-browser-check'],
});
const [page] = await browser.pages();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.evaluateOnNewDocument((q, drs) => {
  localStorage.setItem('explorer.quality', q);
  if (drs === '0') localStorage.setItem('explorer.drs', '0'); else localStorage.removeItem('explorer.drs');
}, quality, process.env.DRS ?? '');
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 200 });
const info = await page.evaluate(() => { window.game.startFreeRoam(); return { dpr: devicePixelRatio, w: innerWidth, h: innerHeight, sh: screen.height }; });
console.log(`window ${info.w}x${info.h} css px at ${info.dpr}x${process.env.DRS === '0' ? ', dynamic resolution off' : ''}`);
if (process.env.FULL && info.h < info.sh * 0.85) console.log('WARNING: not fullscreen (macOS sometimes ignores --start-fullscreen); run it again');

// GOVLOG=1: log every resolution-governor judgement (window stats and what it decided)
if (process.env.GOVLOG) await page.evaluate(() => {
  const gov = window.game.graphics.governor, orig = gov.decide.bind(gov);
  window.__govlog = [];
  gov.decide = (med, p90, mean) => { const before = gov.scale; const d = orig(med, p90, mean); window.__govlog.push([+gov.time.toFixed(0), +med.toFixed(1), +p90.toFixed(1), +mean.toFixed(2), before, d ? JSON.stringify(d) : '', gov.goodWindows]); return d; };
});
// In-page helpers: frame recorder (callback gaps + rAF timestamps + render scale), key events.
await page.evaluate(() => {
  const g = window.game;
  window.__key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, bubbles: true }));
  window.__rec = (ms, perFrame) => new Promise((res) => {
    const t = [], v = [], s = []; let last = performance.now(), lastTs = 0, n = 0; const t0 = last;
    const tick = (ts) => {
      const now = performance.now();
      if (n++ > 3) { t.push(now - last); v.push(ts - lastTs); s.push(g.graphics.renderScale()); }
      last = now; lastTs = ts;
      perFrame?.(now - t0);
      if (now - t0 < ms) requestAnimationFrame(tick); else res({ t, v, s, size: `${innerWidth}x${innerHeight}` });
    };
    requestAnimationFrame(tick);
  });
  // steer the camera (as a mouse would) towards each waypoint in turn while W + Shift are held
  window.__run = (route, ms) => {
    g.player.teleport(route[0][0], route[0][1]);
    g.follow.reset(g.player);
    let i = 1, stuck = 0, lastP = g.player.position.clone(), lastCheck = 0;
    __key('KeyW', true); __key('ShiftLeft', true);
    return __rec(ms, (el) => {
      const p = g.player.position, [x, z] = route[i];
      if (Math.hypot(x - p.x, z - p.z) < 3) i = (i + 1) % route.length;
      const want = Math.atan2(-(route[i][0] - p.x), -(route[i][1] - p.z));
      let d = want - g.follow.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      g.follow.yaw += d * 0.12; g.follow.goalYaw = g.follow.yaw;
      if (el - lastCheck > 2000) { // walked into something: skip to the next waypoint, as a player would go round
        if (p.distanceTo(lastP) < 2) { stuck++; g.player.teleport(x, z); }
        lastP.copy(p); lastCheck = el;
      }
    }).then((r) => { __key('KeyW', false); __key('ShiftLeft', false); r.stuck = stuck; return r; });
  };
});
const ROUTE = [[69.7, -27.8], [40, -30], [0, -30], [-30, -10], [-20, 20], [30, 25], [60, 10]];
const sum = ({ t, v, s, stuck, size }) => {
  const sorted = [...t].sort((a, b) => a - b), total = t.reduce((a, b) => a + b, 0);
  return {
    fps: +((t.length * 1000) / total).toFixed(1),
    // missed: refreshes the frame wasn't ready for (rAF timestamp gaps over 1.5 refreshes), i.e.
    // visible stutter; vsync: gaps under 18 ms (also counts mere timestamp jitter of a ms or two)
    missed: `${((100 * v.filter((x) => x > 25).length) / v.length).toFixed(2)}%`,
    vsync: `${((100 * v.filter((x) => x < 18).length) / v.length).toFixed(1)}%`,
    p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1), worst: +sorted.at(-1).toFixed(1),
    over33: t.filter((x) => x > 33).length,
    scale: `${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2)} (min ${Math.min(...s).toFixed(3)})`,
    // every 30 s of the section: fps @ average render scale (shows throttling as the Air heats up)
    timeline: (() => {
      const out = []; let acc = 0, n = 0, sc = 0;
      for (let i = 0; i < t.length; i++) {
        acc += t[i]; n++; sc += s[i];
        if (acc >= 30000 || i === t.length - 1) { out.push(`${((n * 1000) / acc).toFixed(1)}@${(sc / n).toFixed(2)}`); acc = 0; n = 0; sc = 0; }
      }
      return out.join(' ');
    })(),
    ...(stuck ? { stuck } : {}),
    size,
  };
};
const out = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. settle the governor standing in the park, then the dry run
await page.evaluate(() => { const g = window.game; g.player.teleport(30, -10, 1.57); g.follow.reset(g.player); return __rec(20000); });
out['run dry'] = sum(await page.evaluate((r, ms) => __run(r, ms), ROUTE, WALK));

// 2. a full shower: rain, splashes, ripples, soaked ground (as ?weather=rain starts it)
await page.evaluate(() => { const w = window.game.weather; w.setMode('rain'); w._rain = 0.85; w._wet = 1; w._overcast = 1; });
await sleep(3000);
out['run rain'] = sum(await page.evaluate((r, ms) => __run(r, ms), ROUTE, WALK));

// 3. break into the nearest kerbside car and drive the estate, steering along the road it's on
const car = await page.evaluate(async () => {
  const g = window.game, vs = g.vehicles;
  let best = null;
  for (const s of vs.slots) {
    if (s.van) continue;
    const road = g.world.roadIndex.nearest(s.x, s.z, 1, (r) => r.kind === 'minor');
    if (!road) continue;
    const len = road?.points?.length ?? 0;
    if (!best || len > best.len) best = { s, road, len };
  }
  if (!best) return null;
  const s = best.s, rx = Math.cos(s.rot), rz = -Math.sin(s.rot);
  for (const side of [1, -1]) {
    const x = s.x + rx * side * 1.55, z = s.z + rz * side * 1.55;
    if (g.world.collision.isFree(x, z, 0.4)) { g.player.teleport(x, z, s.rot); break; }
  }
  window.__road = best.road?.points?.map((p) => (Array.isArray(p) ? p : [p.x, p.z])) ?? null;
  return { id: s.id, roadPoints: window.__road?.length ?? 0 };
});
let drove = false;
if (car) {
  await sleep(400);
  await page.keyboard.down('KeyF'); await sleep(80); await page.keyboard.up('KeyF');
  await page.waitForFunction(() => window.game.vehicles.driving, { timeout: 8000 }).then(() => { drove = true; }).catch(() => {});
}
if (drove) {
  out['drive rain'] = sum(await page.evaluate((ms) => {
    const g = window.game, pts = window.__road;
    let i = 0, dir = 1, held = null;
    const steer = (code) => { if (held === code) return; if (held) __key(held, false); held = code; if (code) __key(code, true); };
    __key('KeyW', true);
    return __rec(ms, () => {
      const p = g.player.position;
      if (pts?.length > 1) {
        // the next road point ahead; at the end of the road, turn back along it
        let [x, z] = pts[i];
        if (Math.hypot(x - p.x, z - p.z) < 6) { i += dir; if (i < 0 || i >= pts.length) { dir = -dir; i += 2 * dir; } [x, z] = pts[i]; }
        const v = g.vehicles.driving, yaw = v?.state?.yaw ?? 0;
        const want = Math.atan2(-(x - p.x), -(z - p.z));
        const d = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
        steer(d > 0.08 ? 'KeyA' : d < -0.08 ? 'KeyD' : null);
      }
    }).then((r) => { __key('KeyW', false); steer(null); return r; });
  }, WALK));
} else console.log('(could not get into a car; drive section skipped)');

const st = await page.evaluate(() => ({ ...window.game.graphics.stats(), shadow: window.game.graphics.shadowCache?.stats }));
for (const [k, v] of Object.entries(out)) console.log(k.padEnd(11), JSON.stringify(v));
console.log(`final: ${st.width}x${st.height}, ${st.quality}, ${st.calls} draws, ${st.triangles} tris; shadow cache ${JSON.stringify(st.shadow)}`);
if (process.env.GOVLOG) {
  const log = await page.evaluate(() => window.__govlog);
  console.log('governor windows [t s, median, p90, trimmed mean, scale, decision, goodWindows]:');
  for (let i = 0; i < log.length; i += 1) if (log[i][5] || i % 8 === 0) console.log('  ' + JSON.stringify(log[i]));
}
if (errors.length) console.log('page errors:', errors.slice(0, 5).join(' | '));
await browser.close();
