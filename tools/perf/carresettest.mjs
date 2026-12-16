// Online car reset (R) test: two headless Chromes in one lobby against a real lobby server.
//   node carresettest.mjs [url]     e.g. http://127.0.0.1:5313/ (a static build made with VITE_LOBBY_URL set)
// A gets into a car parked a few metres off the road (nose to the kerb), B gets in with them as a passenger,
// and A presses R. The car should go onto the road and stay there: no correction from the server pulling it
// back to the kerb, B still sat in it, and B seeing it where A's game has it. Then R again straight away is
// refused (too soon) without moving the car.
// Exits 1 on any failed check or page error. CHROME=path picks the browser; QUALITY=low|medium|high.
import puppeteer from 'puppeteer-core';

const url = new URL(process.argv[2] || 'http://127.0.0.1:5313/');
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
  page.setDefaultNavigationTimeout(LOAD_MS);
  page.setDefaultTimeout(LOAD_MS);
  page.on('pageerror', (e) => errors.push(`[${tag} pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag} console.error] ${m.text()}`); });
  await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
  return { browser, page, tag, ev: (f, ...a) => page.evaluate(f, ...a) };
}

// drawing gets a twentieth of the time (see online.mjs): the game still plays every frame
const drawLess = () => {
  const G = window.game.graphics, gl = window.game.renderer.getContext(), draw = G.render.bind(G), px = new Uint8Array(4);
  let next = 0;
  G.render = (dt) => {
    const t = performance.now();
    if (t < next) return;
    draw(dt);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    next = performance.now() + (performance.now() - t) * 19;
  };
};

async function ready(p, href) {
  await p.page.goto(href, { waitUntil: 'load' });
  await p.page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  await p.ev(drawLess);
  log(p.tag, 'menu ready');
}
const waitFor = (p, fn, arg, ms = NET_MS) => p.page.waitForFunction(fn, { timeout: ms, polling: 200 }, arg).then(() => true, () => false);
// count the server's corrections (fix → Vehicles.correct) and toasts
const spy = () => {
  const g = window.game, o = g.online, f = o.vehicles.correct.bind(o.vehicles);
  window.__fixes = 0; o.vehicles.correct = (p) => { window.__fixes++; return f(p); };
  o.net.on('fix', () => { window.__anyFix = (window.__anyFix || 0) + 1; });
  const h = g.vehicles.hud, t = h.toast.bind(h); window.__toasts = []; h.toast = (m, ...a) => { window.__toasts.push(m); return t(m, ...a); };
};

let A = null, B = null, code = null;
try {
  A = await launch('A');
  B = await launch('B');
  await Promise.all([ready(A, url.href), ready(B, url.href)]);
  await A.page.click('#btn-online');
  await A.page.waitForSelector('#btn-pick', { visible: true });
  await A.page.click('#btn-pick');
  await A.page.waitForSelector('#btn-create', { visible: true });
  await A.page.click('#btn-create');
  const aIn = await waitFor(A, () => window.game.online.myId !== null && !window.game.menu.isOpen);
  code = await A.ev(() => window.game.online.code);
  check('A creates a lobby', aIn, code || '');
  if (!aIn) throw new Error('A never got into the lobby');
  const invite = new URL(url.href); invite.searchParams.set('room', code);
  await B.page.goto(invite.href, { waitUntil: 'load' });
  await B.page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  await B.ev(drawLess);
  await B.page.click('#btn-pick');
  await B.page.waitForSelector('#btn-join', { visible: true });
  await B.page.click('#btn-join');
  const bIn = await waitFor(B, () => window.game.online.myId !== null && !window.game.menu.isOpen);
  check('B joins', bIn);
  if (!bIn) throw new Error('B never got into the lobby');
  check('A sees B', await waitFor(A, () => [...window.game.online.remotes.values()].some((r) => r.ready)));
  await A.ev(spy);
  await B.ev(spy);

  // --- A: a parked car that R moves 6–15 m (parked off the road, nose to the kerb), with a clear road ahead once it's there
  const pick = await A.ev(() => {
    const g = window.game, p = g.player.position, col = g.world.collision, V = g.vehicles;
    const slots = V.slots.filter((s) => !s.van && !V.live.has(s.id)).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z)).slice(0, 80);
    for (const slot of slots) {
      const v = V.vehicle(slot.id), s = v.state, x0 = s.x, z0 = s.z;
      V.backOnRoad(v);
      const moved = Math.hypot(s.x - x0, s.z - z0);
      V.respawn(v);
      if (moved >= 6 && moved <= 15) return { id: slot.id, moved };
    }
    return null;
  });
  check('found a car parked off the road', !!pick, pick ? `car ${pick.id}, R moves it ${pick.moved.toFixed(1)} m` : '');
  if (!pick) throw new Error('no car to test with');
  const carId = await A.ev((id) => {
    const g = window.game, v = g.vehicles.vehicle(id), s = v.state, col = g.world.collision;
    const side = [1, -1].map((k) => col.findFreeSpot(s.x + Math.cos(s.yaw) * 1.6 * k, s.z - Math.sin(s.yaw) * 1.6 * k, 0.42));
    const spot = side.sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0];
    g.player.teleport(spot.x, spot.z); g.online.travelled();
    v.locked = false;
    g.vehicles.enter(v);
    return g.vehicles.driving?.slot.id ?? null;
  }, pick.id);
  check('A is driving it', carId === pick.id);
  check('B sees A driving it', await waitFor(B, (id) => [...window.game.online.remotes.values()].some((r) => r.carId === id && !r.seat), carId, 30000));
  await sleep(3500); // (B's map travel: past the 3 s limit)
  await B.ev((id) => {
    const g = window.game, v = g.vehicles.live.get(id), s = v.state, col = g.world.collision;
    const side = [1, -1].map((k) => col.findFreeSpot(s.x + Math.cos(s.yaw) * 1.6 * k, s.z - Math.sin(s.yaw) * 1.6 * k, 0.42));
    const spot = side.sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0];
    g.player.teleport(spot.x, spot.z); g.online.travelled();
  }, carId);
  const offer = await waitFor(B, () => /^F get in with /.test(window.game.vehicles.interact(false)), null, 20000);
  if (offer) { await B.page.keyboard.press('KeyF'); }
  const riding = offer && await waitFor(B, (id) => window.game.vehicles.riding?.v.slot.id === id, carId, 20000);
  check('B gets in as a passenger', riding, offer ? '' : await B.ev(() => window.game.vehicles.interact(false)));
  await sleep(1500);
  await A.ev(() => { window.__fixes = 0; window.__anyFix = 0; window.__toasts = []; });
  await B.ev(() => { window.__fixes = 0; window.__anyFix = 0; window.__toasts = []; });

  // --- A presses R, with A's game sending its position 20 times a second, the way it does while the car's moving
  // (revving against the kerb, rolling to a stop): a parked car sends one a second, which hides the problem
  await A.ev(() => {
    const V = window.game.vehicles, f = V.backOnRoad.bind(V);
    V.backOnRoad = (v, ...a) => { const r = f(v, ...a); window.__resetTo = [v.state.x, v.state.z]; return r; }; // (where R put it)
    window.__busy = setInterval(() => window.game.online.sendState(true), 50);
  });
  await sleep(1000);
  const before = await A.ev(() => { const s = window.game.vehicles.driving.state; return [s.x, s.z]; });
  await A.page.keyboard.press('KeyR');
  await waitFor(A, () => !!window.__resetTo, null, 10000);
  const reset = await A.ev(() => window.__resetTo);
  await sleep(1000);
  await A.ev(() => clearInterval(window.__busy));
  await sleep(1500); // (any correction from the server has long arrived)
  const a = await A.ev(() => { const s = window.game.vehicles.driving?.state; return { at: s ? [s.x, s.z] : null, fixes: window.__fixes, toasts: window.__toasts }; });
  const moved = Math.hypot(reset[0] - before[0], reset[1] - before[1]);
  const kept = a.at ? Math.hypot(a.at[0] - reset[0], a.at[1] - reset[1]) : Infinity;
  const back = a.at ? Math.hypot(a.at[0] - before[0], a.at[1] - before[1]) : Infinity;
  check('R moves the car onto the road', moved > 3, `${moved.toFixed(1)} m; toasts ${JSON.stringify(a.toasts)}`);
  check('the server keeps it there (no correction back to the kerb)', a.fixes === 0 && kept < 0.5, `${a.fixes} corrections, now ${kept.toFixed(2)} m from where R put it, ${back.toFixed(2)} m from where it was before R`);
  const b = await B.ev((id) => {
    const g = window.game, v = g.vehicles.live.get(id), p = g.player.position;
    return { car: v ? [v.state.x, v.state.z] : null, riding: g.vehicles.riding?.v.slot.id === id, onCar: v ? Math.hypot(p.x - v.state.x, p.z - v.state.z) : Infinity, fixes: window.__anyFix };
  }, carId);
  const seen = b.car ? Math.hypot(b.car[0] - a.at[0], b.car[1] - a.at[1]) : Infinity;
  check('B sees the car where A has it', seen < 1, `${seen.toFixed(2)} m apart`);
  if (riding) check('B is still sat in it, with it', b.riding && b.onCar < 0.05, `riding ${b.riding}, ${b.onCar.toFixed(2)} m off the car, ${b.fixes} corrections for B`);

  // --- R again straight away: refused (too soon), and the car doesn't move
  await A.ev(() => { window.__toasts = []; });
  const before2 = await A.ev(() => { const s = window.game.vehicles.driving.state; return [s.x, s.z]; });
  await A.page.keyboard.press('KeyR');
  await sleep(1500);
  const again = await A.ev(() => { const s = window.game.vehicles.driving.state; return { at: [s.x, s.z], toasts: window.__toasts, fixes: window.__fixes }; });
  check('R again straight away does nothing', Math.hypot(again.at[0] - before2[0], again.at[1] - before2[1]) < 0.3 && again.fixes === 0, `toasts ${JSON.stringify(again.toasts)}, ${again.fixes} corrections`);
} catch (e) {
  check('test ran to the end', false, e.message);
} finally {
  if (code) log('lobby', code);
  await Promise.all([A?.browser.close(), B?.browser.close()]);
}
const errs = errors.filter((e) => !/favicon|ERR_CONNECTION_REFUSED|404/.test(e));
console.log(`\nPASS ${ok.length}  FAIL ${fail.length}  page errors ${errs.length}`);
for (const f of fail) console.log('  FAIL', f);
for (const e of errs.slice(0, 20)) console.log('  ', e);
process.exit(fail.length || errs.length ? 1 : 0);
