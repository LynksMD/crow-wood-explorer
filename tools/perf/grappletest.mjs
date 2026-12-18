// Grappling (src/game/grapple, issue #133) in the real game, with real key presses.
//   usage: node grappletest.mjs [url] [quality] [screenshot dir]
// 1. a pedestrian: Y grabs them, they wriggle free if you don't keep pressing Y
// 2. keep pressing Y: the bar goes green, V takes them down into a pin, hold it and they give up
// 3. Lano: grabbed, X throws him onto the floor; he gets up
// 4. someone strong turns it round: mash Y and you break free; do nothing and you're thrown (and hurt)
// 5. F lets go; V without a green bar doesn't take them down; not online; no page errors
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5292/', quality = 'low', shots = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean)] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message} ${(e.stack || '').split('\n').slice(1, 4).join(' ')}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.character', 'explorer'); localStorage.setItem('explorer.drs', '0'); localStorage.setItem('explorer.onboarding', JSON.stringify({ v: 1, learned: {}, met: true, tasks: {}, done: true, visited: {} })); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.life && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(name); console.log(cond ? 'ok  ' : 'FAIL', name, typeof info === 'string' ? info : JSON.stringify(info)); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000, ...a) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(f, ...a)) return true; await sleep(50); } return false; };
const tap = async (k) => { await page.keyboard.down(k); await sleep(70); await page.keyboard.up(k); };
const shot = async (n) => { if (shots) await page.screenshot({ path: `${shots}/${n}.png` }); };
const G = () => ev(() => { const g = window.game.grapple; return { state: g.state, bar: +g.bar.toFixed(2), frozen: window.game.player.frozen, panel: !document.getElementById('grapple').hidden, text: document.getElementById('grapple').textContent, prompt: document.getElementById('prompt').textContent }; });
/** Mash Y `n` times a second until `stop` (in the page) or `ms` runs out. */
const mash = async (rate, ms, stop = () => false) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(stop)) return true; await tap('KeyY'); await sleep(Math.max(0, 1000 / rate - 70)); } return false; };

await page.click('#btn-freeroam');
await sleep(800);
await ev(() => { const g = window.game; g.startFreeRoam?.(); g.john.update = () => {}; g.onboarding.skip?.(); const n = g.night; n.setTime(n.week - n.minutes + 12 * 60); });
await sleep(1500);

/** Stand right in front of a pedestrian (stopped where they are), facing them. */
const meetWalker = () => ev(() => {
  const g = window.game, p = g.player.position;
  const ws = g.life.walkers.walkers.filter((w) => w.mode === 'walk' || w.mode === 'pause');
  ws.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
  const w = ws[0];
  if (!w) return false;
  w.mode = 'pause'; w.t = 0; w.pauseFor = 30; w.speed = 0;
  const px = w.x + 0.8, pz = w.z;
  g.player.teleport(px, pz, Math.atan2(-(w.x - px), -(w.z - pz)));
  g.follow.reset(g.player); g.follow.yaw = g.follow.goalYaw = g.player.facing + 0.7;
  window.__w = w;
  return true;
});
/** Stand in front of Lano, facing him. */
const meetLano = () => ev(() => {
  const g = window.game, n = g.npcs.find((q) => q.def.character === 'friend'), q = n.object.position;
  const px = q.x, pz = q.z + 0.9;
  g.player.teleport(px, pz, Math.atan2(-(q.x - px), -(q.z - pz)));
  g.follow.reset(g.player); g.follow.yaw = g.follow.goalYaw = g.player.facing + 0.7;
  return n.object.visible && !n.down && !n.controlled;
});
const cool = () => sleep(1200); // (GRAPPLE.COOLDOWN)

// --- 1. a pedestrian, and let them wriggle out of it
check('a pedestrian to grab', await meetWalker());
await tap('KeyY');
let s = await G();
check('Y grabs them: you stop, the bar and the keys show', s.state === 'hold' && s.frozen && s.panel && /V\s*take down/.test(s.prompt) && await ev(() => window.__w.mode === 'held'), s);
await shot('hold');
check('do nothing and they wriggle free (and run)', await until(() => !window.game.grapple.state, 8000) && await ev(() => !window.game.player.frozen && window.__w.mode !== 'held'), await ev(() => window.__w.mode));

// --- 2. hold on, take down, pin
await cool();
await meetWalker();
await tap('KeyY');
await ev(() => { window.game.grapple.struggle.bar = 0.3; });
await tap('KeyV');
s = await G();
check('V without a green bar doesn\'t take them down', s.state === 'hold', s);
check('keep pressing Y and the bar goes green', await mash(8, 6000, () => window.game.grapple.bar >= 0.6 && document.querySelector('#grapple i.ok')), await G());
await tap('KeyV');
s = await G();
check('V takes them down into a pin', s.state === 'pin' && /Pinned/.test(s.text) && /keep them down/.test(s.prompt), s);
await sleep(300);
check('they\'re on their back under you', await ev(() => window.__w.fall > 0.6 && window.__w.fallBack), await ev(() => ({ fall: window.__w.fall, back: window.__w.fallBack })));
await shot('pin');
await mash(5, 5000, () => !window.game.grapple.state);
check('hold them there and they give up; they\'re on the floor, then up', await ev(() => !window.game.grapple.state && window.__w.mode === 'down' && !window.game.player.frozen), await ev(() => window.__w.mode));
check('…and get up after', await until(() => window.__w.mode !== 'down' && window.__w.mode !== 'getup', 10000), await ev(() => window.__w.mode));

// --- 3. Lano, thrown
await cool();
check('Lano is about', await meetLano());
await tap('KeyY');
check('Y grabs Lano', await ev(() => window.game.grapple.state === 'hold' && window.game.grapple.them.npc?.controlled));
await sleep(300);
await shot('lano');
await mash(8, 6000, () => window.game.grapple.bar >= 0.6);
const floored = await ev(() => window.game.brawl.stats.floored);
await tap('KeyX');
check('X throws him onto the floor', await until(() => { const n = window.game.npcs.find((q) => q.def.character === 'friend'); return !window.game.grapple.state && !!n.down; }, 3000) && await ev((f) => window.game.brawl.stats.floored === f + 1, floored));
await sleep(500);
await shot('thrown');
check('he gets up and isn\'t stuck', await until(() => { const n = window.game.npcs.find((q) => q.def.character === 'friend'); return !n.down && !window.game.grapple.state; }, 12000) && await ev(() => !window.game.npcs.find((q) => q.def.character === 'friend').controlled));

// --- 4. someone strong (grip 10) turns it round
await cool();
await meetWalker();
await tap('KeyY');
await ev(() => { window.game.grapple.struggle.theirs = 10; window.game.grapple.struggle.bar = 0.05; });
check('someone strong turns it round', await until(() => window.game.grapple.state === 'held', 4000), await G());
s = await G();
check('…and you\'re told to mash Y', /Mash/.test(s.prompt) && /got you/.test(s.text), s);
await shot('held');
check('mash Y and you break free', await mash(9, 5000, () => !window.game.grapple.state) && await ev(() => !window.game.player.frozen));
await cool();
await meetWalker();
await tap('KeyY');
const hp = await ev(() => window.game.player.health?.hp ?? null);
await ev(() => { window.game.grapple.struggle.theirs = 10; window.game.grapple.struggle.bar = 0.05; });
await until(() => window.game.grapple.state === 'held', 4000);
check('do nothing and they throw you', await until(() => !window.game.grapple.state, 6000) && await ev(() => !window.game.player.frozen));
const hp2 = await ev(() => window.game.player.health?.hp ?? null);
check('…and it hurts', hp === null || hp2 < hp, { hp, hp2 });

// --- 5. F lets go; not while online
await cool();
await meetWalker();
await tap('KeyY');
await tap('KeyF');
check('F lets go', await ev(() => !window.game.grapple.state && !window.game.player.frozen && window.__w.mode !== 'held'));
await cool();
await meetWalker();
check('not online (yet)', await ev(() => { const g = window.game.grapple; g.update(0.016, { grab: true, allowed: true, online: true }); return !g.state; }));
check('not while driving', await ev(() => { const g = window.game.grapple; g.update(0.016, { grab: true, allowed: false }); return !g.state; }));

check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(`\n${ok.length} passed, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
