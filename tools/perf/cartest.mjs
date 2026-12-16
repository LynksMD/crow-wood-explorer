// Cars: break into a parked car, drive, steer, crash, get out, get back in, back onto the road.
// Real key presses in headless Chrome. Usage: node cartest.mjs [url] [quality]
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5240/', quality = 'low'] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = async (keys, ms) => { for (const k of keys) await page.keyboard.down(k); await sleep(ms); for (const k of keys) await page.keyboard.up(k); };
const tap = async (k) => { await page.keyboard.down(k); await sleep(60); await page.keyboard.up(k); };

await page.click('#btn-freeroam');
if (await page.$('#btn-pick')) { await page.waitForSelector('#btn-pick', { visible: true }).catch(() => {}); await page.click('#btn-pick').catch(() => {}); }
await sleep(800);
await ev(() => window.game.startFreeRoam?.());
await sleep(300);

// 1. stand at the driver's door of a kerbside car (the one nearest the middle of a long straight road)
const target = await ev(() => {
  const g = window.game, vs = g.vehicles;
  const roads = g.world.features.roads.filter((r) => r.kind === 'minor');
  let best = null;
  for (const s of vs.slots) {
    if (s.van) continue;
    const n = g.world.roadIndex.nearest(s.x, s.z, 1, (r) => r.kind === 'minor');
    if (!n) continue; // driveway car
    const d = Math.hypot(s.x - g.player.position.x, s.z - g.player.position.z);
    if (!best || d < best.d) best = { s, d };
  }
  const s = best.s;
  const rx = Math.cos(s.rot), rz = -Math.sin(s.rot);
  // whichever side is free
  for (const side of [1, -1]) {
    const x = s.x + rx * side * 1.55, z = s.z + rz * side * 1.55;
    if (g.world.collision.isFree(x, z, 0.4)) { g.player.teleport(x, z, s.rot); break; }
  }
  return { id: s.id, x: s.x, z: s.z, rot: s.rot, roads: roads.length };
});
await sleep(400);
let prompt = await ev(() => document.getElementById('prompt').textContent);
check('prompt offers to break in', /break into the car/.test(prompt), JSON.stringify(prompt));

// 2. F: jiggle the door, then you're in
await tap('KeyF');
await sleep(300);
check('breaking in', await ev(() => !!window.game.vehicles.breakIn));
await sleep(1500);
const inCar = await ev(() => ({ id: window.game.vehicles.driving?.slot.id, visible: window.game.player.object.visible }));
check('in the car', inCar.id === target.id && !inCar.visible, JSON.stringify(inCar));
check('parked copy hidden and its colliders off', await ev((id) => {
  const vs = window.game.vehicles;
  return vs.instances.get(id)?.length > 0 && vs.instances.get(id).every((it) => it.mesh.instanceMatrix.array[it.index * 16] === 0) && vs.slots[id].colliders.every((c) => c.disabled);
}, target.id));

// 3. accelerate
const p0 = await ev(() => window.game.player.position.toArray());
await hold(['KeyW'], 2500);
const after = await ev(() => ({ p: window.game.player.position.toArray(), v: window.game.vehicles.dash, speed: window.game.player.speed, dash: document.getElementById('dash').textContent, fps: window.game.perf?.fps }));
const moved = Math.hypot(after.p[0] - p0[0], after.p[2] - p0[2]);
check('drives forward', moved > 8, `${moved.toFixed(1)} m in 2.5 s, ${after.speed.toFixed(1)} m/s`);
check('speedo shows mph', /\d+\s*mph/i.test(after.dash), JSON.stringify(after.dash));
check('player rides along', await ev(() => { const g = window.game, s = g.vehicles.driving.state; return Math.hypot(g.player.position.x - s.x, g.player.position.z - s.z) < 0.01; }));

// 4. steer right
const yaw0 = await ev(() => window.game.vehicles.driving.state.yaw);
await hold(['KeyW', 'KeyD'], 900);
const yaw1 = await ev(() => window.game.vehicles.driving.state.yaw);
check('D steers right (yaw goes down)', yaw1 < yaw0 - 0.2, `${yaw0.toFixed(2)} → ${yaw1.toFixed(2)}`);

// 5. never inside a building or through a wall, even flat out at one
const crash = await ev(async () => {
  const g = window.game, v = g.vehicles.driving, s = v.state, c = g.world.collision;
  // aim at the nearest building
  let found = null;
  for (let r = 6; r < 120 && !found; r += 2) for (let a = 0; a < 6.28 && !found; a += 0.1) {
    const x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r;
    if (c.insideBuilding(x, z)) found = { x, z, a, r };
  }
  if (!found) return { skipped: true };
  const sx = found.x - Math.cos(found.a) * 20, sz = found.z - Math.sin(found.a) * 20;
  const yaw = Math.atan2(-(found.x - sx), -(found.z - sz));
  Object.assign(s, { x: sx, z: sz, yaw, vx: -Math.sin(yaw) * 25, vz: -Math.cos(yaw) * 25, yawRate: 0 });
  return { found, sx, sz };
});
let inside = false;
await page.keyboard.down('KeyW');
for (let i = 0; i < 15; i++) { await sleep(100); inside ||= await ev(() => { const g = window.game, s = g.vehicles.driving.state; return g.world.collision.insideBuilding(s.x, s.z); }); }
await page.keyboard.up('KeyW');
check('flat out into a house: stops outside it', !crash.skipped && !inside, JSON.stringify(crash.found ? { r: crash.found.r } : crash));

// 6. R: back on the road
await tap('KeyR');
await sleep(300);
const onRoad = await ev(() => { const g = window.game, s = g.vehicles.driving.state; return g.world.roadIndex.isNear(s.x, s.z, 0.1); });
check('R puts the car back on a road', onRoad);

// 7. stop and get out: on your feet, somewhere free, the car stays solid
// brake until it's stopped (holding S longer would start reversing, and the car would roll on without you)
await page.keyboard.down('KeyS');
for (let i = 0; i < 40; i++) {
  await sleep(50);
  if (await ev(() => Math.hypot(window.game.vehicles.driving.state.vx, window.game.vehicles.driving.state.vz) < 0.6)) break;
}
await page.keyboard.up('KeyS');
await sleep(150);
await tap('KeyF');
await sleep(400);
const out = await ev(() => {
  const g = window.game, p = g.player.position;
  const v = [...g.vehicles.live.values()].find((v) => !v.bike);
  return { driving: !!g.vehicles.driving, visible: g.player.object.visible, free: g.world.collision.isFree(p.x, p.z, 0.38), solid: v.solid.every((c) => !c.disabled), dist: Math.hypot(p.x - v.state.x, p.z - v.state.z) };
});
check('got out', !out.driving && out.visible, JSON.stringify(out));
check('standing somewhere free, next to the car', out.free && out.dist < 4, `${out.dist.toFixed(2)} m`);

// 8. walking into the car you left: it's solid
const blocked = await ev(() => {
  const g = window.game, v = [...g.vehicles.live.values()].find((v) => !v.bike), s = v.state;
  const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
  const r = g.world.collision.resolve(s.x + fx * 0.2, s.z + fz * 0.2, 0.4);
  return Math.hypot(r.x - s.x, r.z - s.z) > 1;
});
check('the car you left is solid', blocked);

// 9. getting back in is instant (no break-in)
prompt = await ev(() => document.getElementById('prompt').textContent);
check('prompt offers to get back in', /get in the car/.test(prompt), JSON.stringify(prompt));
await tap('KeyF');
await sleep(600);
check('back in', await ev(() => !!window.game.vehicles.driving));
await tap('KeyF');
await sleep(300);

// 10. the camera went back to normal
const cam = await ev(() => ({ veh: !!window.game.follow.vehicle, zoom: window.game.follow.zoomGoal }));
check('camera back to walking mode', !cam.veh, JSON.stringify(cam));

console.log(`\n${ok.length} ok, ${fail.length} failed`);
if (errors.length) console.log('errors:\n' + errors.join('\n'));
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
