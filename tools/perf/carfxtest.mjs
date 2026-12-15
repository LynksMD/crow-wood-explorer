// Driving feel playtest (see src/game/Vehicles.js, carFx.js): drift score + skid marks + smoke,
// brake / reversing lights, shoving a parked car, knocking a bin flying, air off the park mound,
// frame times while drifting, page errors. Keys are pressed through the game's own input.
// Usage: node carfxtest.mjs [url] [quality]   (best against a `vite preview` build, not the dev server)
// Screenshots: $TMPDIR/carfx-*.jpg
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5241/', quality = 'medium'] = process.argv.slice(2);
const dir = path.join(os.tmpdir(), 'carfx-');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--ignore-gpu-blocklist', '--window-size=1280,760'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push('console: ' + m.text()); });
await page.setViewport({ width: 1280, height: 760 });
await page.evaluateOnNewDocument((q) => localStorage.setItem('explorer.quality', q), quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
await page.evaluate(() => window.game.startFreeRoam());
await sleep(800);
const ev = (fn, ...a) => page.evaluate(fn, ...a);
const results = [];
const check = (name, ok, info = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${info}`); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${info}`); };

await ev(() => {
  const g = window.game, vs = g.vehicles;
  window.__pops = [];
  const hud = vs.hud;
  const orig = hud.pop.bind(hud);
  hud.pop = (t, k) => { window.__pops.push(t); orig(t, k); };
  window.__frames = [];
  let last = performance.now();
  const tick = () => { const n = performance.now(); window.__frames.push(n - last); last = n; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  // get into a car in a quiet spot: the kerb car nearest to the open road at Barnes Road
  const s = vs.slots[434] || vs.slots[0];
  g.player.teleport(s.x, s.z + 3, s.rot);
  const v = vs.vehicle(s.id); v.locked = false; vs.enter(v);
  window.__place = (x, z, yaw, speed) => {
    const st = vs.driving.state;
    Object.assign(st, { x, z, yaw, vx: -Math.sin(yaw) * speed, vz: -Math.cos(yaw) * speed, yawRate: 0, steer: 0, drift: 0 });
    vs.driving.ground = null;
  };
});
const keys = (add, del = []) => ev((a, d) => { const k = window.game.input.keys; a.forEach((x) => k.add(x)); d.forEach((x) => k.delete(x)); }, add, del);
const allUp = () => keys([], ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space']);

// 1. drift on an open stretch: find a spot with 40 m of free space around
const open = await ev(() => {
  const g = window.game, col = g.world.collision;
  for (let r = 0; r < 400; r += 7) {
    for (let a = 0; a < 6.28; a += 0.5) {
      const x = 80 + Math.cos(a) * r, z = 60 + Math.sin(a) * r;
      let ok = true;
      for (let dx = -22; dx <= 22 && ok; dx += 4) for (let dz = -22; dz <= 22 && ok; dz += 4) if (!col.isFree(x + dx, z + dz, 1.2) || g.world.heightAt(x + dx, z + dz) !== 0 || col.insideBuilding(x + dx, z + dz)) ok = false;
      if (ok) return { x, z };
    }
  }
  return null;
});
check('found an open area', !!open, JSON.stringify(open));
await ev((o) => window.__place(o.x, o.z + 18, 0, 17), open);
const skid0 = await ev(() => window.game.vehicles.fx.skidNext);
await keys(['KeyD', 'Space']);
await sleep(300);
await keys(['KeyW'], ['Space']);
let smokeMax = 0;
for (let i = 0; i < 10; i++) { await sleep(100); smokeMax = Math.max(smokeMax, await ev(() => window.game.vehicles.fx.smoke.live)); if (i === 4) await page.screenshot({ path: dir + 'drift.jpg', quality: 70, type: 'jpeg' }); }
const midDrift = await ev(() => window.game.vehicles.combo.pts);
// brake to a stop: the slide ends, and the score banks 0.6 s later (unless it hits something hard)
await keys(['KeyS'], ['KeyW', 'KeyA', 'KeyD', 'Space']);
for (let i = 0; i < 30 && !(await ev(() => window.__pops.some((p) => /^(Drift|Crashed)/.test(p)))); i++) await sleep(100);
await allUp();
const d = await ev(() => ({ skid: window.game.vehicles.fx.skidNext, pops: [...window.__pops], best: window.game.vehicles.best, dash: document.getElementById('dash').textContent }));
check('drift lays skid marks', d.skid - skid0 > 10, `${d.skid - skid0} segments`);
check('drift makes smoke', smokeMax > 5, `${smokeMax} particles`);
check('drift scores (counts up, then banks as a pop-up)', midDrift > 0 && d.pops.some((p) => p.startsWith('Drift')), `mid ${Math.round(midDrift)} pops ${JSON.stringify(d.pops)}`);
await page.screenshot({ path: dir + 'skids.jpg', quality: 70, type: 'jpeg' });

// 2. brake lights
await ev((o) => window.__place(o.x, o.z, 0, 12), open);
await keys(['KeyS']);
await sleep(200);
const lit = await ev(() => window.game.vehicles.driving.lights.visible);
await sleep(1500);
const rev = await ev(() => ({ vis: window.game.vehicles.driving.lights.visible, white: window.game.vehicles.driving.lights.material === window.game.vehicles.fx.lights.reverse }));
await page.screenshot({ path: dir + 'reverse.jpg', quality: 70, type: 'jpeg' });
await allUp();
check('brake lights on when braking', lit);
check('reversing lights when reversing', rev.vis && rev.white, JSON.stringify(rev));

// 3. shunt a parked car: line up behind one with free road behind it
const target = await ev(() => {
  const g = window.game, vs = g.vehicles, col = g.world.collision;
  const { fitsAt } = window.__sim || {};
  for (const s of vs.slots) {
    if (vs.live.has(s.id) || s.van) continue;
    for (const side of [1, -1]) {
      // come at it side-on from the road: 9 m out, heading at its door
      const fx = Math.cos(s.rot) * side, fz = -Math.sin(s.rot) * side;
      const x = s.x + fx * 9, z = s.z + fz * 9;
      let clear = true;
      for (let t = 3; t <= 11; t += 1) if (!col.isFree(s.x + fx * t, s.z + fz * t, 1) || col.insideBuilding(s.x + fx * t, s.z + fz * t)) clear = false;
      if (clear && !col.crossesWall(x, z, s.x, s.z)) return { id: s.id, x, z, yaw: Math.atan2(fx, fz), sx: s.x, sz: s.z };
    }
  }
  return null;
});
check('found a car to shunt', !!target);
if (target) {
  await ev((t) => window.__place(t.x, t.z, t.yaw, 9), target);
  await sleep(1800);
  const r = await ev((t) => { const v = window.game.vehicles.live.get(t.id); return v ? { moved: Math.hypot(v.state.x - t.sx, v.state.z - t.sz), locked: v.locked } : null; }, target);
  await page.screenshot({ path: dir + 'shunt.jpg', quality: 70, type: 'jpeg' });
  check('parked car shoved', r && r.moved > 0.5, JSON.stringify(r));
}

// 4. knock a bin: find one with a clear run-up
const bin = await ev(() => {
  const g = window.game, col = g.world.collision;
  for (const b of g.world.bins) {
    for (let a = 0; a < 6.28; a += 0.4) {
      const dx = Math.cos(a), dz = Math.sin(a);
      let clear = true;
      for (let t = 1.6; t <= 12; t += 0.8) if (!col.isFree(b.x + dx * t, b.z + dz * t, 1.0) || col.insideBuilding(b.x + dx * t, b.z + dz * t)) { clear = false; break; }
      if (clear && !col.crossesWall(b.x + dx * 12, b.z + dz * 12, b.x, b.z)) return { id: b.id, x: b.x + dx * 11, z: b.z + dz * 11, yaw: Math.atan2(dx, dz) };
    }
  }
  return null;
});
check('found a reachable bin', !!bin, bin ? `bin ${bin.id}` : `of ${await ev(() => window.game.world.bins.length)}`);
if (bin) {
  await ev((b) => window.__place(b.x, b.z, b.yaw, 10), bin);
  await sleep(1500);
  const r = await ev((b) => ({ knocked: window.game.world.bins[b.id].knocked, flying: window.game.vehicles.bins.flying.length }), bin);
  await page.screenshot({ path: dir + 'bin.jpg', quality: 70, type: 'jpeg' });
  check('bin knocked flying', r.knocked, JSON.stringify(r));
}

// 5. airtime over the biggest mound
const mound = await ev(() => {
  const sh = [...(window.game.world.terrain?.shapes || [])].filter((s) => s.height > 0).sort((a, b) => b.height - a.height)[0];
  return sh ? { x: sh.x, z: sh.z, r: sh.radius, h: sh.height } : null;
});
check('there is a mound', !!mound, JSON.stringify(mound));
if (mound) {
  let best = null;
  for (const a of [0, 1.57, 3.14, 4.71, 0.8, 2.4]) {
    const x = mound.x + Math.cos(a) * (mound.r + 14), z = mound.z + Math.sin(a) * (mound.r + 14);
    const yaw = Math.atan2(-(mound.x - x), -(mound.z - z));
    await ev((p) => { window.__air = { max: 0, landed: null }; window.__place(p.x, p.z, p.yaw, 22); }, { x, z, yaw });
    await keys(['KeyW']);
    for (let i = 0; i < 25; i++) {
      await sleep(60);
      await ev(() => { const v = window.game.vehicles.driving; if (v.air) window.__air.max = Math.max(window.__air.max, v.airTime); window.__air.y = Math.max(window.__air.y || 0, v.ground); });
    }
    await allUp();
    const r = await ev(() => window.__air);
    if (!best || r.max > best.max) best = { ...r, a };
    if (r.max > 0.3) break;
  }
  check('airtime off the mound', best.max > 0.1, JSON.stringify(best));
}

// 6. frame times while drifting about
await ev(() => { window.__frames = []; });
await ev((o) => window.__place(o.x, o.z + 18, 0, 15), open);
for (let i = 0; i < 6; i++) {
  await keys(['KeyW', i % 2 ? 'KeyA' : 'KeyD', 'Space'], ['KeyA', 'KeyD']);
  await sleep(250);
  await keys(['KeyW', i % 2 ? 'KeyA' : 'KeyD'], ['Space']);
  await sleep(700);
}
await allUp();
const ft = await ev(() => { const f = window.__frames.slice(5).sort((a, b) => a - b); return { n: f.length, p50: f[Math.floor(f.length / 2)], p95: f[Math.floor(f.length * 0.95)], max: f[f.length - 1] }; });
check('frame times while drifting', ft.p95 < 50, JSON.stringify(ft));
check('no page errors', errors.length === 0, JSON.stringify(errors.slice(0, 5)));
await browser.close();
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
process.exitCode = results.some((r) => r.startsWith('FAIL')) ? 1 : 0;
