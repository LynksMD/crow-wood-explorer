// The paper round (src/game/jobs): take it from Raj, the pedal bike rule, throwing papers, the bonus,
// the pay, and packing it in. Real key presses. Usage: node jobtest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [url = 'http://localhost:5292/', quality = 'low', shots = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean)] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message} ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.character', 'explorer'); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(name); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000, ...a) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(f, ...a)) return true; await sleep(60); } return false; };
const tap = async (k) => { await page.keyboard.down(k); await sleep(90); await page.keyboard.up(k); };
const shot = async (n) => { if (shots) await page.screenshot({ path: `${shots}/${n}.png` }); };
const prompt = () => ev(() => document.getElementById('prompt').textContent);
const pocket = () => ev(() => window.game.money.balance);
const left = () => ev(() => window.game.jobs.active?.stops.length ?? 0);

// the lobby server's copy of the doors and cars (it only pays for stops on it: server/jobs.js) is this map's
const listed = JSON.parse(fs.readFileSync(new URL('../../shared/jobSpots.json', import.meta.url), 'utf8'));
const spots = await ev(() => window.game.jobs.spots());
check('shared/jobSpots.json is up to date (if not: node tools/perf/jobspots.mjs)', JSON.stringify(spots) === JSON.stringify(listed), `${spots.doors.length / 2} doors, ${spots.cars.length / 2} cars here; ${listed.doors.length / 2}, ${listed.cars.length / 2} listed`);

await page.click('#btn-freeroam');
await sleep(800);
await ev(() => { const g = window.game; g.startFreeRoam?.(); g.john.update = () => {}; g.onboarding.skip?.(); g.life.enabled = false; });
await sleep(800);

/** In at the corner shop, up to the counter, and F. */
const atCounter = async () => {
  await ev(() => { const I = window.game.interiors; I.enter(I.entrances.find((e) => e.name === 'the corner shop')); });
  await until(() => window.game.interiors.inside && !window.game.interiors.busy);
  await ev(() => { const g = window.game, c = g.interiors.current.room.counter; g.player.teleport(c.x, c.z); });
  await until(() => /F talk to Raj/.test(document.getElementById('prompt').textContent));
  await tap('KeyF');
  await until(() => window.game.interiors.menu?.open);
};
const menu = () => ev(() => ({ open: !document.getElementById('shop-menu').hidden, brief: document.querySelector('.shop-brief').textContent, items: [...document.querySelectorAll('.shop-items button')].map((b) => b.textContent) }));
/** Presses a number and waits for the menu to change. Returns the new one. */
const choose = async (n) => {
  const was = JSON.stringify(await menu());
  await tap(`Digit${n}`);
  const t = Date.now();
  let now = await menu();
  while (JSON.stringify(now) === was && Date.now() - t < 8000) { await sleep(60); now = await menu(); }
  return now;
};
const takeJob = async () => { await atCounter(); await choose(2); await choose(1); await choose(1); await until(() => !!window.game.jobs.active); await out(); };
const out = async () => {
  await ev(() => window.game.interiors.leave());
  await until(() => !window.game.interiors.inside && !window.game.interiors.busy);
};

const before = await pocket();
await atCounter();
let m = await menu();
check('Raj: buy something, or ask about jobs', /Buy something/.test(m.items[0]) && /jobs/.test(m.items[1]) && m.items.length === 2, m.items.join(' | '));
await shot('job-ask');
m = await choose(1);
check('buying is still there', m.items.length === 8 && /lager/.test(m.items[0]), m.items[0]);
await tap('KeyF'); await sleep(300); await tap('KeyF');
await until(() => window.game.interiors.menu?.open);
m = await choose(2);
check('he has a paper round going', /Paper round.*£2\.50/.test(m.items[0]), m.items.join(' | '));
await shot('job-offer');
m = await choose(1);
check('he says it\'s pedal bikes only before you say yes', /pedal bikes only/.test(m.brief) && await ev(() => !window.game.jobs.active), m.brief);
await shot('job-brief');
m = await choose(2);
check('"Not today" goes back, no job', /Buy something/.test(m.items[0]) && await ev(() => !window.game.jobs.active));
await choose(2); await choose(1); await choose(1);
check('saying yes takes it, and costs nothing', await until(() => !!window.game.jobs.active) && await pocket() === before, await ev(() => document.getElementById('speech').textContent));
check('the menu shuts and you can move', await ev(() => !window.game.interiors.menu.open && !window.game.player.frozen));
await out();
const round = await ev(() => { const g = window.game, j = g.jobs.active, c = g.world.collision; return j.stops.map((d) => ({ x: d.x, z: d.z, nx: d.nx, nz: d.nz, in: c.insideBuilding(d.x, d.z), street: !!g.world.roadIndex.nearest(d.x + d.nx * 5, d.z + d.nz * 5, 6) })); });
check('eight real front doors, on a street or a path', round.length === 8 && round.every((d) => !d.in && d.street), JSON.stringify(round.map((d) => [Math.round(d.x), Math.round(d.z)])));
check('the panel', /Paper round0\/8Get a pedal bike/.test(await ev(() => document.getElementById('job').textContent)), await ev(() => document.getElementById('job').textContent));

const near = () => ev(() => { const g = window.game, j = g.jobs.active, p = g.player.position; return { d: Math.hypot(j.goal.x - p.x, j.goal.z - p.z), bike: !j.left.includes(j.goal) }; });
const lit = await near();
check('the light\'s on a pedal bike by the shop', lit.bike && lit.d < 25, `${lit.d.toFixed(1)} m`);
await shot('job-bike-light');

// on foot: no throwing
const stand = (back) => ev((back) => {
  const g = window.game, d = g.jobs.active.stops[0], f = g.world.collision.findFreeSpot(d.x + d.nx * back, d.z + d.nz * back, 0.4);
  g.player.teleport(f.x, f.z, Math.atan2(d.nx, d.nz)); g.follow.reset(g.player);
}, back);
await stand(6);
check('on foot: told why not', await until(() => /pedal bike only/.test(document.getElementById('prompt').textContent)), await prompt());
await tap('KeyV'); await sleep(900);
check('on foot: V doesn\'t throw', await left() === 8 && await pocket() === before);
await shot('job-foot');

// the other bikes, and a car: no throwing
const getOn = (kind) => ev((kind) => {
  const g = window.game;
  if (g.vehicles.driving) g.vehicles.exit(true);
  const v = kind === 'car' ? g.vehicles.vehicle(g.world.parkedCars?.[0]?.id ?? 0) : g.vehicles.live.get(g.bikes.entries.find((e) => e.type.kind === kind).id);
  g.vehicles.enter(v);
  return g.vehicles.driving === v;
}, kind);
const ride = () => ev(() => {
  const g = window.game, v = g.vehicles.driving, d = g.jobs.active.stops[0];
  const r = g.world.roadIndex.nearest(d.x + d.nx * 6, d.z + d.nz * 6, 8), o = Math.min(8, 6);
  const f = g.world.collision.findFreeSpot(d.x + d.nx * o, d.z + d.nz * o, 0.9), yaw = Math.atan2(d.nz, -d.nx); // along the front of the house
  Object.assign(v.state, { x: f.x, z: f.z, yaw, vx: -Math.sin(yaw) * 4, vz: -Math.cos(yaw) * 4, yawRate: 0, steer: 0 });
  v.ground = null; v.sync(0); g.follow.yaw = g.follow.goalYaw = yaw;
  return !!r;
});
for (const kind of ['surron', 'talaria', 'moped', 'motorbike', 'car']) {
  const on = await getOn(kind);
  await ride();
  const told = await until(() => /pedal bike only/.test(document.getElementById('prompt').textContent), 8000);
  await tap('KeyV'); await sleep(700);
  check(`${kind}: no throwing`, on && told && await left() === 8, await prompt());
}
check('the clock hasn\'t started yet', /Get a pedal bike/.test(await ev(() => document.getElementById('job').textContent)));

// a pedal bike, riding past
await getOn('pedal');
await ride();
check('the prompt on a bike', await until(() => !!window.game.vehicles.driving && /V throw the paper/.test(document.getElementById('prompt').textContent)), await prompt());
check('now the clock\'s running', await until(() => /Bonus \d:\d\d/.test(document.getElementById('job').textContent)), await ev(() => document.getElementById('job').textContent));
await shot('job-door');
await tap('KeyV');
check('V throws it, and it pays when it lands', await until((b) => window.game.money.balance === b + 20, 8000, before) && await left() === 7);
await shot('job-landed');
const doorstep = await ev(() => { const a = window.game.jobs.active.papers.instanceMatrix.array; return [a[12], a[14]]; });
check('on the doorstep', Math.hypot(doorstep[0] - round[0].x, doorstep[1] - round[0].z) < 0.1);
for (let i = 0; i < 8 && await left() > 0; i++) {
  const n = await left();
  if (!await ev(() => !!window.game.vehicles.driving)) await getOn('pedal');
  await ride();
  await until(() => /V throw/.test(document.getElementById('prompt').textContent), 4000);
  await tap('KeyV');
  await until((n) => (window.game.jobs.active?.stops.length ?? 0) < n, 4000, n);
}
check('round done: £1.60 and the 90p bonus', await until(() => !window.game.jobs.active) && await pocket() === before + 250, `${before} → ${await pocket()}`);
await sleep(300);
await shot('job-done');
check('the panel and the markers go', await until(() => document.getElementById('job').hidden && window.game.scene.children.filter((o) => /^job-/.test(o.name)).every((o) => !o.visible)));

// late, and packing it in
await ev(() => window.game.vehicles.exit(true));
await takeJob();
await getOn('pedal'); await until(() => /Bonus/.test(document.getElementById('job').textContent));
await ev(() => window.game.jobs.active.cheated());
check('map travel loses the bonus', await until(() => /No bonus/.test(document.getElementById('job').textContent)));
await ev(() => window.game.vehicles.exit(true));
await atCounter();
m = await choose(2);
check('Raj will take the bag back', /Pack in/.test(m.items[0]), m.items[0]);
await choose(1); await choose(1);
check('packed in, nothing lost', await until(() => !window.game.jobs.active) && await pocket() === before + 250);
await out();
check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
