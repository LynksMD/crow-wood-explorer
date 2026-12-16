// Washing cars (src/game/jobs/CarWash.js): the bucket from Raj, all four sides of four cars, the
// on-foot rule, a car that's driven off, the pay. Real key presses. Usage: node carwashtest.mjs [url] [quality] [screenshot dir]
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
const out = async () => {
  await ev(() => window.game.interiors.leave());
  await until(() => !window.game.interiors.inside && !window.game.interiors.busy);
};



const before = await pocket();
await atCounter();
let m = await choose(2);
check('Raj has two jobs now', /Paper round/.test(m.items[0]) && /Wash some cars.*£3\.20/.test(m.items[1]), m.items.join(' | '));
m = await choose(2);
check('he says what the catch is before you say yes', /on foot/.test(m.brief) && /all four sides/.test(m.brief) && await ev(() => !window.game.jobs.active), m.brief);
await choose(1);
check('saying yes takes it', await until(() => window.game.jobs.active?.name === 'car washing') && await pocket() === before);
await out();
await sleep(300);
check('four cars, sixteen sides', await ev(() => { const j = window.game.jobs.active; return j.left.length === 4 && j.left.every((c) => c.sides.length === 4); }), await ev(() => document.getElementById('job').textContent));

const go = () => ev(() => { const g = window.game, q = g.jobs.active.goal, yaw = Math.atan2(q.nx, q.nz); g.player.teleport(q.x, q.z, yaw); g.follow.reset(g.player); g.follow.yaw = g.follow.goalYaw = yaw; });
const sides = () => ev(() => window.game.jobs.active?.left.reduce((n, c) => n + c.sides.length, 0) ?? 0);
const wash = async () => { const n = await sides(); await go(); if (!await until(() => /V scrub/.test(document.getElementById('prompt').textContent), 6000)) return false; await tap('KeyV'); return until((n) => (window.game.jobs.active?.left.reduce((k, c) => k + c.sides.length, 0) ?? 0) < n, 8000, n); };
await go();
check('the prompt at its side', await until(() => /V scrub/.test(document.getElementById('prompt').textContent)), await prompt());
await tap('KeyV');
check('you stand still while you scrub', await until(() => window.game.player.frozen, 2000));
check('a side takes a second or so, then you can move', await until(() => !window.game.player.frozen) && await sides() === 15);
check('no pay till it\'s done all round', await pocket() === before);
check('the light goes round the same car', await ev(() => { const j = window.game.jobs.active, c = j.left.find((c) => c.sides.length === 3); return c.sides.includes(j.goal); }));
await wash(); await wash();
await shot('wash');
await wash();
check('all four sides: 60p', await until((b) => window.game.money.balance === b + 60, 4000, before), `${await pocket()}`);

await ev(() => { const g = window.game, v = g.vehicles.live.get(g.bikes.ids[0]), q = g.jobs.active.goal, f = g.world.collision.findFreeSpot(q.x, q.z, 0.9); g.vehicles.enter(v); Object.assign(v.state, { x: f.x, z: f.z, vx: 0, vz: 0 }); v.ground = null; v.sync(0); });
check('on a bike: on foot only', await until(() => /on foot only/.test(document.getElementById('prompt').textContent)), await prompt());
await ev(() => window.game.vehicles.exit(true));

// drive one of them away
await ev(() => { const g = window.game, c = g.jobs.active.left[0], v = g.vehicles.vehicle(c.slot.id); v.locked = false; g.vehicles.enter(v); const f = g.world.collision.findFreeSpot(v.state.x + 12, v.state.z + 12, 1.5); v.state.x = f.x; v.state.z = f.z; v.ground = null; });
check('drive one off and it\'s off the list', await until(() => window.game.jobs.active?.left.length === 2));
await ev(() => window.game.vehicles.exit(true));
for (let i = 0; i < 12 && await sides() > 0; i++) await wash();
check('the other two, no bonus', await until(() => !window.game.jobs.active) && await pocket() === before + 180, `${before} → ${await pocket()}`);
check('free to go, suds and light gone', await until(() => !window.game.player.frozen && !window.game.jobs.marker.beam.visible && window.game.scene.children.filter((o) => o.name === 'job-suds').every((o) => !o.visible)));

// a full round, with the bonus
await atCounter(); await choose(2); await choose(2); await choose(1);
await until(() => !!window.game.jobs.active);
await out();
for (let i = 0; i < 20 && await sides() > 0; i++) await wash();
check('a full round: £2.40 and the 80p bonus', await until(() => !window.game.jobs.active) && await pocket() === before + 180 + 320, `${await pocket()}`);
check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
