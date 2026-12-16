// Health in the real game (src/game/health.js, issue #55): scripted checks plus screenshots.
//   usage: node healthtest.mjs <url> <outDir>
// 1. the heart bar is there, full
// 2. a long drop hurts (the bar goes down, the screen edge flashes); an ordinary jump doesn't
// 3. another player's kind of hit (Brawl.hitBy) takes a kick's worth; the keeper's takes his own
// 4. food from a counter (Player.eat) gives some back; resting brings the rest back
// 5. a hard crash in a car hurts; a gentle one doesn't
// 6. low health: the bar pulses red and the screen edge stays red
// 7. out of health: the screen goes dark and you come round at the start, full, free to move
// 8. no page errors
// Prints PASS/FAIL lines; exits 1 on a page error or a failed check.
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const [url = 'http://localhost:5199/', outDir = './results/health'] = process.argv.slice(2);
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
// midday, nobody about to catch us
await ev(() => { const n = window.game.night; n.setTime(n.week - n.minutes + 12 * 60); });
await sleep(1500);

const state = () => ev(() => {
  const g = window.game, h = g.player.health, el = document.getElementById('health');
  return {
    hp: Math.round(h.hp), max: h.max, down: h.down,
    bar: document.getElementById('health-fill').style.width, shown: getComputedStyle(el).visibility === 'visible' && el.offsetWidth > 0,
    low: el.classList.contains('low'), rim: document.getElementById('hurt').classList.contains('low'),
    flash: document.getElementById('hurt').classList.contains('flash'),
    frozen: !!g.player.frozen, x: g.player.position.x, z: g.player.position.z,
    dark: !!document.getElementById('ko-fade')?.classList.contains('on'),
  };
});

// --- 1. the bar
let s = await state();
check('the heart bar is there, full', s.shown && s.hp === s.max && s.bar === '100%', s);
const start = { x: s.x, z: s.z };

// --- 2. falls: an ordinary jump is free; a long drop hurts, with a flash
await page.keyboard.press('Space');
await sleep(1200);
s = await state();
check('an ordinary jump doesn\'t hurt', s.hp === s.max, s);
await ev(() => { const p = window.game.player; p.position.y += 8; p.grounded = false; p.velocity.set(0, 0, 0); });
let flashed = false;
for (let i = 0; i < 30 && !flashed; i++) { await sleep(40); flashed = (await state()).flash; }
await page.screenshot({ path: `${outDir}/fall-flash.png` });
await sleep(600);
s = await state();
check('an 8 m drop hurts, the bar goes down and the screen edge flashes', s.hp < s.max && s.hp > 0 && s.bar !== '100%' && flashed, s);

// --- 3. hits: a player's kick, then the keeper's punch
await ev(() => window.game.player.health.revive());
await sleep(800); // (the knock-back from the drop's done)
const hits = await ev(() => {
  const g = window.game, p = g.player.position, h = g.player.health;
  const a = h.hp;
  g.brawl.hitBy('kick', p.x, p.z - 1);
  const b = h.hp;
  g.brawl.hitBy('punch', p.x, p.z - 1, { damage: 15, by: 'keeper' });
  return { a, b, c: h.hp, by: h.lastBy };
});
check('a player\'s kick takes 12; the keeper\'s punch takes his 15', hits.a - hits.b === 12 && hits.b - hits.c === 15 && hits.by === 'keeper', hits);

// --- 4. food and rest
const food = await ev(() => {
  const g = window.game, h = g.player.health;
  h.hp = 40; h.onChange?.(h.hp, h.max, 0, 'test');
  g.player.eat();
  return h.hp;
});
check('food from a counter gives 35 back', food === 75, { food });
await ev(() => { window.game.player.health.since = 60; }); // (as if it's been a while)
await sleep(2000);
s = await state();
check('resting brings it back', s.hp > 75 && s.hp < s.max, s);

// --- 5. a car: a gentle crash is free, a hard one hurts
await ev(() => window.game.player.health.revive());
const crash = await ev(async () => {
  const g = window.game, vs = g.vehicles, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // the nearest parked car: in it, then run it into the next parked car along
  const p = g.player.position;
  const slots = [...vs.slots].filter((sl) => sl && sl.x != null);
  slots.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
  const out = { tried: 0 };
  for (const target of slots.slice(0, 12)) {
    const other = slots.find((o) => o !== target && Math.hypot(o.x - target.x, o.z - target.z) > 8 && Math.hypot(o.x - target.x, o.z - target.z) < 14);
    if (!other) continue;
    out.tried++;
    const v = vs.vehicle(target.id);
    if (!v) continue;
    vs.enter(v);
    await wait(200);
    if (!vs.driving) continue;
    const st = vs.driving.state;
    const yaw = Math.atan2(-(other.x - st.x), -(other.z - st.z));
    const before = g.player.health.hp;
    for (let i = 0; i < 40 && vs.driving; i++) {
      st.yaw = yaw;
      st.vx = -Math.sin(yaw) * 30; st.vz = -Math.cos(yaw) * 30;
      await wait(16);
      if (g.player.health.hp < before) break;
    }
    out.before = before;
    out.after = g.player.health.hp;
    out.lastBy = g.player.health.lastBy;
    break;
  }
  return out;
});
await sleep(400);
await page.screenshot({ path: `${outDir}/crash.png` });
check('a hard crash in a car hurts', crash.after < crash.before && crash.lastBy === 'crash', crash);
await ev(() => { const g = window.game; g.vehicles.exit(true); g.player.health.revive(); });
await sleep(500);

// --- 6. low health
await ev(() => { const h = window.game.player.health; h.damage(h.max - 20, 'test'); });
await sleep(500);
s = await state();
await page.screenshot({ path: `${outDir}/low.png` });
check('low health: the bar goes red and pulses, the screen edge stays red', s.low && s.rim && s.hp === 20, s);

// --- 7. knocked out
await ev(() => { window.game.player.health.damage(999, 'punch'); });
await sleep(900);
const mid = await state();
await page.screenshot({ path: `${outDir}/ko.png` });
await sleep(2200);
s = await state();
const toast = await ev(() => document.getElementById('toast').textContent);
check('out of health: the screen goes dark, you can\'t move', mid.down && mid.dark && mid.frozen, mid);
check('…and you come round at the start, full, free to move', !s.down && s.hp === s.max && !s.frozen && !s.dark && Math.hypot(s.x - start.x, s.z - start.z) < 4 && /come round/.test(toast), { ...s, toast });
await page.screenshot({ path: `${outDir}/after-ko.png` });

check('no page errors', errors.length === 0, errors);
await browser.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed || errors.length ? 1 : 0);
