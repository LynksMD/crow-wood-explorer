// Kicking and punching in the real game (src/game/Brawl.js, issue #43): scripted checks plus screenshots.
//   usage: node brawltest.mjs <url> <outDir>
// 1. Lano: two punches stagger him, the third floors him; he gets up; a kick floors him again
// 2. the punch: the right hand really goes out in front (the rig's hand-thrown jab)
// 3. a pedestrian: kicked over; people nearby run
// 4. the ball, outside a match: X kicks it the way you face; V is a handball
// 5. no page errors (not striking from a car, a ride or a match: src/game/brawl.test.mjs)
// Prints PASS/FAIL lines; exits 1 on a page error or a failed check.
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const [url = 'http://localhost:5310/', outDir = './results/brawl'] = process.argv.slice(2);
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
await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', 'low'); localStorage.setItem('explorer.drs', '0'); localStorage.setItem('explorer.onboarding', JSON.stringify({ v: 1, learned: {}, met: true, tasks: {}, done: true, visited: {} })); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.world && window.game.life && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000, polling: 200 });
await page.evaluate(() => window.game.startFreeRoam());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (fn, ...a) => page.evaluate(fn, ...a);
let failed = 0;
const check = (name, ok, info = {}) => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(info)); };
// midday, so everyone's out
await ev(() => { const n = window.game.night; n.setTime(n.week - n.minutes + 12 * 60); });
await sleep(1500);

/** Stand `d` m from (x, z), facing it, with the camera behind you. */
const faceUp = (x, z, d = 1.0, side = 0) => ev((x, z, d, side) => {
  const g = window.game, a = side;
  const px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d; // south of it (side 0), facing north
  g.player.teleport(px, pz, Math.atan2(-(x - px), -(z - pz)));
  const f = g.follow;
  f.reset(g.player);
  f.yaw = f.goalYaw = g.player.facing + 0.6; f.pitch = f.goalPitch = 0.25;
  f.distance = f.zoomGoal = f.currentDistance = 5;
  f.idleLook = -1e9;
  return { x: g.player.position.x, z: g.player.position.z };
}, x, z, d, side);

const lano = () => ev(() => {
  const g = window.game, n = g.npcs.find((q) => q.def.character === 'friend');
  return { x: n.object.position.x, z: n.object.position.z, reel: !!n.reel, down: !!n.down, visible: n.object.visible, controlled: n.controlled };
});

// --- 1. Lano
let L = await lano();
check('Lano is about', L.visible && !L.controlled, L);
await faceUp(L.x, L.z, 1.0);
await sleep(400);
const states = [];
for (let i = 0; i < 3; i++) {
  L = await lano();
  await faceUp(L.x, L.z, 1.0); // (step back in: he was pushed away)
  await page.keyboard.press('KeyV');
  if (i === 0) {
    await sleep(140);
    await page.screenshot({ path: `${outDir}/punch.png` });
  }
  await sleep(260);
  states.push(await lano());
  await sleep(250);
}
check('two punches stagger Lano', states[0].reel || states[1].reel, states.slice(0, 2));
check('the third punch floors him', states[2].down, states[2]);
await sleep(300);
await page.screenshot({ path: `${outDir}/floored.png` });
const said = await ev(() => window.game.life.activeLabels.map((l) => l.text));
check('he says something about it', said.length > 0, said);
await sleep(3500);
L = await lano();
check('he gets back up', !L.down, L);
await faceUp(L.x, L.z, 1.2);
await sleep(200);
await page.keyboard.press('KeyX');
await sleep(220);
await page.screenshot({ path: `${outDir}/kick.png` });
await sleep(150);
L = await lano();
check('a kick floors him', L.down, L);
await sleep(4000);

// --- 2. the punch really throws the right hand forwards (a rig without a Punch clip)
const jab = await ev(async () => {
  const g = window.game, rig = g.player.character.rig;
  if (!rig) return { skipped: 'not a rigged model' };
  const hand = rig.object.getObjectByName('hand_R') || rig.object.getObjectByName('hand_L');
  const fwd = () => {
    const p = g.player.position, h = hand.getWorldPosition(new hand.position.constructor());
    return (h.x - p.x) * -Math.sin(g.player.facing) + (h.z - p.z) * -Math.cos(g.player.facing);
  };
  g.player.teleport(g.player.position.x + 30, g.player.position.z, g.player.facing); // (nobody about to hit)
  await new Promise((r) => setTimeout(r, 400));
  const rest = fwd();
  g.input.press('KeyV');
  let most = rest;
  for (let i = 0; i < 25; i++) { await new Promise((r) => requestAnimationFrame(r)); most = Math.max(most, fwd()); }
  return { rest: +rest.toFixed(2), most: +most.toFixed(2), clip: !!rig.actions.Punch };
});
check('the punch throws the hand out in front', jab.skipped || jab.most - jab.rest > 0.25, jab);

// --- 3. a pedestrian
const w = await ev(() => {
  const g = window.game, W = g.life.walkers.walkers.filter((q) => q.mode === 'walk' || q.mode === 'pause');
  const p = g.player.position;
  W.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
  if (W[0]) W[0].brawlTest = true; // (the list reshuffles as people come and go: find them by this)
  return W[0] ? { x: W[0].x, z: W[0].z, n: W.length } : null;
});
if (!w) check('a pedestrian to kick', false, { none: true });
else {
  // walk them up to you: hold them still and stand next to them
  await ev(() => { const q = window.game.life.walkers.walkers.find((o) => o.brawlTest); q.mode = 'pause'; q.t = 0; q.pauseFor = 30; });
  const now = await ev(() => { const q = window.game.life.walkers.walkers.find((o) => o.brawlTest); return { x: q.x, z: q.z }; });
  await faceUp(now.x, now.z, 1.1);
  await sleep(300);
  await page.keyboard.press('KeyX');
  await sleep(450);
  const after = await ev(() => {
    const g = window.game, q = g.life.walkers.walkers.find((o) => o.brawlTest);
    return { mode: q?.mode, fallBack: q?.fallBack, alarm: g.life._alarm?.kind || null, fight: !!g.life.fight, x: q?.x, z: q?.z };
  });
  const through = await ev((a, b) => window.game.world.collision.crossesWall(a.x, a.z, b.x, b.z), now, after);
  await page.screenshot({ path: `${outDir}/pedestrian.png` });
  check('a kicked pedestrian goes down on their back', after.mode === 'down' && after.fallBack, after);
  check('a fight alarm goes out to passers-by', after.fight, after);
  check('not knocked through a fence or wall', !through, { from: now, to: { x: after.x, z: after.z } });
  await sleep(4000);
  const up = await ev(() => window.game.life.walkers.walkers.find((o) => o.brawlTest)?.mode);
  check('they get up and run off', up === 'flee' || up === 'walk' || up === undefined, { up });
}

// --- 4. the ball outside a match
const b0 = await ev(() => { const g = window.game, b = g.football.ball; b.place(g.football.home[0], g.football.home[1]); return { x: b.position.x, z: b.position.z, inMatch: g.football.inMatch }; });
await sleep(800);
await faceUp(b0.x, b0.z, 0.8, 1.2);
await sleep(300);
const facing = await ev(() => window.game.player.facing);
await page.keyboard.press('KeyX');
await sleep(80);
const kicked = await ev(() => { const v = window.game.football.ball.velocity; return { vx: v.x, vz: v.z, speed: Math.hypot(v.x, v.z) }; });
const along = (kicked.vx * -Math.sin(facing) + kicked.vz * -Math.cos(facing)) / (kicked.speed || 1);
check('X kicks the ball, the way you face', !b0.inMatch && kicked.speed > 5 && along > 0.8, { ...kicked, along: +along.toFixed(2) });
await sleep(3000);
await ev(() => { const g = window.game, b = g.football.ball; b.place(g.football.home[0], g.football.home[1]); });
await sleep(800);
await faceUp(b0.x, b0.z, 0.8, 1.2);
await sleep(300);
await page.keyboard.press('KeyV');
await sleep(80);
const knocked = await ev(() => { const v = window.game.football.ball.velocity; return { speed: Math.hypot(v.x, v.z), pop: document.getElementById('ob-pop')?.textContent }; });
check('V at the ball is a soft handball', knocked.speed > 1.5 && knocked.speed < kicked.speed && /handball/i.test(knocked.pop || ''), knocked);

check('no page errors', errors.length === 0, { errors: errors.slice(0, 5) });
await browser.close();
process.exit(failed ? 1 : 0);
