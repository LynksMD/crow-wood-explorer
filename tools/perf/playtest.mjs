// Playground equipment test with real key presses: every kind of swing, the see-saw (with Lano), roundabout,
// springer, slide, monkey bars, climbing wall, porthole, rope frame, timber climber, a bench and the skateboard.
//   node playtest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5173/', quality = 'low', shotDir = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.removeItem('explorer.profile'); }, quality);
await page.goto(url, { waitUntil: 'load' });
try {
  await page.waitForFunction(() => window.game?.play && !document.getElementById('btn-freeroam')?.disabled, { timeout: 180000 });
} catch (e) {
  console.log('the game never got ready:', e.message, '\n', errors.join('\n'), '\n', await page.evaluate(() => document.getElementById('loading')?.textContent || document.body.innerText.slice(0, 400)));
  await browser.close();
  process.exit(1);
}
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`); console.log(cond ? '✔' : '✖', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };
const shot = async (name) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${name}.jpg`, quality: 80 }); };
await page.click('#btn-freeroam');
await page.waitForSelector('#btn-pick', { visible: true });
await page.click('#btn-pick');
await sleep(800);
// John (the 20p mugger) and the park's background life would walk up mid-test and freeze you in a scene
await ev(() => { const g = window.game; g.john.update = () => {}; g.onboarding?.skip?.(); g.life.enabled = false; });

const inv = await ev(() => { const c = {}; for (const it of window.game.play.items) c[it.type] = (c[it.type] || 0) + 1; return c; });
console.log('equipment:', JSON.stringify(inv));
check('every kind of equipment exists', ['swing', 'seesaw', 'roundabout', 'springer', 'slide', 'monkeybars', 'porthole', 'arch', 'climber', 'seats', 'skateboard'].every((t) => inv[t] > 0));

/** Stand next to spot `si` of the first item matching `pick`, looking at the item; returns the prompt. */
const goTo = async (pick, si = 0, off = [0, 0]) => {
  const r = await ev(async (pick, si, off) => {
    const g = window.game, k = g.play;
    const it = k.items.find(new Function('it', `return ${pick}`));
    if (!it) return { error: 'no item' };
    if (k.ride) k.leave(); // (a step that failed can't leave you stuck on the last thing for the rest)
    // si === 'local': stand at local (off[0], off[1]) in the item's own frame
    const s = si === 'local' ? (([x, z]) => (off = [0, 0], { x, z, y: 0 }))(it.w(off[0], off[1])) : it.spots[si] || { x: it.x, z: it.z, y: 0 };
    g.player.teleport(s.x + off[0], s.z + off[1]);
    g.player.position.y = g.world.heightAt(g.player.position.x, g.player.position.z);
    g.follow.yaw = Math.atan2(g.player.position.x - it.x, g.player.position.z - it.z) + 0.3; // camera behind, looking at it
    await new Promise((res) => setTimeout(res, 500));
    return { id: it.id, prompt: document.getElementById('prompt').textContent };
  }, pick, si, off);
  return r;
};
// Which kind of ride you're on. Class names are minified away in a production build, so tell them apart by
// what they hold: a skateboard ride has the board, a seat ride an item and a slot, a perch its way down and out.
const ride = () => ev(() => {
  const r = window.game.play.ride;
  if (!r) return null;
  if (r.board) return 'SkateRide';
  if (r.item && 'slot' in r) return 'SeatRide';
  if (r.pos && 'down' in r && 'out' in r) return 'PerchRide';
  return r.constructor.name;
});
const progress = () => ev(() => ({ ...window.game.profile.data.progress }));

// --- swing: pump, then let go at the top
let r = await goTo(`it.type === 'swing' && !it.def.timber`);
check('swing prompt', /sit on the swing/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(300);
check('on the swing', (await ride()) === 'SeatRide');
await hold('KeyW', 6000);
const amp = await ev(() => Math.abs(window.game.play.ride.item.seats[window.game.play.ride.slot].th) + Math.abs(window.game.play.ride.item.seats[window.game.play.ride.slot].w) / 2.3);
check('pumping swings higher', amp > 0.6, `amp≈${amp.toFixed(2)} rad`);
await shot('swing');
// let go just after the bottom on the way forward
await page.waitForFunction(() => { const r = window.game.play.ride; const s = r?.item.seats[r.slot]; return s && s.w > 1.5 && s.th > 0.15; }, { timeout: 8000 }).catch(() => {});
await page.keyboard.press('Space'); await sleep(2500);
check('jumped off the swing', !(await ride()) && (await ev(() => window.game.player.grounded)));
check('swing jump recorded', (await progress()).swingJump > 1.5, `${(await progress()).swingJump} m`);

// --- timber swing (Bongs end)
r = await goTo(`it.type === 'swing' && it.def.timber`, 1);
check('timber swing prompt', /baby swing|sit on the swing/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(1200); await shot('timber-swing');
await page.keyboard.press('KeyF'); await sleep(300);
check('off the timber swing', !(await ride()));

// --- the see-saw is not a fence to climb over (issue #84): side-on to the beam, no vault
const ssVault = await ev(() => {
  const g = window.game, it = g.play.items.find((i) => i.type === 'seesaw');
  const [bx, bz] = it.w(0.6, 0), [px, pz] = it.w(0.6, 0.9);
  g.player.teleport(px, pz);
  const d = Math.hypot(bx - px, bz - pz), v = g.player.findVault((bx - px) / d, (bz - pz) / d);
  return v ? (v.to ? 'ok' : 'blocked') : null;
});
check('see-saw is not vaultable', ssVault === null, String(ssVault));

// --- Lano joins in: see-saw
await ev(async () => { const g = window.game, l = g.npcs.find((n) => n.def.character === 'friend'); g.player.teleport(l.object.position.x + 1.5, l.object.position.z); await new Promise((res) => setTimeout(res, 300)); });
await page.keyboard.press('KeyL'); await sleep(300);
check('Lano follows', await ev(() => window.game.play.buddy.following));
r = await goTo(`it.type === 'seesaw' && it.def.area === 'w1005829124'`);
check('see-saw prompt', /see-saw/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(5000);
const ss = await ev(() => { const it = window.game.play.ride?.item; return it && { occ: it.occ, a: it.a }; });
check('Lano on the other end', ss?.occ?.includes('lano'), JSON.stringify(ss?.occ));
await page.keyboard.press('Space'); await sleep(250);
const a2 = await ev(() => window.game.play.ride?.item.a);
check('see-saw tips', ss && Math.abs(a2 - ss.a) > 0.05, `${ss?.a?.toFixed(2)} → ${a2?.toFixed(2)}`);
await sleep(600); await shot('seesaw-lano');
await page.keyboard.press('KeyF'); await sleep(300);

// --- swing again with Lano pushing
r = await goTo(`it.type === 'swing' && it.def.area === 'w1005829124'`, 0);
await page.keyboard.press('KeyF'); await sleep(6000);
const pushed = await ev(() => { const r = window.game.play.ride; const s = r?.item.seats[r.slot]; return s && Math.abs(s.th) + Math.abs(s.w); });
check('Lano pushes the swing', pushed > 0.3, pushed?.toFixed(2));
await shot('swing-lano');
await page.keyboard.press('KeyF'); await sleep(2500);

// --- roundabout
r = await goTo(`it.type === 'roundabout' && it.def.area === 'w1005829124'`);
check('roundabout prompt', /roundabout/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(200);
await hold('KeyW', 2500);
const w = await ev(() => window.game.play.ride?.item.av);
check('roundabout spins', Math.abs(w) > 2, w?.toFixed(2));
await shot('roundabout');
await page.keyboard.press('KeyF'); await sleep(2000);
check('flung off the roundabout', !(await ride()));

// --- springer
r = await goTo(`it.type === 'springer'`);
check('springer prompt', /springer/.test(r.prompt), r.prompt + ' ' + JSON.stringify(await ev(() => { const g = window.game, k = g.play, it = k.items.find((i) => i.type === 'springer'), p = g.player; return { grounded: p.grounded, launched: !!p.launched, attached: !!p.attached, vault: !!p.vault, frozen: p.frozen, near: k.near.includes(it), occ: it.occ, d: Math.hypot(p.position.x - it.x, p.position.z - it.z), dy: p.position.y - it.spots[0].y, ride: !!k.ride }; })));
await page.keyboard.press('KeyF'); await sleep(200);
await hold('KeyW', 400); await hold('KeyS', 400);
const sp = await ev(() => { const it = window.game.play.ride?.item; return it && Math.abs(it.p) + Math.abs(it.pw); });
check('springer rocks', sp > 0.05, sp?.toFixed(2));
await shot('springer');
await page.keyboard.press('KeyF'); await sleep(300);
await page.keyboard.press('KeyL'); await sleep(200); // send Lano home

// --- slide
r = await goTo(`it.type === 'slide' && it.def.area === 'w1005829124'`);
check('slide prompt', /slide/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(2500); await shot('slide-top');
await page.keyboard.press('Space');
await sleep(4000);
check('slid down', !(await ride()) && (await progress()).slideSpeed > 3, `${(await progress()).slideSpeed} mph`);

// --- monkey bars
r = await goTo(`it.type === 'monkeybars' && it.def.area === 'w1005829124'`);
check('monkey bars prompt', /monkey bars/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(200);
await page.keyboard.down('KeyW'); await sleep(1500); await shot('monkey-bars'); await sleep(2500); await page.keyboard.up('KeyW');
check('crossed the monkey bars', (await progress()).monkeyBars >= 1);
// climbing wall
r = await goTo(`it.type === 'monkeybars' && it.def.area === 'w1005829124'`, 2);
check('climbing wall prompt', /climb the wall/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(4500);
check('sat on top of the frame', (await ride()) === 'PerchRide' && (await ev(() => window.game.player.position.y)) > 2);
await shot('wall-top');
await page.keyboard.press('Space'); await sleep(1800);

// --- porthole
r = await goTo(`it.type === 'porthole' && it.def.area === 'w1005829124'`);
const side0 = await ev(() => { const it = window.game.play.items.find((i) => i.type === 'porthole' && i.def.area === 'w1005829124'); return Math.sign(it.local(window.game.player.position.x, window.game.player.position.z)[1]); });
check('porthole prompt', /porthole/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(1300); await shot('porthole'); await sleep(2200);
const side1 = await ev(() => { const it = window.game.play.items.find((i) => i.type === 'porthole' && i.def.area === 'w1005829124'); return Math.sign(it.local(window.game.player.position.x, window.game.player.position.z)[1]); });
check('crawled through', side0 !== side1 && !(await ride()), `${side0} → ${side1}`);

// --- rope frame: climb to the top, then the nest swing
r = await goTo(`it.type === 'arch' && it.def.area === 'w1005829124'`, 'local', [0.3, 2.1]);
const archPrompt = await ev(() => document.getElementById('prompt').textContent);
check('rope frame prompt', /rope frame|nest/.test(archPrompt), archPrompt);
if (/rope frame/.test(archPrompt)) {
  await page.keyboard.press('KeyF'); await sleep(5000);
  check('on top of the rope frame', (await ev(() => window.game.player.position.y)) > 2.2);
  await shot('rope-frame-top');
  await page.keyboard.press('KeyF'); await sleep(5000);
}
r = await goTo(`it.type === 'arch' && it.def.area === 'w1005829124'`, 0);
await page.keyboard.press('KeyF'); await sleep(300);
check('in the nest swing', (await ride()) === 'SeatRide', r.prompt);
await hold('KeyW', 2500); await shot('nest-swing');
await page.keyboard.press('KeyF'); await sleep(2000);

// --- timber climber: up the A-frame onto the deck, walk the log down
r = await goTo(`it.type === 'climber'`, 0);
check('A-frame prompt', /A-frame/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(5500);
const deckY = await ev(() => window.game.player.position.y);
check('on the deck', !(await ride()) && deckY > 1.1, deckY.toFixed(2));
await shot('climber-deck');

// --- a bench
r = await goTo(`it.type === 'seats' && /bench/.test(it.def.label || '')`, 0, [0, 0]);
check('bench prompt', /sit/.test(r.prompt), r.prompt);
await page.keyboard.press('KeyF'); await sleep(600); await shot('bench');
check('sitting', (await ride()) === 'SeatRide');
await page.keyboard.press('KeyF'); await sleep(300);
// shelter
r = await goTo(`it.type === 'seats' && /shelter/.test(it.def.label || it.def.name || '')`, 0, [0, 0]);
await page.keyboard.press('KeyF'); await sleep(600); await shot('shelter');
check('sitting in the shelter', (await ride()) === 'SeatRide', r.prompt);
await page.keyboard.press('KeyF'); await sleep(300);

// --- skateboard on the mini ramp
r = await goTo(`it.type === 'skateboard'`, 0, [0.5, 0]);
const skPrompt = await ev(() => document.getElementById('prompt').textContent);
check('skateboard prompt', /skateboard/.test(skPrompt), skPrompt);
await page.keyboard.press('KeyF'); await sleep(200);
check('on the board', (await ride()) === 'SkateRide');
await hold('KeyW', 1500);
const u = await ev(() => window.game.play.ride?.u);
check('skating', u > 1, u?.toFixed(2));
await shot('skate');
await page.keyboard.press('Space'); await sleep(150);
check('ollie', await ev(() => window.game.play.ride?.air === true));
await sleep(1500);
// you can't step off in mid-air (the ramp throws you up off the lip): brake, and wait to be rolling on the ground
await page.keyboard.down('KeyS');
await page.waitForFunction(() => { const r = window.game.play.ride; return !r || (!r.air && Math.abs(r.u) < 1.5); }, { timeout: 8000 }).catch(() => {});
await page.keyboard.up('KeyS');
const skDbg = await ev(() => { const r = window.game.play.ride; return r && { air: r.air, u: r.u?.toFixed(2) }; });
await page.keyboard.press('KeyF'); await sleep(400);
check('stepped off the board', !(await ride()), JSON.stringify(skDbg));

console.log('records:', JSON.stringify(await progress()));
console.log(`\n${ok.length} passed, ${fail.length} failed`);
for (const f of fail) console.log('  FAIL', f);
for (const e of errors.slice(0, 20)) console.log(' ', e);
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
