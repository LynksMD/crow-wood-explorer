// Day and night online (src/game/DayNight.js, server/room.js welcome.clock / kp / kc): two separate headless
// Chromes in one lobby against a real lobby server, with the park clock on.
//   PARK_CLOCK_AT=20:00 npm run server   (the park clock is everyone's, from real time: this starts the
//   node onlinenight.mjs [url]            dev server's at night)   url e.g. http://localhost:5199/ (vite preview)
// Covers: both get the server's park clock, whatever their own (?time) → both get the Wait till morning
// button → it's dark, so the host's keeper comes and shows on B (van, then him on
// foot near where A's game has him, the gates as he locks them) → B in his torch: A's game chases B, the
// server passes the catch on: a showdown in B's game (A's keeper squares up to B), B loses and comes round outside
// the park → in a game of cage football at night the keeper leaves them alone → B beats him in a showdown: he's gone for everyone and the gates open on both → B (not the host) skips the night with Z, and it's morning on both screens → a second Z within 3 s is turned down → A skips the day, and it's 19:55 on both → B leaves and keeps the lobby's time → no page errors. Exits 1 on any failed check.
import puppeteer from 'puppeteer-core';

const url = new URL(process.argv[2] || 'http://localhost:5199/');
url.searchParams.set('clock', 'on');
const quality = process.env.QUALITY || 'low';
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LOAD_MS = Number(process.env.LOAD_TIMEOUT || 600000);
const NET_MS = Number(process.env.NET_TIMEOUT || 90000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = [], fail = [], errors = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`.trim()); console.log(cond ? '  ok  ' : '  FAIL', name, info); };
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

async function launch(tag) {
  const browser = await puppeteer.launch({
    executablePath: chrome, headless: 'new', protocolTimeout: 900000, timeout: 300000,
    args: ['--window-size=960,600', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 600 });
  page.setDefaultTimeout(LOAD_MS);
  page.on('pageerror', (e) => errors.push(`[${tag} pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag} console.error] ${m.text()}`); });
  await page.evaluateOnNewDocument((q) => {
    localStorage.setItem('explorer.quality', q);
    localStorage.setItem('explorer.drs', '0');
    localStorage.setItem('explorer.onboarded', '1');
  }, quality);
  return { browser, page, tag, ev: (f, ...a) => page.evaluate(f, ...a) };
}
const waitFor = (p, fn, arg, ms = NET_MS) => p.page.waitForFunction(fn, { timeout: ms, polling: 200 }, arg).then(() => true, () => false);
async function ready(p, href) {
  await p.page.goto(href, { waitUntil: 'load' });
  await p.page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
}
const toast = (p) => p.ev(() => document.getElementById('toast').textContent);

const A = await launch('A');
const B = await launch('B');
try {
  const aUrl = new URL(url.href); aUrl.searchParams.set('time', '21:40');
  const bUrl = new URL(url.href); bUrl.searchParams.set('time', '08:00');
  await Promise.all([ready(A, aUrl.href), ready(B, bUrl.href)]);
  log('menus ready');

  // A makes the lobby (its own clock: 21:40); B joins with its own at 08:00: online, both get the server's
  await A.page.click('#btn-online');
  await A.page.waitForSelector('#btn-pick', { visible: true });
  await A.page.click('#btn-pick');
  // (no accounts here, so the lobby names them itself: A, who makes the lobby, is "Guest 1" and B is "Guest 2")
  await A.page.waitForSelector('#btn-create', { visible: true });
  await A.page.click('#btn-create');
  const aIn = await waitFor(A, () => window.game.online.myId !== null && !window.game.menu.isOpen);
  const code = await A.ev(() => window.game.online.code);
  if (!aIn) throw new Error('A never got into the lobby');
  const invite = new URL(bUrl.href); invite.searchParams.set('room', code);
  await B.page.goto(invite.href, { waitUntil: 'load' });
  await B.page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  await B.page.click('#btn-pick');
  await B.page.waitForSelector('#btn-join', { visible: true });
  await B.page.click('#btn-join');
  const bIn = await waitFor(B, () => window.game.online.myId !== null && !window.game.menu.isOpen);
  if (!bIn) throw new Error('B never got into the lobby');
  await waitFor(A, () => [...window.game.online.remotes.values()].some((r) => r.ready));
  log('both in lobby', code);

  const clocks = async () => [await A.ev(() => window.game.night.week), await B.ev(() => window.game.night.week)];
  const [ca, cb] = await clocks();
  const tod = ca % 1440; // (the server's: in Yusuf's shift, 20:00 to 21:15, not A's 21:40 or B's 08:00)
  check("one park clock: both get the server's time, not their own", Math.abs(ca - cb) < 1 && (tod >= 20 * 60 && tod < 21 * 60 + 15), `A ${ca.toFixed(1)} B ${cb.toFixed(1)} (run the server with PARK_CLOCK_AT=20:00)`);

  // at night online the wait button offers the morning (anyone can skip the night: tested at the end)
  const waits = { A: await A.ev(() => document.getElementById('btn-night').textContent), B: await B.ev(() => document.getElementById('btn-night').textContent) };
  check('online at night, everyone gets the Wait till 8 am button', /8 am|morning/i.test(waits.A) && /8 am|morning/i.test(waits.B), JSON.stringify(waits));
  const [ca3, cb3] = await clocks();
  check('the clocks still agree', Math.abs(ca3 - cb3) < 1, `A ${ca3.toFixed(1)} B ${cb3.toFixed(1)}`);

  // dark: A's game brings the keeper in
  await waitFor(A, () => window.game.night.phase === 'night' && window.game.night.kp.state === 'van', null, 30000);
  const vanOnB = await waitFor(B, () => window.game.night.van.visible, null, 30000);
  check("the host's keeper's van shows on B", vanOnB);
  // A: skip the drive in (it's real-time): put him on foot by the first gate
  const vanLoop = await A.ev(() => {
    const n = window.game.night;
    let i = 0;
    for (; i < 6000 && n.kp.state === 'van'; i++) n.updateKeeper(0.05);
    return { i, state: n.kp.state, s: n.kp.s, total: n.driveIn.cum.at(-1), phase: n.phase, auth: n.authority };
  });
  log('van loop', JSON.stringify(vanLoop));
  const onFoot = await waitFor(B, () => window.game.night.keeper.object.visible && window.game.night.kp.state !== 'van', null, 30000);
  await sleep(1500);
  const pos = { a: await A.ev(() => [window.game.night.kp.x, window.game.night.kp.z]), b: await B.ev(() => [window.game.night.kp.x, window.game.night.kp.z, window.game.night.kp.state]) };
  check('B sees him on foot where A\'s game has him', onFoot && Math.hypot(pos.a[0] - pos.b[0], pos.a[1] - pos.b[1]) < 3, JSON.stringify(pos));
  // (both out of the park while he locks up: outside the first gate that leads out)
  const outside = await A.ev(() => { const g = window.game.night.gates.find((q) => q.exit); return g.outside; });
  for (const P of [A, B]) await P.ev(([x, z]) => { const g = window.game, f = g.world.collision.findFreeSpot(x, z, 0.5); g.player.teleport(f.x, f.z); g.online.travelled(); }, outside);
  await sleep(1500);
  // lock all the gates on A (sped up), B sees them locked
  const gl = await A.ev(() => {
    const n = window.game.night, kp = n.kp, trace = [];
    let i = 0, last = '';
    for (; i < 20000 && !n.gates.every((g) => g.locked); i++) {
      n.updateKeeper(0.05); // (the game's own loop sends him on: 10 a second)
      const st = `${kp.state}:${kp.gate}`;
      if (st !== last || i % 2000 === 0) { trace.push([i, st, +kp.x.toFixed(1), +kp.z.toFixed(1), kp.idx, kp.path?.length, kp.target]); last = st; }
    }
    return { i, trace: trace.slice(0, 40), gates: n.gates.map((g) => [+g.x.toFixed(1), +g.z.toFixed(1), g.inside.map((v) => +v.toFixed(1))]), me: [window.game.player.position.x, window.game.player.position.z] };
  });
  log('gate loop', JSON.stringify({ i: gl.i, last: gl.trace.at(-1) }));
  const gatesB = await waitFor(B, () => window.game.night.gates.every((g) => g.locked), null, 20000);
  const gi = { a: await A.ev(() => ({ locked: window.game.night.gates.map((g) => g.locked), state: window.game.night.kp.state, bits: window.game.night.gateBits() })), b: await B.ev(() => ({ locked: window.game.night.gates.map((g) => g.locked), netG: window.game.night.netK?.g, s: window.game.night.netK?.s })) };
  check('gates he locks are locked on B too', gatesB, JSON.stringify(gi));

  // B in his torch, in the park: A's game chases and catches B; the server passes it on; B is walked out
  const torchSpot = () => A.ev(() => {
    const g = window.game, n = g.night, kp = n.kp;
    // (somewhere in the middle of the park, looking along a path)
    const mid = n.parkNodes[Math.floor(n.parkNodes.length / 2)], nb = mid.out[0]?.to || mid.out[0];
    kp.x = mid.x; kp.z = mid.z;
    kp.state = 'look'; kp.wait = 60;
    for (let a = 0; a < 16; a++) {
      kp.torch = kp.facing = (a / 16) * Math.PI * 2;
      const fx = -Math.sin(kp.torch), fz = -Math.cos(kp.torch);
      if (n.inPark(kp.x + fx * 4, kp.z + fz * 4) && g.world.collision.isFree(kp.x + fx * 4, kp.z + fz * 4, 0.4)) break;
    }
    const fx = -Math.sin(kp.torch), fz = -Math.cos(kp.torch);
    const f = g.world.collision.findFreeSpot(kp.x + fx * 4, kp.z + fz * 4, 0.4);
    return [f.x, f.z, n.inPark(f.x, f.z)];
  });
  const spot = await torchSpot();
  await A.ev(() => { const o = window.game.online, send = o.send.bind(o); window.__kc = 0; o.send = (m) => { if (m?.t === 'kc') window.__kc++; return send(m); }; });
  await sleep(3500); // (the server allows one map travel per 3 s)
  await B.ev(([x, z]) => { const g = window.game; g.player.teleport(x, z); g.online.travelled(); }, spot);
  const caught = await waitFor(B, () => window.game.night.caughtTonight, null, 60000);
  const sdB = await B.ev(() => ({ active: window.game.night.showdown.active, bars: !document.getElementById('showdown').hidden }));
  const fightA = await waitFor(A, () => window.game.night.kp.state === 'fight', null, 10000);
  const fightKp = await A.ev(() => ({ state: window.game.night.kp.state, target: window.game.night.kp.target }));
  const idB0 = await B.ev(() => window.game.online.myId);
  check('B, in his torch, is caught by the host\'s keeper: a showdown in B\'s game, and A\'s keeper squares up to B', spot[2] && caught && sdB.active && sdB.bars && fightA && fightKp.target === idB0, JSON.stringify({ spotInPark: spot[2], caught, sdB, fightKp }));
  // B loses (knocked out): comes round outside the park; A's keeper gets back to his rounds
  await B.ev(() => { window.game.night.showdown.me = 0; });
  const over = await waitFor(B, () => !window.game.night.showdown.active, null, 15000);
  const out = await B.ev(() => { const n = window.game.night, p = window.game.player.position; return { outside: !n.inPark(p.x, p.z), told: /outside the park/.test(document.getElementById('toast').textContent), down: n.keeperDown }; });
  const backA = await waitFor(A, () => window.game.night.kp.state !== 'fight', null, 10000);
  check('B loses the showdown: comes round outside the park, and A\'s keeper gets back to his rounds', over && out.outside && out.told && !out.down && backA, JSON.stringify({ over, ...out, backA }));
  await sleep(6000);
  const kc = await A.ev(() => ({ sent: window.__kc, state: window.game.night.kp.state }));
  check('the host\'s keeper catches B once, not over and over', kc.sent >= 1 && kc.sent <= 2 && kc.state !== 'chase', JSON.stringify(kc));
  // a lobby game at night (cage football: the cage is in the park): the keeper leaves the players in it alone
  // till it's over (tag and hide and seek are in The Bongs, outside the park, where he doesn't go)
  const idB = await B.ev(() => window.game.online.myId);
  await A.ev(() => document.querySelector('#lobby-games [data-start="cage"]').click());
  const tagOn = await waitFor(A, () => window.game.lobbyGames.playing, null, 30000) && await waitFor(B, () => window.game.lobbyGames.playing, null, 30000);
  await sleep(3000); // (everyone placed for kick-off)
  const kc0 = await A.ev(() => window.__kc);
  const lit = await A.ev((id) => {
    const n = window.game.night, kp = n.kp, q = window.game.online.remotes.get(id).object.position;
    kp.x = q.x + 2.5; kp.z = q.z; kp.state = 'look'; kp.wait = 60; n.spared = null;
    kp.torch = kp.facing = Math.atan2(-(q.x - kp.x), -(q.z - kp.z));
    return { inPark: n.inPark(q.x, q.z), seen: n.targets().find((t) => t.id === id) };
  }, idB);
  await sleep(6000);
  const during = await A.ev(() => ({ kc: window.__kc, state: window.game.night.kp.state, chasing: window.game.night.kp.target ?? null, game: window.game.lobbyGames.playing }));
  check('in a lobby game (cage football) at night, the keeper leaves the players alone', tagOn && lit.inPark && during.kc === kc0 && during.state !== 'chase' && during.game === true, JSON.stringify({ tagOn, lit, kc0, during }));
  await A.ev(() => window.game.lobbyGames.send({ a: 'stop' }));
  await waitFor(A, () => !window.game.lobbyGames.playing, null, 15000);
  await waitFor(B, () => !window.game.lobbyGames.playing, null, 15000);

  // B is caught again and wins the showdown: he's out for the night, for everyone, and the gates open on both
  await sleep(4500); // (spared for a moment after the last catch; the server allows one map travel per 3 s)
  const spot2 = await torchSpot();
  await B.ev(([x, z]) => { const g = window.game; g.player.teleport(x, z); g.online.travelled(); }, spot2);
  const again = await waitFor(B, () => window.game.night.showdown.active, null, 60000);
  await B.ev(() => { window.__god = setInterval(() => { window.game.night.showdown.me = 100; }, 30); }); // (B can take it)
  // B lands real kicks once the fight is on (the server adds them up: a win needs enough to floor him, no faster
  // than they can be thrown; stunned, he can't block, so each one does a kick's damage)
  await waitFor(B, () => window.game.night.showdown.phase === 'fight', null, 15000);
  await B.ev(() => new Promise((done) => {
    const sd = window.game.night.showdown;
    const t = setInterval(() => {
      if (!sd.active || sd.phase !== 'fight' || sd.him <= 0) { clearInterval(t); done(); return; }
      sd.stun = 1; sd.swing = null;
      sd.hitHim('kick', {});
    }, 600); // (a kick's cooldown is 0.55 s)
  }));
  const beat = await waitFor(A, () => window.game.night.keeperDown, null, 15000);
  const doneB = await waitFor(B, () => !window.game.night.showdown.active, null, 15000);
  await B.ev(() => clearInterval(window.__god));
  await sleep(1500);
  const after = {
    a: await A.ev(() => { const n = window.game.night; return { down: n.keeperDown, state: n.kp.state, open: n.gates.every((g) => !g.locked), seen: n.keeper.object.visible, toast: document.getElementById('toast').textContent }; }),
    b: await B.ev(() => { const n = window.game.night; return { down: n.keeperDown, state: n.kp.state, open: n.gates.every((g) => !g.locked), seen: n.keeper.object.visible, won: n.showdown.won }; }),
  };
  check('B wins the showdown: he\'s gone for everyone, the gates open on A and B, and A hears who did it', again && beat && doneB && after.b.won && after.a.down && after.b.down && after.a.state === 'off' && after.b.state === 'off' && after.a.open && after.b.open && !after.a.seen && !after.b.seen && /Guest 2 knocked/.test(after.a.toast), JSON.stringify({ again, beat, doneB, ...after }));

  // anyone can skip the night: B (not the host) presses Z, and the lobby's clock jumps to the morning for both
  const dayOf = (P) => P.ev(() => window.game.night.minutes);
  await B.ev(() => window.game.input.press('KeyZ'));
  const skipped = await waitFor(A, () => window.game.night.minutes > 3 * 60 && window.game.night.minutes < 11 * 60, null, 15000);
  await sleep(500);
  const sk = { A: +(await dayOf(A)).toFixed(1), B: +(await dayOf(B)).toFixed(1), toastA: await toast(A), toastB: await toast(B) };
  check('B skips the night online: morning on both screens', skipped && Math.abs(sk.A - sk.B) < 1 && sk.B > 3 * 60 && sk.B < 11 * 60, JSON.stringify(sk)); // (the toast is often the keeper's 'Morning…' by now)

  // and the day: by day online the button offers 8 pm; straight after a skip Z is turned down (3 s apart),
  // then A (the host this time) presses Z and it's just before 8 pm on both screens
  await B.ev(() => window.game.input.press('KeyZ'));
  await sleep(200);
  const tooSoon = { toast: await toast(B), at: +(await dayOf(B)).toFixed(1) };
  check('a second skip within 3 s is turned down', /few seconds/.test(tooSoon.toast) && tooSoon.at < 11 * 60, JSON.stringify(tooSoon));
  await sleep(3200);
  const dayBtn = { A: await A.ev(() => document.getElementById('btn-night').textContent), B: await B.ev(() => document.getElementById('btn-night').textContent) };
  check('online by day, everyone gets the Wait till 8 pm button', /8 pm/.test(dayBtn.A) && /8 pm/.test(dayBtn.B), JSON.stringify(dayBtn));
  await A.ev(() => window.game.input.press('KeyZ'));
  const dusk = await waitFor(B, () => window.game.night.minutes > 19 * 60 + 50 && window.game.night.minutes < 20 * 60, null, 15000);
  await sleep(300);
  const dk = { A: +(await dayOf(A)).toFixed(1), B: +(await dayOf(B)).toFixed(1), toastB: await toast(B) };
  check('A skips the day online: just before 8 pm on both screens, and B hears who did it', dusk && Math.abs(dk.A - dk.B) < 1 && /Guest 1 skipped the day/.test(dk.toastB), JSON.stringify(dk));

  // B leaves: on its own again it carries on from the lobby's time (not back to its own ?time=08:00)
  await B.ev(() => window.game.online.leave());
  await sleep(1500);
  const [ca5, cb5] = await clocks();
  check('after leaving, B carries on from the lobby\'s time', Math.abs(ca5 - cb5) < 1 && !(await B.ev(() => window.game.online.active)), `A ${ca5.toFixed(1)} B ${cb5.toFixed(1)}`);
} catch (e) {
  fail.push(`exception: ${e.stack || e}`);
  console.log('  FAIL exception', e);
}
check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
await Promise.all([A.browser.close(), B.browser.close()]);
console.log(`\n${ok.length} ok, ${fail.length} failed (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
process.exit(fail.length ? 1 : 0);
