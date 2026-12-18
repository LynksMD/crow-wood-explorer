// Two-browser online test: two separate Chrome instances play in one lobby against a real lobby server.
//   node online.mjs [url]       e.g. http://127.0.0.1:8791/ (npx wrangler dev) or the deployed address
// Covers: create a lobby → join by invite link → each sees the other → movement arrives →
// ball kick shared → a punch knocks the other back → chat → gate shared → sat on a bench → riding as a passenger → character change → drop + reconnect → leave.
// Exits 1 on any failed check or page error. CHROME=path picks the browser; QUALITY=low|medium|high.
// SLOW_FRAME_MS=80 makes every frame take at least that long, the way CI's software renderer does.
import puppeteer from 'puppeteer-core';

const url = new URL(process.argv[2] || 'http://127.0.0.1:8791/');
const quality = process.env.QUALITY || 'low';
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LOAD_MS = Number(process.env.LOAD_TIMEOUT || 600000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = [], fail = [], errors = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`.trim()); console.log(cond ? '  ok  ' : '  FAIL', name, info); };
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

async function launch(tag) {
  // separate browser processes = separate localStorage (own token) and no background-tab throttling
  const browser = await puppeteer.launch({
    executablePath: chrome, headless: 'new', protocolTimeout: 900000, timeout: 300000,
    args: ['--window-size=960,600', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 600 });
  page.setDefaultNavigationTimeout(LOAD_MS);
  page.setDefaultTimeout(LOAD_MS);
  page.on('pageerror', (e) => errors.push(`[${tag} pageerror] ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    errors.push(`[${tag} console.error] ${m.text()}`);
  });
  await page.evaluateOnNewDocument((q) => {
    localStorage.setItem('explorer.quality', q);
    localStorage.setItem('explorer.drs', '0');
  }, quality);
  return { browser, page, tag, ev: (f, ...a) => page.evaluate(f, ...a) };
}

/**
 * With no graphics card (CI) one frame can take seconds to draw, and the game only moves on 0.05 s a frame: a
 * car with its foot down for 30 s went 0.2 m. So drawing gets a twentieth of the time, however slow it is (it
 * still has to work); every frame's played. With a graphics card that's nearly all of them.
 */
const drawLess = () => {
  const G = window.game.graphics, gl = window.game.renderer.getContext(), draw = G.render.bind(G), px = new Uint8Array(4);
  let next = 0;
  G.render = (dt) => {
    const t = performance.now();
    if (t < next) return;
    draw(dt);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // (waits till it's really drawn)
    next = performance.now() + (performance.now() - t) * 19;
  };
};

const slowFrames = (ms) => { const G = window.game.graphics, draw = G.render.bind(G); G.render = (dt) => { const t = performance.now(); draw(dt); while (performance.now() - t < ms); }; };

async function ready(p, href) {
  await p.page.goto(href, { waitUntil: 'load' });
  await p.page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  await p.ev(drawLess);
  if (process.env.SLOW_FRAME_MS) await p.ev(slowFrames, Number(process.env.SLOW_FRAME_MS));
  log(p.tag, 'menu ready');
}

const NET_MS = Number(process.env.NET_TIMEOUT || 90000); // a loaded machine can take ~40 s to open a lobby socket
const waitFor = (p, fn, arg, ms = NET_MS) => p.page.waitForFunction(fn, { timeout: ms, polling: 200 }, arg).then(() => true, () => false);

const A = await launch('A');
const B = await launch('B');
let code = null;
try {
  // load both at once (world generation is the slow part)
  await Promise.all([ready(A, url.href), ready(B, url.href)]);

  // --- A creates a lobby: Online → pick character → name → Create
  await A.page.click('#btn-online');
  await A.page.waitForSelector('#btn-pick', { visible: true });
  await A.page.click('#btn-pick');
  // (no accounts here, so the lobby names them itself: A, who makes the lobby, is "Guest 1" and B is "Guest 2")
  await A.page.waitForSelector('#btn-create', { visible: true });
  await A.page.click('#btn-create');
  const aIn = await waitFor(A, () => window.game.online.myId !== null && !window.game.menu.isOpen);
  code = await A.ev(() => window.game.online.code);
  check('A creates a lobby and is playing', aIn, code || '');
  if (!aIn) throw new Error(`A never got into the lobby: ${await A.ev(() => document.getElementById('online-status').textContent)}`);

  // --- B opens the invite link: character screen with the invite note → name → Join
  const invite = new URL(url.href); invite.searchParams.set('room', code);
  await B.page.goto(invite.href, { waitUntil: 'load' });
  await B.page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  await B.ev(drawLess); // (a new page)
  if (process.env.SLOW_FRAME_MS) await B.ev(slowFrames, Number(process.env.SLOW_FRAME_MS));
  const note = await B.ev(() => document.getElementById('chars-note').textContent);
  check('invite link shows the invite', note.includes(code), JSON.stringify(note));
  await B.page.click('#btn-pick');
  await B.page.waitForSelector('#btn-join', { visible: true });
  check('invite fills in the code', (await B.ev(() => document.getElementById('online-code').value)) === code);
  await B.page.click('#btn-join');
  const bIn = await waitFor(B, () => window.game.online.myId !== null && !window.game.menu.isOpen);
  check('B joins by invite link', bIn, bIn ? '' : await B.ev(() => document.getElementById('online-status').textContent));
  if (!bIn) throw new Error('B never got into the lobby');

  // --- each sees the other, drawn with a character and a name label
  check('A sees B', await waitFor(A, () => [...window.game.online.remotes.values()].some((r) => r.name === 'Guest 2' && r.ready)));
  check('B sees A', await waitFor(B, () => [...window.game.online.remotes.values()].some((r) => r.name === 'Guest 1' && r.ready)));
  check('lobby panel shows 2/4', await waitFor(B, () => document.getElementById('lobby-count')?.textContent === '2/4'));
  check('A is the ball host', (await A.ev(() => window.game.online.hostId === window.game.online.myId)) && (await B.ev(() => window.game.online.hostId !== window.game.online.myId)));

  // --- movement: A walks forward, B sees A's character move
  const remoteA = () => { const r = [...window.game.online.remotes.values()].find((x) => x.name === 'Guest 1'); return r ? [r.object.position.x, r.object.position.z] : null; };
  const before = await B.ev(remoteA);
  const aBefore = await A.ev(() => [window.game.player.position.x, window.game.player.position.z]);
  // hold W until A has covered some ground (CI renders in software at a few frames a second, and the
  // frame time is clamped, so a fixed 2 s may only be a step or two), then let the last update arrive
  await A.page.keyboard.down('KeyW');
  await waitFor(A, (a) => Math.hypot(window.game.player.position.x - a[0], window.game.player.position.z - a[1]) > 3, aBefore, 30000);
  await A.page.keyboard.up('KeyW'); await sleep(1500);
  const aAfter = await A.ev(() => [window.game.player.position.x, window.game.player.position.z]);
  const after = await B.ev(remoteA);
  const walked = Math.hypot(aAfter[0] - aBefore[0], aAfter[1] - aBefore[1]);
  const seen = Math.hypot(after[0] - before[0], after[1] - before[1]);
  const gap = Math.hypot(after[0] - aAfter[0], after[1] - aAfter[1]);
  check('B sees A walk', walked > 1 && seen > 1 && gap < 1.5, `walked ${walked.toFixed(1)} m, seen ${seen.toFixed(1)} m, gap ${gap.toFixed(2)} m`);

  // --- map travel (teleport) is accepted and shown
  const tp = await A.ev(() => { const g = window.game, p = g.player.position; g.player.teleport(p.x + 40, p.z + 10, 0); g.online.travelled(); return [g.player.position.x, g.player.position.z]; });
  // (polling, not a fixed sleep: CI renders in software at about a frame a second)
  await waitFor(B, (t) => { const r = [...window.game.online.remotes.values()].find((x) => x.name === 'Guest 1'); return r && Math.hypot(r.object.position.x - t[0], r.object.position.z - t[1]) < 1.5; }, tp, 30000);
  const afterTp = await B.ev(remoteA);
  const aNow = await A.ev(() => [window.game.player.position.x, window.game.player.position.z]);
  check('teleport is shared, not corrected', Math.hypot(afterTp[0] - tp[0], afterTp[1] - tp[1]) < 1.5 && Math.hypot(aNow[0] - tp[0], aNow[1] - tp[1]) < 3, `B sees ${afterTp.map((n) => n.toFixed(1))}, A at ${aNow.map((n) => n.toFixed(1))}`);

  // --- ball: B (guest) walks up to the ball and kicks; A (host) sees it move
  const ball0 = await A.ev(() => window.game.football.ball.position.toArray());
  await B.ev(async () => { const g = window.game, b = g.football.ball.position; g.player.teleport(b.x + 0.6, b.z + 0.6, 0); g.online.travelled(); });
  await sleep(3500); // past the 3 s travel limit before anyone else travels
  await B.page.keyboard.press('KeyF');
  await waitFor(A, (b0) => { const b = window.game.football.ball.position; return Math.hypot(b.x - b0[0], b.z - b0[2]) > 0.5; }, ball0, 30000);
  const ball1 = await A.ev(() => window.game.football.ball.position.toArray());
  const ballB = await B.ev(() => window.game.football.ball.position.toArray());
  const moved = Math.hypot(ball1[0] - ball0[0], ball1[2] - ball0[2]);
  check('guest kick moves the host\'s ball', moved > 0.5, `${moved.toFixed(1)} m`);
  await sleep(1500);
  const settleA = await A.ev(() => window.game.football.ball.position.toArray());
  const settleB = await B.ev(() => window.game.football.ball.position.toArray());
  check('ball agrees on both screens', Math.hypot(settleA[0] - settleB[0], settleA[2] - settleB[2]) < 1, `A ${settleA.map((n) => n.toFixed(1))} B ${settleB.map((n) => n.toFixed(1))} (B at kick ${ballB.map((n) => n.toFixed(1))})`);

  // --- a punch (src/game/Brawl.js): A steps up to B and presses V; B sees it and is knocked back
  const bAt = await B.ev(() => [window.game.player.position.x, window.game.player.position.z]);
  await A.ev((b) => { const g = window.game; g.player.teleport(b[0], b[1] + 1, 0); g.online.travelled(); }, bAt); // (facing north, at B)
  await waitFor(B, (b) => { const r = [...window.game.online.remotes.values()].find((x) => x.name === 'Guest 1'); return r && Math.hypot(r.object.position.x - b[0], r.object.position.z - b[1] - 1) < 1.2; }, bAt, 30000);
  await waitFor(A, () => window.game.online.strikeTargets().length > 0, null, 30000);
  const bBefore = await B.ev(() => [window.game.player.position.x, window.game.player.position.z]);
  // (every toast B shows, so a short one isn't missed between polls on a slow CI machine)
  await B.ev(() => { const h = window.game.brawl.hud, t = h.toast.bind(h); window.__toasts = []; h.toast = (m, ...a) => { window.__toasts.push(m); return t(m, ...a); }; });
  await A.page.keyboard.press('KeyV');
  const punched = await waitFor(B, () => window.__toasts.some((m) => m.includes('Guest 1 punched you')), null, 30000);
  // (polling: the knock-back plays out over frames, and CI renders about one a second)
  await waitFor(B, (b0) => window.game.player.position.z < b0[1] - 0.15, bBefore, 15000);
  const bAfter = await B.ev(() => [window.game.player.position.x, window.game.player.position.z]);
  check('a punch reaches the other player', punched && bAfter[1] < bBefore[1] - 0.15, `B knocked ${(bBefore[1] - bAfter[1]).toFixed(2)} m north`);

  // --- chat: A presses T, types, Enter; B's chat shows it
  await A.page.keyboard.press('KeyT'); await sleep(300);
  await A.page.keyboard.type('hello from the cage');
  await A.page.keyboard.press('Enter');
  check('chat reaches B', await waitFor(B, () => document.body.innerText.includes('hello from the cage'), null, NET_MS));

  // --- gate: A toggles the first gate through the game; B's gate follows
  const gi = await A.ev(() => { const gs = window.game.world.gates; const g = gs?.gates?.[0]; if (!g) return null; const open = !gs.isOpen(g); gs.toggle(g, open); return open; });
  if (gi === null) check('gate found', false);
  else check('gate is shared', await waitFor(B, (open) => window.game.world.gates.isOpen(window.game.world.gates.gates[0]) === open, gi), `open=${gi}`);

  // --- play equipment: B sits on a bench, A sees B sat on it (PlayKit.afterNet)
  const seat = await B.ev(() => {
    const g = window.game, p = g.player.position;
    const bench = g.play.items.filter((it) => it.type === 'seats').sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    const s = bench.spots[0];
    g.player.teleport(s.x, s.z); g.online.travelled();
    s.act();
    return { id: bench.id, x: bench.seats[0].x, z: bench.seats[0].z, riding: g.play.riding };
  });
  check('a bench to sit on', seat.riding, seat.id);
  check('the other player sees them sat on the bench', await waitFor(A, (s) => {
    const r = [...window.game.online.remotes.values()][0];
    return r?.pose === 'Sit' && Math.hypot(r.object.position.x - s.x, r.object.position.z - s.z) < 0.3;
  }, seat, 20000));
  await B.ev(() => window.game.play.leave());

  // --- a bike (src/game/bikes): B gets on the one by the start, A sees them riding it, then stood up again
  const bikeId = await B.ev(() => {
    const g = window.game, id = g.bikes.ids[0], v = g.vehicles.live.get(id), s = v.state;
    g.player.teleport(s.x + Math.cos(s.yaw) * 0.9, s.z - Math.sin(s.yaw) * 0.9); g.online.travelled();
    g.vehicles.startBreakIn({ v });
    return g.vehicles.driving?.slot.id;
  });
  await B.page.keyboard.down('KeyW');
  check('the other player sees them riding the bike', await waitFor(A, (id) => {
    const g = window.game, r = [...g.online.remotes.values()][0], v = g.vehicles.live.get(id);
    if (!r?.character?.object.visible || v?.driver !== r.id || !(v.crank !== 0.9)) return false;
    const V = g.camera.position.constructor, hip = r.character.object.getWorldPosition(new V());
    return Math.hypot(hip.x - v.group.position.x, hip.z - v.group.position.z) < 0.6 && hip.y - v.group.position.y > 0.6;
  }, bikeId, 30000), `bike ${bikeId}`);
  await B.page.keyboard.up('KeyW');
  await B.ev(() => window.game.vehicles.exit(true));
  check('and off it again', await waitFor(A, (id) => {
    const g = window.game, r = [...g.online.remotes.values()][0];
    return r.carId === null && g.vehicles.live.get(id).driver === null && r.character.object.visible && r.character.object.position.length() < 1e-6;
  }, bikeId, 30000));

  // --- a Sur-Ron: A sees B on it facing the way it faces, and B's wheelie (the front up) too
  const ron = await B.ev(() => {
    const g = window.game, id = g.bikes.ids.find((i) => g.vehicles.live.get(i).type.kind === 'surron'), v = g.vehicles.live.get(id), s = v.state;
    const k = g.world.collision.insideBuilding(s.x + Math.cos(s.yaw) * 0.9, s.z - Math.sin(s.yaw) * 0.9) ? -1 : 1;
    const o = g.owners.list.find((q) => q.id === id); if (o) { g.owners.knockOut(o); o.downT = -1e9; } // (its owner's out of it: ownertest.mjs has him)
    g.player.teleport(s.x + Math.cos(s.yaw) * 0.9 * k, s.z - Math.sin(s.yaw) * 0.9 * k); g.online.travelled();
    g.vehicles.startBreakIn({ v });
    // (held up at a steady angle, the way feathering the throttle does)
    window.__wheelie = setInterval(() => { v.wheelie.a = 0.45; v.wheelie.av = 0; }, 5);
    return g.vehicles.driving?.slot.id;
  });
  check('on the Sur-Ron', ron >= 2900, `${ron}`);
  check('the other player sees them on it, facing its way, the front up', await waitFor(A, (id) => {
    const g = window.game, r = [...g.online.remotes.values()][0], v = g.vehicles.live.get(id);
    if (!r?.character?.object.visible || v?.driver !== r.id || !v.chassis) return false;
    const Q = g.camera.quaternion.constructor, V = g.camera.position.constructor;
    const f = new V(0, 0, -1).applyQuaternion(r.character.object.getWorldQuaternion(new Q())), b = new V(0, 0, -1).applyQuaternion(v.group.quaternion);
    // (headings only: the wheelie tips the rider back and the ground tilts the bike, so compare the level directions)
    return (f.x * b.x + f.z * b.z) / (Math.hypot(f.x, f.z) * Math.hypot(b.x, b.z)) > 0.9 && v.chassis.rotation.x > 0.3;
  }, ron, 30000));
  await B.ev(() => { clearInterval(window.__wheelie); window.game.vehicles.exit(true); });
  check("and the front down once they're off", await waitFor(A, (id) => {
    const g = window.game, r = [...g.online.remotes.values()][0], v = g.vehicles.live.get(id);
    return r.carId === null && v.driver === null && Math.abs(v.chassis.rotation.x) < 0.01;
  }, ron, 30000));

  // --- a passenger: A drives a car, B walks up and gets in with them (F), rides along, and gets out
  const carId = await A.ev(() => {
    const g = window.game, p = g.player.position, col = g.world.collision;
    // the nearest one with a clear road ahead of it once it's lined up (R): it's got to go 8 m
    let slot = null, v = null;
    for (slot of g.vehicles.slots.filter((s) => !s.van && !g.vehicles.live.has(s.id)).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z)).slice(0, 30)) {
      v = g.vehicles.vehicle(slot.id);
      g.vehicles.backOnRoad(v);
      const s = v.state, fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
      if ([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].every((d) => col.isFree(s.x + fx * d, s.z + fz * d, 0.95))) break;
      g.vehicles.respawn(v);
    }
    // stood by its door where it is now (lined up on the road, R), and that's where the lobby's told we went:
    // a car moved after that (from the kerb to the road, a few metres) is a jump the server mayn't believe, and
    // its correction puts the car back half on the kerb, against whatever's there
    const s = v.state, side = [1, -1].map((k) => col.findFreeSpot(s.x + Math.cos(s.yaw) * 1.6 * k, s.z - Math.sin(s.yaw) * 1.6 * k, 0.42));
    const spot = side.sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0];
    g.player.teleport(spot.x, spot.z); g.online.travelled();
    v.locked = false;
    g.vehicles.enter(v);
    const h = g.vehicles.hud, t = h.toast.bind(h); window.__toasts = []; h.toast = (m, ...a) => { window.__toasts.push(m); return t(m, ...a); };
    return g.vehicles.driving?.slot.id ?? null;
  });
  check('A is driving a car', carId !== null, `car ${carId}`);
  check('B sees A driving it', await waitFor(B, (id) => [...window.game.online.remotes.values()].some((r) => r.carId === id && !r.seat), carId, 30000));
  await sleep(3500); // (past the 3 s map-travel limit since B got on the Sur-Ron)
  await B.ev((id) => {
    const g = window.game, v = g.vehicles.live.get(id), s = v.state;
    const spot = g.world.collision.findFreeSpot(s.x - Math.cos(s.yaw) * 1.6, s.z + Math.sin(s.yaw) * 1.6, 0.42);
    g.player.teleport(spot.x, spot.z); g.online.travelled();
  }, carId);
  const offer = await waitFor(B, () => /^F get in with Guest 1/.test(window.game.vehicles.interact(false)), null, 20000);
  check('B is offered the passenger seat', offer, await B.ev(() => window.game.vehicles.interact(false)));
  await B.page.keyboard.press('KeyF');
  check('B gets in as a passenger', await waitFor(B, (id) => window.game.vehicles.riding?.v.slot.id === id && window.game.vehicles.riding.seat === 1 && !window.game.player.object.visible, carId, 20000));
  check('A sees B get in (seat 1, hidden in the car)', await waitFor(A, (id) => {
    const r = [...window.game.online.remotes.values()][0];
    return r.carId === id && r.seat === 1 && !r.character.object.visible && window.__toasts.includes('Guest 2 got in');
  }, carId, 30000));
  // A drives off: B's game carries B along with the car, and the server doesn't pull B back
  const car0 = await A.ev(() => { const s = window.game.vehicles.driving.state; return [s.x, s.z]; });
  await B.ev(() => { const o = window.game.online, f = o.vehicles.correct.bind(o.vehicles); window.__fixes = 0; o.vehicles.correct = (p) => { window.__fixes++; return f(p); }; });
  await A.page.keyboard.down('KeyW');
  const drove = await waitFor(A, (c) => { const s = window.game.vehicles.driving.state; return Math.hypot(s.x - c[0], s.z - c[1]) > 8; }, car0, 30000);
  await A.page.keyboard.up('KeyW');
  // S brakes and then reverses: let go once it's stopped going forwards (moving backwards counts, so a
  // late look can't leave it reversing back the way it came)
  await A.page.keyboard.down('KeyS');
  await waitFor(A, () => { const s = window.game.vehicles.driving.state; return -Math.sin(s.yaw) * s.vx - Math.cos(s.yaw) * s.vz < 1; }, null, 20000);
  await A.page.keyboard.up('KeyS');
  await sleep(1500);
  const ride = await B.ev((c) => {
    const g = window.game, v = g.vehicles.riding?.v, p = g.player.position;
    if (!v) return { onCar: Infinity, went: 0, fixes: window.__fixes };
    return { onCar: Math.hypot(p.x - v.state.x, p.z - v.state.z), went: Math.hypot(p.x - c[0], p.z - c[1]), fixes: window.__fixes };
  }, car0);
  const aCar = await A.ev(() => { const s = window.game.vehicles.driving.state; return [s.x, s.z]; });
  const bSeen = await A.ev(() => { const r = [...window.game.online.remotes.values()][0]; return [r.object.position.x, r.object.position.z]; });
  check('B rides along with the car', ride.onCar < 0.05 && ride.went > 6 && ride.fixes === 0, `${ride.went.toFixed(1)} m, ${ride.onCar.toFixed(2)} m off the car, ${ride.fixes} corrections${drove ? '' : ' (A\'s car never got 8 m)'}`);
  check('A sees B in the car', Math.hypot(bSeen[0] - aCar[0], bSeen[1] - aCar[1]) < 1.5, `${Math.hypot(bSeen[0] - aCar[0], bSeen[1] - aCar[1]).toFixed(2)} m from A's car`);
  await B.page.keyboard.press('KeyF');
  check('B gets out', await waitFor(B, () => !window.game.vehicles.riding && window.game.player.object.visible, null, 20000));
  check('A sees B get out, on foot by the car', await waitFor(A, () => {
    const g = window.game, r = [...g.online.remotes.values()][0], s = g.vehicles.driving.state;
    return r.carId === null && r.character.object.visible && window.__toasts.includes('Guest 2 got out') && Math.hypot(r.object.position.x - s.x, r.object.position.z - s.z) < 4;
  }, null, 30000));
  await A.ev(() => window.game.vehicles.exit(true));

  // --- character change shows for the other player
  const chB0 = await A.ev(() => [...window.game.online.remotes.values()][0].characterId);
  await B.page.keyboard.press('KeyC'); await sleep(1500);
  const myChar = await B.ev(() => window.game.player.character.def.id);
  check('character change is shared', await waitFor(A, (id) => [...window.game.online.remotes.values()][0].characterId === id, myChar), `${chB0} → ${myChar}`);

  // --- B's connection drops: A sees "reconnecting", B reconnects into its slot
  await B.ev(() => window.game.online.net.ws.close(4000, 'test drop'));
  const away = await waitFor(A, () => [...window.game.online.remotes.values()].some((r) => r.away), null, NET_MS);
  const back = await waitFor(B, () => window.game.online.net?.open && window.game.online.remotes.size === 1, null, NET_MS);
  const backOnA = await waitFor(A, () => [...window.game.online.remotes.values()].every((r) => !r.away) && window.game.online.remotes.size === 1, null, NET_MS);
  check('dropped player reconnects into their slot', away && back && backOnA, `away=${away} back=${back} A sees back=${backOnA}`);

  // --- B leaves: A is told and B's character goes
  await B.ev(() => window.game.online.leave());
  check('leave is shown to A', await waitFor(A, () => window.game.online.remotes.size === 0, null, NET_MS));
} catch (e) {
  check('test ran to the end', false, e.message);
} finally {
  if (code) log('lobby', code);
  await Promise.all([A.browser.close(), B.browser.close()]);
}
const errs = errors.filter((e) => !/favicon|ERR_CONNECTION_REFUSED/.test(e));
console.log(`\nPASS ${ok.length}  FAIL ${fail.length}  page errors ${errs.length}`);
for (const f of fail) console.log('  FAIL', f);
for (const e of errs.slice(0, 20)) console.log('  ', e);
process.exit(fail.length || errs.length ? 1 : 0);
