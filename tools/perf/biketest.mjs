// Bikes (src/game/bikes): they're only by shop, chippy and pub doors and at the skate pad; get on a
// push bike, ride, steer, hop, brake, get off; the mini ramp, a crash that throws you off, it goes
// back to its spot; a Sur-Ron (quicker, and a wheelie), hot-wiring a moped. Real key presses.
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
const state = () => ev(() => { const g = window.game, v = g.vehicles.driving, s = v?.state; return v && { id: v.slot.id, x: s.x, z: s.z, yaw: s.yaw, speed: Math.hypot(s.vx, s.vz), lean: v.group.rotation.z, crank: v.crank, y: v.group.position.y - (g.world.terrain?.ground?.(s.x, s.z) ?? 0) }; }); // (y: above the ground)
const standBy = (i) => ev((i) => {
  const g = window.game, v = g.vehicles.live.get(i >= 2900 ? i : g.bikes.ids[i]), s = v.state;
  // (on the pavement side: the other side of a bike parked by a shop is its wall)
  const k = g.world.collision.insideBuilding(s.x + Math.cos(s.yaw) * 0.9, s.z - Math.sin(s.yaw) * 0.9) ? -1 : 1;
  g.player.teleport(s.x + Math.cos(s.yaw) * 0.9 * k, s.z - Math.sin(s.yaw) * 0.9 * k, s.yaw + (k * Math.PI) / 2);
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
// (the Sur-Rons' owners sit on them: out of it for this test, ownertest.mjs has them)
await ev(() => { const g = window.game; for (const o of g.owners.list) { g.owners.knockOut(o); o.downT = -1e9; } });

const bikes = await ev(() => { const g = window.game; return g.bikes.ids.map((id) => { const v = g.vehicles.live.get(id), s = v.state; return { id, clear: g.bikes.home(id), road: !!g.world.roadIndex.nearest(s.x, s.z, 0.5, (r) => r.kind === 'major' || r.kind === 'minor'), in: g.world.collision.insideBuilding(s.x, s.z) }; }); });
check('every bike is at its spot, not in a road or a building', bikes.length >= 5 && bikes.every((b) => b.clear && !b.road && !b.in), JSON.stringify(bikes));
const where = await ev(() => {
  const g = window.game, cfg = g.config.bikes, out = { door: 0, near: 0, pad: 0, far: [], missed: g.bikes.missed, kinds: {} };
  const pad = g.config.extras.find((e) => e.type === 'shelter'), padAt = g.projection.toLocal(pad.lat, pad.lon);
  for (const id of g.bikes.ids) {
    const b = cfg[id - 2900], v = g.vehicles.live.get(id), s = v.state;
    out.kinds[v.type.kind] = (out.kinds[v.type.kind] || 0) + 1;
    if (b.door) {
      out.door++;
      const e = g.world.entrances.find((d) => d.id === b.door), d = Math.hypot(e.x - s.x, e.z - s.z);
      if (d < 7 && d > 1) out.near++; else out.far.push(`${b.note}: ${d.toFixed(1)} m`);
      // stood beside it on the pavement side, F gets on the bike (not into the shop)
      const ox = s.x - e.x, oz = s.z - e.z, k = (ox * e.nx + oz * e.nz) > 0 ? 1 : -1;
      const px = s.x + e.nx * k * 0.75, pz = s.z + e.nz * k * 0.75;
      const door = g.interiors.doorNear?.({ x: px, z: pz });
      if (door) out.far.push(`${b.note}: in the door's way`);
    } else if (Math.hypot(padAt.x - s.x, padAt.z - s.z) < 25) out.pad++;
    else out.far.push(b.note);
  }
  return out;
});
check('they\'re all by a shop, chippy or pub door (beside it, not in it) or at the skate pad', where.door === where.near && where.near + where.pad === bikes.length && !where.far.length && !where.missed.length, JSON.stringify(where));
check('push bikes, Sur-Rons, Talarias, mopeds and motorbikes', ['pedal', 'surron', 'talaria', 'moped', 'motorbike'].every((k) => where.kinds[k] > 0), JSON.stringify(where.kinds));
if (shots) {
  // each kind parked, for a look
  for (const kind of ['surron', 'talaria', 'moped', 'motorbike']) {
    await ev((kind) => {
      const g = window.game, id = g.bikes.ids.find((i) => g.vehicles.live.get(i).type.kind === kind), s = g.vehicles.live.get(id).state;
      // (from the pavement side, three-quarters on, facing it: forward is (-sin, -cos) of yaw)
      let a = s.yaw + Math.PI / 2 + 0.5;
      if (g.world.collision.insideBuilding(s.x + Math.sin(a) * 2.6, s.z + Math.cos(a) * 2.6)) a = s.yaw - Math.PI / 2 - 0.5;
      const px = s.x + Math.sin(a) * 2.6, pz = s.z + Math.cos(a) * 2.6, yaw = Math.atan2(px - s.x, pz - s.z);
      g.player.teleport(px, pz, yaw);
      g.follow.reset(g.player); g.follow.yaw = g.follow.goalYaw = yaw;
    }, kind);
    await sleep(900);
    await shot(`parked-${kind}`);
  }
}
await standBy(0);
check('prompt by a bike', await until(() => /get on the bike/i.test(document.getElementById('prompt').textContent)), await ev(() => document.getElementById('prompt').textContent));
await shot('parked');
await tap('KeyF');
check('F gets straight on, and you can still see yourself', await until(() => window.game.vehicles.driving?.bike && window.game.player.object.visible));

// open grass to ride on
const open = await ev(() => {
  const g = window.game, c = g.world.collision, G = (x, z) => g.world.terrain?.ground?.(x, z) ?? 0; // (open grass: no ramps or steps on it, and near level)
  for (const r of [9, 5, 3]) for (let x = -200; x < 200; x += 5) for (let z = -200; z < 200; z += 4) {
    let clear = true;
    for (let d = 0; d <= 50 && clear; d += 1.5) for (let o = -r; o <= r * 2; o += 1.5) if (!c.isFree(x + d, z + o, 1) || g.world.collision.insideBuilding(x + d, z + o) || Math.abs(g.world.heightAt(x + d, z + o) - G(x + d, z + o)) > 0.02 || Math.abs(G(x + d, z + o) - G(x, z)) > 0.6) { clear = false; break; }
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
// a push bike wheelies too: pedal and hold Space (and a quick tap of Space while pedalling still hops)
await place(open.x + 3, open.z, EAST, 5);
await page.keyboard.down('KeyW');
await sleep(250);
await page.keyboard.down('Space');
check('a push bike wheelies: pedal and hold Space', await until(() => window.game.vehicles.driving?.wheelie.a > 0.3, 3000));
check('the wheelie meter shows', await ev(() => document.getElementById('wheelie-meter').classList.contains('show')));
await page.keyboard.up('Space');
check('let go of Space and the front comes down', await until(() => window.game.vehicles.driving?.wheelie.a === 0, 4000));
await place(open.x + 3, open.z, EAST, 5);
await sleep(200);
await tap('Space');
check('a tap of Space while pedalling hops', await until(() => window.game.vehicles.driving?.air, 1500));
await page.keyboard.up('KeyW');
await until(() => !window.game.vehicles.driving.air);
check('and the meter goes', await until(() => !document.getElementById('wheelie-meter').classList.contains('show'), 3000));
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
check('and stops sliding', await until(() => { const s = window.game.vehicles.live.get(window.game.bikes.ids[1]).state; return !s.vx && !s.vz; }, 3000));
await ev(() => { const g = window.game, v = g.vehicles.live.get(g.bikes.ids[1]); v.touched = -1e4; const p = g.world.collision.findFreeSpot(0, 0, 0.5); g.player.teleport(p.x, p.z); });
check('left alone, it goes back to its spot', await until(() => window.game.bikes.home(window.game.bikes.ids[1])));

// a Sur-Ron
const surron = await ev(() => { const g = window.game; return g.bikes.ids.find((i) => g.vehicles.live.get(i).type.kind === 'surron'); });
await standBy(surron);
check('prompt by the Sur-Ron', await until(() => /get on the Sur-Ron/.test(document.getElementById('prompt').textContent)), await ev(() => document.getElementById('prompt').textContent));
await tap('KeyF');
await until(() => window.game.vehicles.driving?.type.kind === 'surron');
await place(open.x + 3, open.z + 6, EAST); // (clear of the first bike, left here)
await page.keyboard.down('KeyW');
await until((x) => window.game.vehicles.driving.state.x > x, 60000, open.x + 30);
const e = await state();
check('quicker than the pedal one', e.speed > 12, `${e.speed.toFixed(1)} m/s`);
await ev(() => { const f = window.game.follow; f.goalYaw = f.yaw = f.yaw - 2.4; f.idleLook = -3; });
await sleep(250);
await shot('surron');
// a wheelie: Space with W lifts the front; feather W to hold it, A/D keep it upright; let go and it comes down
await place(open.x + 3, open.z + 6, EAST, 8);
await page.keyboard.down('Space');
const up = await until(() => window.game.vehicles.driving?.wheelie.a > 0.4, 4000);
const wh = await ev(() => { const v = window.game.vehicles.driving; return { a: v.wheelie.a, chassis: v.chassis.rotation.x, front: v.model.grip(1, new (window.game.camera.position.constructor)()).y - v.group.position.y }; });
check('Space and W: the front comes up (the rider with it)', up && wh.chassis > 0.35 && wh.front > 1.15, JSON.stringify(wh));
await page.keyboard.up('KeyW');
let wheelieT = 0, leaned = 0, dashSaid = false;
for (let i = 0; i < 60; i++) {
  const w = await ev(() => { const w = window.game.vehicles.driving?.wheelie; return w ? { a: w.a, lean: w.lean + w.lv * 0.3 } : { a: 0, lean: 0 }; });
  if (w.a > 0.25) { wheelieT++; if (w.a > 0.6) await page.keyboard.up('KeyW'); } else await page.keyboard.down('KeyW');
  // A/D against the lean, the way you'd keep it upright
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  if (Math.abs(w.lean) > 0.05) { await page.keyboard.down(w.lean > 0 ? 'KeyA' : 'KeyD'); leaned++; }
  if (i === 20) await shot('wheelie');
  if (!dashSaid && i % 5 === 4) dashSaid = await ev(() => /Wheelie [\d.]+ s · \d+ m/.test(document.getElementById('dash').textContent));
  await sleep(40);
}
await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
await page.keyboard.up('KeyW');
console.log(`  (caught ${leaned} leans)`);
check('feathering W holds it up, and the dash counts it (time and distance)', wheelieT > 25 && dashSaid, `${wheelieT} frames up`);
await page.keyboard.up('Space');
check('let go and it comes back down', await until(() => window.game.vehicles.driving?.wheelie.a === 0, 4000));
check("you're still on it", await ev(() => window.game.vehicles.driving?.type.kind === 'surron'));
await page.keyboard.down('KeyS');
await until(() => Math.hypot(window.game.vehicles.driving.state.vx, window.game.vehicles.driving.state.vz) < 0.8);
await page.keyboard.up('KeyS');
await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 1 });
await ev(() => document.body.classList.add('touch'));
await sleep(900);
check('touch buttons say Wheelie and Get off on it', await ev(() => document.getElementById('touch-jump').textContent === 'Wheelie' && document.getElementById('touch-f').textContent === 'Get off'));
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
await ev(() => document.body.classList.remove('touch'));
await tap('KeyF');
await until(() => !window.game.vehicles.driving);

// a moped: hot-wire it first
const moped = await ev(() => { const g = window.game; return g.bikes.ids.find((i) => g.vehicles.live.get(i).type.kind === 'moped'); });
await standBy(moped);
check('a moped has to be hot-wired', await until(() => /hot-wire the moped/.test(document.getElementById('prompt').textContent)), await ev(() => document.getElementById('prompt').textContent));
await tap('KeyF');
check('hot-wiring…', await until(() => window.game.vehicles.breakIn?.v.type.kind === 'moped', 3000));
check('…and on, the engine running', await until(() => window.game.vehicles.driving?.type.kind === 'moped' && !!window.game.vehicles.engine, 6000));
await place(open.x + 3, open.z + 6, EAST);
await page.keyboard.down('KeyW');
await sleep(2500);
const m = await state();
check('it goes', m.speed > 6, `${m.speed.toFixed(1)} m/s`);
await page.keyboard.up('KeyW');
await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 1 });
await ev(() => document.body.classList.add('touch'));
await sleep(900);
check('touch buttons say Wheelie and Get off on a moped too', await ev(() => document.getElementById('touch-jump').textContent === 'Wheelie' && document.getElementById('touch-f').textContent === 'Get off'));
await page.keyboard.down('KeyS');
await until(() => Math.hypot(window.game.vehicles.driving.state.vx, window.game.vehicles.driving.state.vz) < 0.8);
await page.keyboard.up('KeyS');
await tap('KeyF');
check('off the moped; it stays unlocked', await until(() => { const g = window.game; return !g.vehicles.driving && g.vehicles.live.get(g.bikes.ids.find((i) => g.vehicles.live.get(i).type.kind === 'moped')).locked === false; }));
await ev(() => document.body.classList.remove('touch'));
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
await standBy(0);
await sleep(300);
await tap('KeyF');
await until(() => window.game.vehicles.driving?.bike);
await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 1 });
await ev(() => document.body.classList.add('touch'));
await sleep(900);
check('touch buttons say Hop and Get off', await ev(() => document.getElementById('touch-jump').textContent === 'Hop' && document.getElementById('touch-f').textContent === 'Get off'));
await shot('phone');
check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
