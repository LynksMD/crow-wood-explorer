// Ambient life in the real game (src/game/life): screenshots plus scripted checks.
//   usage: node lifetest.mjs <url> <quality> <outDir>
// 1. a street: traffic and pedestrians around, how much CPU Life takes per frame
// 2. the crows: sprint at the nearest flock and check it takes off (and lands again)
// 3. car theft next to walkers: they shout and run
// Prints JSON results; exits 1 on a page error or a failed check.
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const [url = 'http://localhost:5191/', quality = 'high', outDir = './results/life'] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 900000,
  args: ['--window-size=1280,800', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message); });
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('[console.error]', m.text()); } });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); localStorage.setItem('explorer.onboarded', '1'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && window.game.life && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 200 });
await page.evaluate(() => window.game.startFreeRoam());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { checks: {} };
const check = (name, ok, info) => { results.checks[name] = { ok: !!ok, info }; console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(info)); };
const view = (x, z, yaw, pitch, dist) => page.evaluate((x, z, yaw, pitch, dist) => {
  const g = window.game, f = g.follow;
  g.player.teleport(x, z, yaw);
  f.reset(g.player);
  f.yaw = f.goalYaw = yaw; f.pitch = f.goalPitch = pitch;
  f.distance = f.zoomGoal = f.currentDistance = dist;
  f.idleLook = -1e9;
}, x, z, yaw, pitch, dist);

// --- 1. a street
await view(149, 60, 0.9, 0.3, 11);
await sleep(6000);
const street = await page.evaluate(() => {
  const L = window.game.life;
  return { ...L.stats, build: L.timings.build, flocks: L.crows.flocks.length, carLanes: L.carNet.lanes.length, footLanes: L.footNet.lanes.length };
});
check('life is populated', street.walkers >= 5 && street.cars >= 3, street);
check('life costs under 1.5 ms of CPU a frame', street.ms < 1.5, { ms: +street.ms.toFixed(3) });
await page.screenshot({ path: `${outDir}/street.png` });

// --- 2. crows: stand 20 m from the nearest flock's patch (on a side with no fence or wall in
// the way), face it, sprint in
const flock = await page.evaluate(() => {
  const g = window.game, L = g.life, p = g.player.position, c = g.world.collision;
  const near = [...L.crows.flocks].sort((a, b) => Math.hypot(a.site.x - p.x, a.site.z - p.z) - Math.hypot(b.site.x - p.x, b.site.z - p.z));
  for (const f of near) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, sx = f.site.x - Math.cos(a) * 20, sz = f.site.z - Math.sin(a) * 20;
      if (c.isFree(sx, sz, 1) && !c.crossesWall(sx, sz, f.site.x, f.site.z)) return { x: f.site.x, z: f.site.z, id: f.id, sx, sz };
    }
  }
  return null;
});
if (flock) {
  const { sx, sz } = flock;
  const yaw = Math.atan2(-(flock.x - sx), -(flock.z - sz));
  await view(sx, sz, yaw, 0.25, 8);
  await sleep(3000);
  const before = await page.evaluate((id) => window.game.life.crows.flocks[id].state, flock.id);
  await page.screenshot({ path: `${outDir}/crows-feeding.png` });
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  let state = before, t = 0;
  for (; t < 60 && state !== 'air'; t++) {
    await sleep(100);
    state = await page.evaluate((id) => window.game.life.crows.flocks[id].state, flock.id);
  }
  await sleep(700);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await page.screenshot({ path: `${outDir}/crows-takeoff.png` });
  check('crows take off when you sprint at them', before === 'ground' && state === 'air', { before, state, after: `${(t / 10).toFixed(1)} s` });
  // walk away; they should settle within ~30 s
  await view(flock.x - 70, flock.z, yaw, 0.25, 8);
  let landed = false;
  for (let i = 0; i < 40 && !landed; i++) {
    await sleep(1000);
    landed = await page.evaluate((id) => ['ground', 'perch'].includes(window.game.life.crows.flocks[id].state), flock.id);
  }
  check('crows land again', landed, {});
} else check('crows exist', false, {});

// --- 3. car theft beside walkers: teleport to a parked car with walkers nearby, break in
const theft = await page.evaluate(async () => {
  const g = window.game, L = g.life;
  // a parked car with a footway lane near it
  const slots = g.vehicles.slots.filter((s) => !g.vehicles.live.has(s.id));
  let pick = null;
  for (const s of slots) {
    if (L.footNet.lanesAround(s.x, s.z, 0, 20).length >= 2) { pick = s; break; }
  }
  if (!pick) return { error: 'no slot' };
  const rx = Math.cos(pick.rot), rz = -Math.sin(pick.rot);
  g.player.teleport(pick.x + rx * 1.6, pick.z + rz * 1.6, pick.rot);
  // put three walkers on the pavement close by
  await new Promise((r) => setTimeout(r, 500));
  const lanes = L.footNet.lanesAround(pick.x, pick.z, 0, 20);
  for (let i = 0; i < 3; i++) { const l = lanes[i % lanes.length]; L.addWalker(l, l.len / 2, false); }
  return { x: pick.x, z: pick.z };
});
if (!theft.error) {
  await sleep(600);
  await page.keyboard.press('KeyF');
  await sleep(2500);
  const r = await page.evaluate((x, z) => {
    const L = window.game.life;
    const near = L.walkers.walkers.filter((w) => Math.hypot(w.x - x, w.z - z) < 40);
    return { near: near.length, fleeing: near.filter((w) => w.mode === 'flee').length, shouting: L.labels().map((l) => l.text), driving: !!window.game.vehicles.driving, alarm: !!window.game.vehicles.alarm };
  }, theft.x, theft.z);
  await page.screenshot({ path: `${outDir}/theft.png` });
  check('walkers react to the car theft', r.fleeing >= 1 && r.shouting.length >= 1, r);
  // drive off at speed through the street; any traffic you hit gets shunted, no errors
  await page.keyboard.down('KeyW');
  await sleep(4000);
  await page.keyboard.up('KeyW');
  results.drive = await page.evaluate(() => ({ cars: window.game.life.traffic.cars.map((c) => c.mode), ms: window.game.life.stats.ms }));
} else check('theft scenario set-up', false, theft);

check('no page errors', errors.length === 0, errors.slice(0, 5));
fs.writeFileSync(`${outDir}/results.json`, JSON.stringify(results, null, 2));
await browser.close();
process.exit(Object.values(results.checks).every((c) => c.ok) ? 0 : 1);
