// The chippy's leaflets (src/game/jobs/Leaflets.js): take them from Bev, walk up to doors and post
// them, the on-foot rule, the bonus, the pay. Real key presses. Usage: node leaflettest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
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

await page.click('#btn-freeroam');
await sleep(800);
await ev(() => { const g = window.game; g.startFreeRoam?.(); g.john.update = () => {}; g.onboarding.skip?.(); g.life.enabled = false; });
await sleep(800);

/** In at the chippy, up to the counter, and F. */
const atCounter = async () => {
  await ev(() => { const I = window.game.interiors; I.enter(I.entrances.find((e) => e.name === 'the chippy')); });
  await until(() => window.game.interiors.inside && !window.game.interiors.busy);
  await ev(() => { const g = window.game, c = g.interiors.current.room.counter; g.player.teleport(c.x, c.z); });
  await until(() => /F talk to Bev/.test(document.getElementById('prompt').textContent));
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
const out = async () => {
  await ev(() => window.game.interiors.leave());
  await until(() => !window.game.interiors.inside && !window.game.interiors.busy);
};


const before = await pocket();
await atCounter();
let m = await menu();
check('Bev: buy something, or ask about jobs', /Buy something/.test(m.items[0]) && /jobs/.test(m.items[1]), m.items.join(' | '));
m = await choose(1);
check('the menu\'s still there', /Chips/.test(m.items[0]), m.items[0]);
await tap('KeyF'); await sleep(300); await tap('KeyF');
await until(() => window.game.interiors.menu?.open);
m = await choose(2);
check('she has leaflets to post, not a paper round', /leaflets.*£3\.00/i.test(m.items[0]) && !/aper/.test(m.items.join()), m.items.join(' | '));
m = await choose(1);
check('she says it\'s on foot before you say yes', /walk it/.test(m.brief) && await ev(() => !window.game.jobs.active), m.brief);
await shot('leaflet-brief');
await choose(1);
check('saying yes takes it', await until(() => !!window.game.jobs.active) && await pocket() === before);
await out();
await sleep(400);
check('twelve doors, and the light on one of them', await ev(() => { const j = window.game.jobs.active; return j.stops.length === 12 && j.stops.includes(j.goal) && window.game.jobs.marker.beam.visible; }), await ev(() => document.getElementById('job').textContent));
await shot('leaflet-start');

// every door she'd send you to can be walked up to: a clear way in from the street
const doors = await ev(() => {
  const g = window.game, c = g.world.collision, all = g.jobs.at.takeaway[0].doors, bad = [];
  const chippies = g.interiors.entrances.filter((e) => e.kind === 'takeaway'), near = all.filter((d) => chippies.some((e) => Math.hypot(d.x - e.x, d.z - e.z) < 200));
  for (const d of near) { const f = c.findFreeSpot(d.x + d.nx * 0.6, d.z + d.nz * 0.6, 0.3); if (Math.hypot(f.x - d.x, f.z - d.z) > 1.9 || c.crossesWall(d.x + d.nx * 0.5, d.z + d.nz * 0.5, d.x + d.nx * 6, d.z + d.nz * 6)) bad.push([Math.round(d.x), Math.round(d.z)]); }
  return { n: near.length, bad };
});
check('every front door near a chippy can be walked up to', doors.n > 50 && doors.bad.length === 0, JSON.stringify(doors));

// walk up the path from the pavement and post one
const pathTo = (back) => ev((back) => {
  const g = window.game, d = g.jobs.active.goal; g.player.teleport(d.x + d.nx * back, d.z + d.nz * back, Math.atan2(d.nx, d.nz)); g.follow.reset(g.player);
  g.follow.yaw = g.follow.goalYaw = Math.atan2(d.nx, d.nz); return [d.x, d.z];
}, back);
let walked = 0;
for (let i = 0; i < 6; i++) {
  await pathTo(5.5);
  await sleep(200);
  if (i === 0) check('not from the pavement', !/V post/.test(await prompt()), await prompt());
  await page.keyboard.down('KeyW');
  if (await until(() => /V post a menu/.test(document.getElementById('prompt').textContent), 9000)) walked++;
  await page.keyboard.up('KeyW');
  if (i === 0) await shot('leaflet-door');
  const n = await left(), was = await pocket();
  await tap('KeyV');
  check(`door ${i + 1}: posted, and paid`, await until((n) => window.game.jobs.active.stops.length === n - 1, 5000, n) && await pocket() === was + 20);
}
check('walked up the path to all six', walked === 6, `${walked}`);

// on a bike: told why not
await ev(() => { const g = window.game, v = g.vehicles.live.get(g.bikes.ids[0]), d = g.jobs.active.goal, f = g.world.collision.findFreeSpot(d.x + d.nx * 6, d.z + d.nz * 6, 0.9); g.vehicles.enter(v); Object.assign(v.state, { x: f.x, z: f.z, vx: 0, vz: 0 }); v.ground = null; v.sync(0); });
check('on a bike: on foot only', await until(() => /on foot only/.test(document.getElementById('prompt').textContent)), await prompt());
const n = await left();
await tap('KeyV'); await sleep(500);
check('on a bike: V doesn\'t post', await left() === n);
await ev(() => window.game.vehicles.exit(true));

for (let i = 0; i < 14 && await left() > 0; i++) {
  const k = await left();
  await pathTo(1.2);
  await until(() => /V post/.test(document.getElementById('prompt').textContent), 5000);
  await tap('KeyV');
  await until((k) => (window.game.jobs.active?.stops.length ?? 0) < k, 4000, k);
}
check('all posted: £2.40 and the 60p bonus', await until(() => !window.game.jobs.active) && await pocket() === before + 300, `${before} → ${await pocket()}`);
check('the panel and the light go', await until(() => document.getElementById('job').hidden && !window.game.jobs.marker.beam.visible));
check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
