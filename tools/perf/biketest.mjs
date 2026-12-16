// Bikes (src/game/bikes): get on one by the start, ride, steer, hop, brake, get off; the mini ramp, a
// crash that throws you off, the electric one, and it goes back to its spot. Real key presses.
// Usage: node biketest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5292/', quality = 'low', shots = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean)] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q);
  localStorage.setItem('explorer.character', 'explorer');
  localStorage.setItem('explorer.drs', '0');
}, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(name); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000, ...a) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(f, ...a)) return true; await sleep(60); } return false; };
const tap = async (k) => { await page.keyboard.down(k); await sleep(90); await page.keyboard.up(k); };
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const state = () => ev(() => { const g = window.game, v = g.vehicles.driving, s = v?.state; return v && { id: v.slot.id, x: s.x, z: s.z, yaw: s.yaw, speed: Math.hypot(s.vx, s.vz), lean: v.group.rotation.z, crank: v.crank, y: v.group.position.y }; });
const standBy = (i) => ev((i) => {
  const g = window.game, v = g.vehicles.live.get(g.bikes.ids[i]), s = v.state;
  g.player.teleport(s.x + Math.cos(s.yaw) * 0.9, s.z - Math.sin(s.yaw) * 0.9, s.yaw + Math.PI / 2);
  g.follow.reset(g.player);
}, i);
/** The bike I'm on, put down somewhere clear, facing a way, at a speed. */
const place = (x, z, yaw, speed = 0) => ev((x, z, yaw, speed) => {
  const g = window.game, v = g.vehicles.driving;
  Object.assign(v.state, { x, z, yaw, vx: -Math.sin(yaw) * speed, vz: -Math.cos(yaw) * speed, yawRate: 0, steer: 0 });
  v.ground = null; v.sync(0);
  g.follow.yaw = g.follow.goalYaw = yaw;
}, x, z, yaw, speed);

await page.click('#btn-freeroam');
await sleep(800);
await ev(() => { const g = window.game; g.startFreeRoam?.(); g.john.update = () => {}; g.onboarding.skip?.(); g.life.enabled = false; });
await sleep(800);

const bikes = await ev(() => { const g = window.game; return g.bikes.ids.map((id) => { const v = g.vehicles.live.get(id), s = v.state; return { id, clear: g.bikes.home(id), road: !!g.world.roadIndex.nearest(s.x, s.z, 0.5, (r) => r.kind !== 'path'), in: g.world.collision.insideBuilding(s.x, s.z) }; }); });
check('every bike is at its spot, not in a road or a building', bikes.length >= 5 && bikes.every((b) => b.clear && !b.road && !b.in), JSON.stringify(bikes));
await standBy(0);
check('prompt by a bike', await until(() => /get on the bike/i.test(document.getElementById('prompt').textContent)), await ev(() => document.getElementById('prompt').textContent));
await shot('parked');
await tap('KeyF');
check('F gets straight on, and you can still see yourself', await until(() => window.game.vehicles.driving?.bike && window.game.player.object.visible));

// open grass to ride on
const open = await ev(() => {
  const g = window.game, c = g.world.collision;
  for (const r of [9, 5, 3]) for (let x = -200; x < 200; x += 5) for (let z = -200; z < 200; z += 4) {
    let clear = true;
    for (let d = 0; d <= 50 && clear; d += 1.5) for (let o = -r; o <= r * 2; o += 1.5) if (!c.isFree(x + d, z + o, 1) || g.world.collision.insideBuilding(x + d, z + o) || Math.abs(g.world.heightAt(x + d, z + o)) > 0.02) { clear = false; break; }
    if (clear) return { x, z };
  }
  return null;
});
check('somewhere open to ride', !!open, JSON.stringify(open));
const EAST = -Math.PI / 2;
await place(open.x + 3, open.z, EAST);
await page.keyboard.down('KeyW');
const went = await until((x) => window.game.vehicles.driving.state.x > x, 60000, open.x + 22);
const s1 = await state();
check('W pedals it forwards', went && s1.speed > 5 && Math.abs(s1.crank - 0.9) > 1e-3, `${s1.speed.toFixed(1)} m/s`);
const held = await ev(() => {
  const g = window.game, v = g.vehicles.driving, P = g.player.character, V = g.camera.position.constructor;
  v.group.updateWorldMatrix(true, true); P.object.updateWorldMatrix(true, true);
  return ['L', 'R'].map((n) => { const h = P.rig.object.getObjectByName(`hand_${n}`).getWorldPosition(new V()); return Math.min(...[-1, 1].map((s) => v.model.grip(s, new V()).distanceTo(h))); });
});
check('hands on the bars', held.every((d) => d < 0.1), held.map((d) => d.toFixed(3)).join(' '));
await ev(() => { const f = window.game.follow; f.goalYaw = f.yaw = f.yaw + 1.2; f.idleLook = -3; });
await sleep(250);
await shot('riding');
await page.keyboard.down('KeyD');
let lean = 0;
for (let i = 0; i < 14; i++) { lean = Math.min(lean, (await state()).lean); await sleep(60); }
await shot('leaning');
await page.keyboard.up('KeyD');
const s2 = await state();
check('D turns right, leaning into it', s2.yaw < s1.yaw - 0.1 && lean < -0.08, `turned ${(s2.yaw - s1.yaw).toFixed(2)}, lean ${lean.toFixed(2)}`);
await page.keyboard.up('KeyW');
await place(open.x + 3, open.z, EAST, 5);
await page.keyboard.down('Space');
let top = 0;
for (let i = 0; i < 25; i++) { top = Math.max(top, (await state()).y); await sleep(40); }
await page.keyboard.up('Space');
check('Space hops', top > 0.2 && top < 0.9, `${top.toFixed(2)} m`);
check('and lands', await until(() => !window.game.vehicles.driving.air));
await tap('KeyX');
await page.keyboard.down('KeyS');
check('S stops it', await until(() => Math.hypot(window.game.vehicles.driving.state.vx, window.game.vehicles.driving.state.vz) < 0.8));
await page.keyboard.up('KeyS');
await tap('KeyF');
check('F gets off, standing up straight beside it', await until(() => { const g = window.game, c = g.player.character.object; return !g.vehicles.driving && c.position.length() < 1e-6 && c.rotation.x === 0 && c.rotation.z === 0; }));
await sleep(700);
const spine = await ev(() => { const q = window.game.player.character.rig.object.getObjectByName('spine').quaternion; return 2 * Math.acos(Math.min(1, Math.abs(q.w))); });
check('back straightened', spine < 0.3, spine.toFixed(2));
await shot('off');

// the mini ramp
await standBy(1);
await until(() => /get on/i.test(document.getElementById('prompt').textContent));
await tap('KeyF');
await until(() => window.game.vehicles.driving?.bike);
const ramp = await ev(() => {
  const g = window.game, q = g.world.terrain.platforms.filter((p) => typeof p.h === 'function' && p.maxX < -30).map((p) => [(p.minX + p.maxX) / 2, (p.minZ + p.maxZ) / 2]);
  return q.length === 2 ? { mid: [(q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2], to: q[1] } : null;
});
check('the mini ramp is there', !!ramp);
await place(ramp.mid[0], ramp.mid[1], Math.atan2(-(ramp.to[0] - ramp.mid[0]), -(ramp.to[1] - ramp.mid[1])), 4.2);
let high = 0, back = false;
for (let i = 0; i < 60; i++) { const s = await state(); if (!s) break; if (s.y > high) high = s.y; if (high > 0.2 && s.y < high * 0.4) back = true; if (i === 4) await shot('ramp'); await sleep(50); }
check('it rides up the ramp and rolls back down', high > 0.25 && back, `${high.toFixed(2)} m up`);
check('still on it', !!(await state()));

// a wall, flat out
const wall = await ev(() => { const g = window.game, e = g.world.entrances.find((e) => e.kind === 'shop' || e.kind === 'pub'); return { x: e.x, z: e.z, nx: e.nx, nz: e.nz }; });
await place(wall.x + wall.nx * 2.2, wall.z + wall.nz * 2.2, Math.atan2(wall.nx, wall.nz), 9.5);
check('a hard crash throws you off', await until(() => !window.game.vehicles.driving), await ev(() => document.querySelector('#toast, .toast')?.textContent || ''));
check('the bike lies where it fell; you land on your feet, outside', await until(() => { const g = window.game, v = g.vehicles.live.get(g.bikes.ids[1]), p = g.player.position; return v.group.rotation.z > 1 && g.player.grounded && !g.world.collision.insideBuilding(p.x, p.z); }));
await shot('crashed');
await ev(() => { const g = window.game, v = g.vehicles.live.get(g.bikes.ids[1]); v.touched = -1e4; const p = g.world.collision.findFreeSpot(0, 0, 0.5); g.player.teleport(p.x, p.z); });
check('left alone, it goes back to its spot', await until(() => window.game.bikes.home(window.game.bikes.ids[1])));

// the electric one
await standBy(2);
check('prompt by the electric one', await until(() => /electric bike/i.test(document.getElementById('prompt').textContent)));
await tap('KeyF');
await until(() => window.game.vehicles.driving?.type.electric);
await place(open.x + 3, open.z + 6, EAST); // (clear of the first bike, left here)
await page.keyboard.down('KeyW');
await until((x) => window.game.vehicles.driving.state.x > x, 60000, open.x + 30);
const e = await state();
check('quicker than the pedal one', e.speed > 10.5, `${e.speed.toFixed(1)} m/s`);
await ev(() => { const f = window.game.follow; f.goalYaw = f.yaw = f.yaw - 2.4; f.idleLook = -3; });
await sleep(250);
await shot('electric');
await page.keyboard.up('KeyW');
await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 1 });
await ev(() => document.body.classList.add('touch'));
await sleep(900);
check('touch buttons say Hop and Get off', await ev(() => document.getElementById('touch-jump').textContent === 'Hop' && document.getElementById('touch-f').textContent === 'Get off'));
await shot('phone');
check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
