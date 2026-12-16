// 20p John (src/game/John.js) with real key presses: he shouts and chases from 18 m, gives up at 35 m,
// the cutscene and its three answers, paying, the cooldown, snapping, anger carried over, at phone size too.
// Usage: node johntest.mjs [url] [quality] [screenshot dir] [freeroam|story|online]   (story needs a VITE_STORY=1 build)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [url = 'http://localhost:4173/', quality = 'low', shots = '', mode = 'freeroam'] = process.argv.slice(2);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean)] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 900000 });
let failed = 0;
const check = (name, cond, info = '') => { if (!cond) failed++; console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const until = (f, ...a) => page.waitForFunction(f, { timeout: 90000, polling: 50 }, ...a).then(() => true, () => false);
// (SKIP_DRAW=1, for machines with no GPU: the game runs at full speed and only draws for the screenshots)
const draw = (on) => process.env.SKIP_DRAW && ev((on) => { const g = window.game.graphics; if (on) delete g.render; else g.render = () => {}; }, on);
const frames = (n) => ev((n) => new Promise((res) => { const f = () => (n-- > 0 ? requestAnimationFrame(f) : res()); f(); }), n);
const shot = async (name) => { if (!shots) return; await draw(true); await frames(2); await page.screenshot({ path: `${shots}/${mode}-${name}.png` }); await draw(false); };
const tap = async (k) => { await page.keyboard.down(k); await page.keyboard.up(k); };
/** The lobby server allows one map jump every 3 s. */
const travelGap = () => mode === 'online' && new Promise((r) => setTimeout(r, 3200));
/** You in the middle of the park's grass, John `d` metres away in the open, ready to go again. */
const meet = async (d, anger) => (await travelGap(), ev((d, anger) => {
  const g = window.game, j = g.john, col = g.world.collision;
  for (let i = 0; i < 4000; i++) {
    const a = j.parkPoint(), t = Math.random() * 6.283, x = a.x + Math.cos(t) * d, z = a.z + Math.sin(t) * d;
    if (!col.isFree(a.x, a.z, 1.2) || !col.isFree(x, z, 0.6) || col.crossesWall(a.x, a.z, x, z)) continue;
    g.player.teleport(a.x, a.z, Math.atan2(a.x - x, a.z - z));
    g.follow.reset(g.player);
    g.online.travelled(); // (a lobby's server puts you back if you just appear somewhere)
    j.at.x = x; j.at.z = z;
    j.calmDown();
    j.cooldown = 0;
    if (anger !== undefined) j.anger = anger;
    return true;
  }
  return false;
}, d, anger));
const john = () => ev(() => { const g = window.game, j = g.john, p = g.player.position; return { state: j.state, anger: j.anger, cooldown: j.cooldown, d: Math.hypot(j.at.x - p.x, j.at.z - p.z), frozen: g.player.frozen, locked: !!g.follow.view, step: j.sc?.step }; });

await ev(() => localStorage.setItem('explorer.onboarding', JSON.stringify({ off: true })));
if (mode === 'online') {
  await page.click('#btn-online');
  await page.waitForSelector('#btn-pick', { visible: true });
  await page.click('#btn-pick');
  await page.waitForSelector('#btn-create', { visible: true });
  await page.type('#online-name', 'Tester');
  await page.click('#btn-create');
  check('in a lobby', await until(() => window.game.online.active && !!window.game.online.code));
} else {
  await page.click(mode === 'story' ? '#btn-story' : '#btn-freeroam');
  await page.waitForSelector('#btn-pick', { visible: true });
  await page.click('#btn-pick');
}
await until(() => !window.game.player.frozen);
await draw(false);
await ev(() => { if (window.game.onboarding.intro) window.game.onboarding.intro = null; });
const s0 = await ev(() => { const j = window.game.john; let n = 0; window.game.scene.traverse((o) => { if (o.name === 'character:20p-john') n++; }); return { n, inPark: !!j.park }; });
check('there is one John', s0.n === 1 && s0.inPark);

// nothing from far off, a shout and a chase from close to
check('set up', await meet(25));
await new Promise((r) => setTimeout(r, 1500));
check('25 m away he takes no notice', (await john()).state === 'roam');
await meet(15);
check('15 m away he comes after you', await until(() => window.game.john.state === 'chase'));
check('and shouts', await until(() => document.querySelector('#john-plate q').textContent.length > 3));
await shot('chase');
check('and reaches you: the cutscene starts', await until(() => window.game.john.state === 'scene'), JSON.stringify(await john()));

// the cutscene: he asks, you can't walk off, the camera's locked
check('he asks for money', await until(() => window.game.john.sc?.step === 'ask'));
const q = await ev(() => ({ line: document.querySelector('.john-talk p').textContent, n: document.querySelectorAll('.john-picks button:not([hidden])').length }));
check('three answers', q.n === 3 && /20p|50p|£1/.test(q.line), q.line);
const a = await ev(() => window.game.player.position.toArray());
await page.keyboard.down('KeyW'); await new Promise((r) => setTimeout(r, 800)); await page.keyboard.up('KeyW');
const b = await ev(() => window.game.player.position.toArray());
check('you stand still, camera locked', Math.hypot(a[0] - b[0], a[2] - b[2]) < 0.05 && (await john()).locked);
await new Promise((r) => setTimeout(r, 2500));
await shot('ask');
await tap('Digit2');
check('an excuse: cut to you', await until(() => window.game.john.sc?.step === 'reply'));
await new Promise((r) => setTimeout(r, 400));
await shot('reply');
check('he asks again, a bit crosser', await until(() => window.game.john.sc?.step === 'ask' && window.game.john.sc.round === 1) && (await john()).anger > 0, (await john()).anger.toFixed(2));
await tap('Escape');
check('Esc: the menu pauses it', await until(() => document.getElementById('menu').checkVisibility({ opacityProperty: true })));
await until(() => document.getElementById('btn-resume').checkVisibility());
await page.click('#btn-resume');
check('and it carries on', await until(() => !document.getElementById('menu').classList.contains('open') && window.game.john.sc?.step === 'ask'));
await page.waitForFunction(() => getComputedStyle(document.getElementById('menu')).pointerEvents === 'none');
const purse = await ev(() => ({ b: window.game.money.balance, ask: window.game.john.sc.amount }));
await page.click('.john-picks button:first-child');
check('pay him (clicked): he goes', await until(() => window.game.john.state === 'roam'));
const spent = purse.b - await ev(() => window.game.money.balance);
check('and it cost you what he asked for', spent === { '20p': 20, '50p': 50, '£1': 100 }[purse.ask], `${purse.ask}: ${spent}p`);
const paid = await john();
check('no attack, you can move, 20 s cooldown', !paid.frozen && !paid.locked && paid.cooldown > 15 && paid.cooldown <= 20, JSON.stringify(paid));
check('the rest of the screen is back', await ev(() => document.getElementById('minimap').checkVisibility({ visibilityProperty: true })));
await ev(() => { const j = window.game.john, p = window.game.player.position; j.at.x = p.x + 3; j.at.z = p.z; });
await new Promise((r) => setTimeout(r, 1500));
check('right next to you in the cooldown: leaves you be', (await john()).state === 'roam');
await until(() => window.game.john.cooldown < 1);
await ev(() => { const j = window.game.john, p = window.game.player.position; j.at.x = p.x + 3; j.at.z = p.z; });
check('then he is back', await until(() => ['chase', 'scene'].includes(window.game.john.state)));

// cheek until he snaps (he's already wound up), then the knife
await meet(6, 0.6);
for (let i = 0; i < 3; i++) {
  if (!await until(() => window.game.john.sc?.step === 'ask' || window.game.john.state === 'attack')) break;
  if ((await john()).state === 'attack') break;
  await tap('Digit3');
  await until(() => window.game.john.sc?.step !== 'ask' && window.game.john.sc?.step !== 'reply');
  if (i === 1 || (await john()).anger >= 1) { await new Promise((r) => setTimeout(r, 900)); await shot('snaps'); }
}
check('he snaps', await until(() => window.game.john.state === 'attack'));
const p0 = await ev(() => window.game.player.position.toArray());
check('gets you', await until(() => window.game.john.swing > 0 && window.game.john.swing < 0.45));
await shot('attack');
check('then legs it', await until(() => window.game.john.state === 'roam'));
const p1 = await ev(() => window.game.player.position.toArray());
const hit = await john();
check('you were knocked back', Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) > 0.5, `${Math.hypot(p1[0] - p0[0], p1[2] - p0[2]).toFixed(1)} m`);
check('half his anger is left for next time', hit.anger === 0.5 && hit.cooldown > 15);

// getting away
await meet(12);
await until(() => window.game.john.state === 'chase');
await travelGap();
await ev(() => { const g = window.game, j = g.john; const p = g.player.position; for (let i = 0; i < 300; i++) { const t = Math.random() * 6.28; const x = p.x + Math.cos(t) * 45, z = p.z + Math.sin(t) * 45; if (g.world.collision.isFree(x, z, 0.5)) { g.player.teleport(x, z); if (Math.hypot(g.player.position.x - j.at.x, g.player.position.z - j.at.z) > 36) { g.online.travelled(); return; } } } });
check('35 m away he gives up', await until(() => window.game.john.state === 'roam'));

// at night: he's still about, but he lets go of you if the park keeper's after you
if (mode === 'freeroam') {
  await ev(() => { const n = window.game.night; n.running = true; n.setTime(n.week - n.minutes + 23 * 60); });
  check('it is night', await until(() => window.game.night.active));
  await meet(6);
  check('night: he asks', await until(() => window.game.john.sc?.step === 'ask'));
  await new Promise((r) => setTimeout(r, 2500));
  await shot('night');
  await ev(() => { window.game.night.chasingMe = () => true; });
  check('night: the keeper chases you, the cutscene ends', await until(() => window.game.john.state === 'roam') && !(await john()).frozen && !(await john()).locked);
  await ev(() => { delete window.game.night.chasingMe; });
}

// skint: you can't pay him what you haven't got
await meet(6, 0);
await until(() => window.game.john.sc?.step === 'ask');
await ev(() => window.game.money.spend(window.game.money.balance - 5));
await tap('Digit1');
check('skint: he asks again, nothing taken', await until(() => window.game.john.sc?.step === 'ask' && window.game.john.sc.round === 1) && await ev(() => window.game.money.balance === 5));
await tap('Digit2');
await until(() => window.game.john.sc?.round === 2 && window.game.john.sc.step === 'ask');
await tap('Digit2');
await until(() => window.game.john.state === 'roam');
await ev(() => window.game.money.earn(2000));

// phone
await page.setViewport({ width: 390, height: 844 }); // (isMobile / hasTouch would reload the page)
await ev(() => document.body.classList.add('touch'));
await meet(6);
check('phone: he asks', await until(() => window.game.john.sc?.step === 'ask'));
await new Promise((r) => setTimeout(r, 3000));
await shot('phone');
const box = await ev(() => [...document.querySelectorAll('.john-picks button')].map((e) => e.getBoundingClientRect()).every((r) => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height >= 36));
check('phone: the answers fit and are big enough to tap', box);
await page.click('.john-picks button:first-child');
check('phone: a tap answers', await until(() => window.game.john.sc?.step === 'reply'));
await new Promise((r) => setTimeout(r, 400));
await shot('phone-reply');
check('phone: peaceful end', await until(() => window.game.john.state === 'roam'));
check('no errors', !errors.length, errors.join('\n'));
console.log(failed ? `${failed} failed` : 'all ok');
await browser.close();
process.exit(failed ? 1 : 0);
