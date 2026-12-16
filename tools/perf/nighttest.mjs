// Day and night (src/game/DayNight.js) in a headless Chrome.
//   node nighttest.mjs [url]     e.g. http://localhost:5199/ (a vite preview of a build)
// Covers: the clock runs (?clock=on), with no night strip by day → the park's bushes don't sit on a hide-and-seek
// spot → Lano following you goes home at dusk, and hide and seek stops → at dark the van drives in, the
// keeper locks every gate, K (hide and seek) and B (the cage) are refused → seen in his torch, he chases
// and catches you: a showdown (health bars, kept in the ring); stand there and he knocks you out, and you come
// round outside the park → hidden in a big bush right in front of him, he doesn't see you → Z waits
// till morning (after a showdown you win: he's out cold, the gates open, he's gone): gates open, Lano back, the keeper drives off → Story Mode holds the day → a first visit at
// night: the guide waits for morning, and dusk ends Lano's hello → ?clock=off: no
// clock, no keeper → no page errors. Exits 1 on any failed check. CHROME=path; QUALITY=low|medium|high.
import puppeteer from 'puppeteer-core';

const base = new URL(process.argv[2] || 'http://localhost:5199/');
const quality = process.env.QUALITY || 'low';
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LOAD_MS = Number(process.env.LOAD_TIMEOUT || 600000);
const ok = [], fail = [], errors = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`.trim()); console.log(cond ? '  ok  ' : '  FAIL', name, info); };
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

const browser = await puppeteer.launch({
  executablePath: chrome, headless: 'new', protocolTimeout: 900000, timeout: 300000,
  args: ['--window-size=1280,720', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});

async function open(query) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.setDefaultTimeout(LOAD_MS);
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
  await page.evaluateOnNewDocument((q) => {
    localStorage.setItem('explorer.quality', q);
    localStorage.setItem('explorer.drs', '0');
    localStorage.setItem('explorer.onboarded', '1');
  }, quality);
  const url = new URL(base.href);
  url.search = query;
  await page.goto(url.href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  await page.evaluate(() => window.game.startFreeRoam());
  return page;
}

/**
 * Runs the night `secs` game-seconds forward in steps of dt, off the render loop (the keeper walks, the
 * clock runs), until `until` (a function body over g, n = game.night) is true. Returns whether it was.
 */
const fastForward = (page, secs, until = 'false', dt = 0.05) => page.evaluate(([secs, until, dt]) => {
  const g = window.game, n = g.night, done = new Function('g', 'n', `return (${until});`);
  for (let t = 0; t < secs; t += dt) {
    n.update(dt);
    if (done(g, n)) return true;
  }
  return done(g, n);
}, [secs, until, dt]);

try {
  const page = await open('?clock=on&time=19:30');
  const ev = (f, ...a) => page.evaluate(f, ...a);
  const press = (code) => ev((c) => window.game.input.press(c), code);
  log('playing');

  // the clock and its HUD
  const c0 = await ev(() => ({ running: window.game.night.running, m: window.game.night.minutes, hud: document.getElementById('night-hud').classList.contains('show'), text: document.getElementById('night-clock').textContent }));
  await new Promise((r) => setTimeout(r, 3000));
  const c1 = await ev(() => window.game.night.minutes);
  check('the clock runs (6x real time), with no night strip by day', c0.running && !c0.hud && c1 > c0.m && c1 - c0.m < 1, JSON.stringify({ ...c0, after3s: c1 }));

  // the PR's bushes against main's hide-and-seek spots and the park's paths
  const b = await ev(() => {
    const g = window.game, bushes = g.night.bushes.list, spots = g.play.hideouts || [];
    const clash = [];
    for (const s of spots) for (const q of bushes) if (Math.hypot(s.x - q.x, s.z - q.z) < q.r + 1.6) clash.push([s.kind, s.name || s.index, +Math.hypot(s.x - q.x, s.z - q.z).toFixed(1), +q.r.toFixed(1)]);
    return { bushes: bushes.length, hideable: g.night.bushes.hideable.length, spots: spots.length, clash, lamps: g.night.lampGlow.count, gates: g.night.gates.length };
  });
  check('bushes round the park, some to hide in; lamps and gates found', b.bushes > 10 && b.hideable > 2 && b.lamps > 10 && b.gates >= 2, JSON.stringify({ ...b, clash: b.clash.length }));
  const lockedPark = await ev(() => {
    const n = window.game.night;
    return { gates: n.gates.length, ways: n.gates.filter((q) => q.exit).length, hideIn: n.bushes.hideable.filter((q) => n.inPark(q.x, q.z)).length, hut: n.huts.length && n.inPark(n.huts[0].x, n.huts[0].z) };
  });
  check('the part he locks: a gate on every way in, big bushes along the back-garden fences, the hut', lockedPark.gates >= 5 && lockedPark.ways >= 5 && lockedPark.hideIn >= 20 && lockedPark.hut, JSON.stringify(lockedPark));
  check('no park bush sits on a hide-and-seek spot', b.clash.length === 0, JSON.stringify(b.clash.slice(0, 6)));

  // dusk: Lano (following you) goes home; then hide and seek stops at dusk
  const lanoNear = await ev(() => { const g = window.game, l = g.npcs.find((n) => n.def.id === g.play.buddy.npc?.def.id) || g.play.buddy.npc; const p = l.object.position; g.player.teleport(p.x + 2, p.z + 2); return !!l; });
  await press('KeyL');
  await new Promise((r) => setTimeout(r, 300));
  const following = await ev(() => window.game.play.buddy.following);
  await ev(() => window.game.night.setTime(window.game.night.week - window.game.night.minutes + 20 * 60)); // 8 pm: locking up time
  await fastForward(page, 2, 'n.lanoAway');
  const away = await ev(() => { const g = window.game, l = g.play.buddy.npc; return { lanoAway: g.night.lanoAway, visible: l.object.visible, following: g.play.buddy.following, phase: g.night.phase, state: g.night.kp.state, closed: g.life.closed, who: g.night.who }; });
  check('at 8 pm Lano stops following you and goes home (hidden), the walkers go, Yusuf sets off', lanoNear && following && away.lanoAway && !away.visible && !away.following && away.phase === 'night' && away.state === 'van' && away.closed && away.who === 1, JSON.stringify({ followingBefore: following, ...away }));

  // K and B at night
  await press('KeyK');
  await new Promise((r) => setTimeout(r, 200));
  const kRefused = await ev(() => ({ toast: document.getElementById('toast').textContent, hs: window.game.hideSeek.phase }));
  check('K (hide and seek) is refused at night', kRefused.hs === null && /gone home/i.test(kRefused.toast), JSON.stringify(kRefused));

  // the van drives in, he gets out and locks every gate
  const parked = await fastForward(page, 240, "n.kp.state !== 'van'");
  const v = await ev(() => ({ state: window.game.night.kp.state, keeper: window.game.night.keeper.object.visible, van: window.game.night.van.visible }));
  check('the van drives in and he gets out', parked && v.keeper && v.van && v.state !== 'van', JSON.stringify(v));
  // (out of his way meanwhile: outside the park, so he only locks up)
  await ev(() => { const n = window.game.night, g = n.gates.find((q) => q.exit); window.game.player.teleport(g.outside[0], g.outside[1]); });
  const locked = await fastForward(page, 900, 'n.gates.every((q) => q.locked)');
  const lk = await ev(() => ({ locked: window.game.night.gates.filter((q) => q.locked).length, of: window.game.night.gates.length, state: window.game.night.kp.state }));
  check('the keeper locks every gate', locked, JSON.stringify(lk));

  // caught: in front of him, in his torch
  const caught = await ev(() => {
    const g = window.game, n = g.night, kp = n.kp;
    // (him somewhere in the middle of the park, his torch along an open bit of it)
    const mid = n.parkNodes[Math.floor(n.parkNodes.length / 2)];
    kp.x = mid.x; kp.z = mid.z;
    n.kp.state = 'look'; n.kp.wait = 30;
    for (let a = 0; a < 16; a++) {
      kp.torch = kp.facing = (a / 16) * Math.PI * 2;
      const x = kp.x - Math.sin(kp.torch) * 5, z = kp.z - Math.cos(kp.torch) * 5;
      if (n.inPark(x, z) && g.world.collision.isFree(x, z, 0.4) && !g.world.collision.crossesWall(kp.x, kp.z, x, z)) break;
    }
    const fx = -Math.sin(kp.torch), fz = -Math.cos(kp.torch);
    const f = g.world.collision.findFreeSpot(kp.x + fx * 5, kp.z + fz * 5, 0.4);
    g.player.teleport(f.x, f.z);
    const inPark = n.inPark(f.x, f.z);
    let chased = false;
    for (let i = 0; i < 400; i++) {
      n.update(0.05);
      if (n.kp.state === 'chase') chased = true;
      if (n.caughtTonight) break;
    }
    const sd = n.showdown, bars = document.getElementById('showdown'), p = g.player.position;
    const ui = () => ({ cutscene: document.body.classList.contains('cutscene'), title: bars.querySelector('.sd-title b').textContent, titleShown: !bars.querySelector('.sd-title').hidden, keys: bars.classList.contains('fight') || bars.classList.contains('keys'), call: bars.querySelector('.sd-call').textContent, warn: bars.classList.contains('warn'), frozen: !!g.player.frozen, hudHidden: getComputedStyle(document.getElementById('night-hud')).visibility === 'hidden' });
    const intro = ui();
    // the cutscene: the camera's on him (close), then round behind you; FIGHT! and the keys
    for (let i = 0; i < 12; i++) n.update(0.05); // (the camera swoops in)
    const camToHim = Math.hypot(g.camera.position.x - n.kp.x, g.camera.position.z - n.kp.z);
    for (let i = 0; i < 80 && sd.phase === 'intro'; i++) n.update(0.05);
    const camToMe = Math.hypot(g.camera.position.x - p.x, g.camera.position.z - p.z), camToHim2 = Math.hypot(g.camera.position.x - n.kp.x, g.camera.position.z - n.kp.z);
    const fighting = ui();
    let warned = null;
    for (let i = 0; i < 100 && !warned; i++) { n.update(0.05); if (sd.swing && !sd.swing.thrown) { n.update(0.05); warned = ui(); } }
    const fight = { active: sd.active, state: n.kp.state, bars: !!bars && !bars.hidden, ring: !!g.player.bounds, what: document.getElementById('night-what').textContent, intro, fighting, warned, cam: { camToHim, camToMe, camToHim2 } };
    // the player can't leave the ring
    const [rx, rz] = g.player.bounds ? g.player.bounds(p.x + 50, p.z) : [p.x + 50, p.z];
    fight.held = Math.hypot(rx - sd.c.x, rz - sd.c.z) <= 7.01;
    return { inPark, chased, caught: !!n.caughtTonight, ...fight };
  });
  check('seen in his torch: he chases you and catches you: a showdown, played as a cutscene (letterbox, his close-up, then over your shoulder; FIGHT!, the keys, step back! as he winds up; a ring you can\'t leave)', caught.inPark && caught.chased && caught.caught && caught.active && caught.state === 'fight' && caught.bars && caught.held && /Showdown/.test(caught.what) && caught.intro.cutscene && caught.intro.hudHidden && caught.intro.frozen && /Showdown/i.test(caught.intro.title) && caught.cam.camToHim < 3 && caught.cam.camToMe < caught.cam.camToHim2 && /Fight/i.test(caught.fighting.title) && caught.fighting.keys && !caught.fighting.frozen && caught.warned?.warn && /step back/i.test(caught.warned.call), JSON.stringify(caught));

  // stand there and he knocks you out: you come round outside the park, the gates still locked
  const lost = await ev(() => {
    const g = window.game, n = g.night, sd = n.showdown;
    let landed = 0, swung = 0, last = sd.me, lowest = sd.me;
    for (let i = 0; i < 1600 && sd.active; i++) {
      n.update(0.05);
      g.brawl.update(0.05, { allowed: true, hittable: true });
      if (sd.swing) swung++;
      if (sd.me < last) landed++;
      last = sd.me;
      lowest = Math.min(lowest, sd.me);
    }
    const p = g.player.position, bars = document.getElementById('showdown');
    return { over: !sd.active, won: sd.won, landed, lowest, me: sd.me, healed: g.player.health.hp === g.player.health.max && !g.player.health.down, him: sd.him, outside: !n.inPark(p.x, p.z), frozen: !!g.player.frozen, ring: !!g.player.bounds, bars: !bars.hidden, state: n.kp.state, locked: n.gates.every((q) => q.locked), toast: document.getElementById('toast').textContent, cutscene: document.body.classList.contains('cutscene') };
  });
  check('he knocks you out (your health, src/game/health.js, down to 0): you come round outside the park, patched up, the gates locked, and he gets back to his rounds', lost.over && lost.won === false && lost.landed >= 5 && lost.lowest === 0 && lost.healed && lost.outside && !lost.frozen && !lost.ring && !lost.bars && lost.state === 'look' && lost.locked && /outside the park/.test(lost.toast) && !lost.cutscene, JSON.stringify(lost));

  // hidden in a big bush, right in front of his torch
  const bush = await ev(() => {
    const g = window.game, n = g.night, kp = n.kp, b = n.bushes.hideable.find((q) => n.inPark(q.x, q.z));
    g.player.teleport(b.x, b.z);
    n.sus = new Map();
    // him 6 m off, his torch straight at it
    const fx = 6, f = g.world.collision.findFreeSpot(b.x + fx, b.z, 0.4);
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      kp.x = f.x; kp.z = f.z; kp.state = 'look'; kp.wait = 10;
      kp.facing = Math.atan2(-(b.x - f.x), -(b.z - f.z)); kp.torch = kp.facing;
      n.update(0.05);
      peak = Math.max(peak, n.suspicion || 0);
    }
    return { inBush: !!n.inBush, peak, state: kp.state, hud: document.getElementById('night-hud').classList.contains('show'), what: document.getElementById('night-what').textContent, clock: document.getElementById('night-clock').textContent };
  });
  check('in a big bush he looks straight at you and sees nothing', bush.inBush && bush.peak < 0.05 && bush.state !== 'chase', JSON.stringify(bush));
  const outside = await ev(() => { const g = window.game, n = g.night, q = n.gates.find((x) => x.exit).outside, f = g.world.collision.findFreeSpot(q[0], q[1], 0.5); g.player.teleport(f.x, f.z); n.sus = new Map(); n.suspicion = 0; n.update(0.05); return { inPark: n.inPark(f.x, f.z), hud: document.getElementById('night-hud').classList.contains('show'), btn: document.getElementById('btn-night').textContent, hidden: document.getElementById('btn-night').hidden }; });
  check('outside the park at night: no night strip, and the button offers morning', !outside.inPark && !outside.hud && /Wait till 8 am/.test(outside.btn) && !outside.hidden, JSON.stringify(outside));
  check('in the park at night the night strip shows (the time, and that you\'re hidden)', bush.hud && /Hidden in a bush/.test(bush.what) && /\d\d:\d\d/.test(bush.clock), JSON.stringify(bush));

  // the hut by the skate ramp: he looks straight in and doesn't see you
  const hut = await ev(() => {
    const g = window.game, n = g.night, kp = n.kp, h = n.huts[0];
    g.player.teleport(h.x, h.z);
    n.sus = new Map(); n.suspicion = 0;
    const f = g.world.collision.findFreeSpot(h.x + 6, h.z, 0.4);
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      kp.x = f.x; kp.z = f.z; kp.state = 'look'; kp.wait = 10;
      kp.facing = Math.atan2(-(h.x - f.x), -(h.z - f.z)); kp.torch = kp.facing;
      n.update(0.05);
      peak = Math.max(peak, n.suspicion || 0);
    }
    return { peak, state: kp.state, what: document.getElementById('night-what').textContent };
  });
  check('in the hut he looks straight in and doesn\'t see you', hut.peak < 0.05 && hut.state !== 'chase' && /hut/.test(hut.what), JSON.stringify(hut));

  // over a locked gate: Space at it climbs it
  const at = await ev(() => {
    const g = window.game, n = g.night, q = n.gates.find((x) => x.exit && x.locked);
    const dx = q.outside[0] - q.inside[0], dz = q.outside[1] - q.inside[1], L = Math.hypot(dx, dz);
    const x = q.x - (dx / L) * 0.7, z = q.z - (dz / L) * 0.7;
    g.player.teleport(x, z, Math.atan2(-dx, -dz));
    return { x, z, inPark: n.inPark(q.inside[0], q.inside[1]) };
  });
  await new Promise((r) => setTimeout(r, 300));
  await press('Space');
  await new Promise((r) => setTimeout(r, 2500));
  const over = await ev(([x, z]) => { const g = window.game, p = g.player.position, q = g.night.gates.reduce((a, b) => (Math.hypot(a.x - x, a.z - z) < Math.hypot(b.x - x, b.z - z) ? a : b)); return { locked: q.locked, moved: +Math.hypot(p.x - x, p.z - z).toFixed(2), nearOutside: Math.hypot(p.x - q.outside[0], p.z - q.outside[1]) < Math.hypot(p.x - q.inside[0], p.z - q.inside[1]) }; }, [at.x, at.z]);
  check('you can climb over a locked gate (Space)', over.locked && over.nearOutside && over.moved > 1, JSON.stringify({ ...at, ...over }));

  // 9:15: he goes home; still in the park, hidden, never caught: it's yours till morning
  const left = await ev(() => {
    const g = window.game, n = g.night, b = n.bushes.hideable.find((q) => n.inPark(q.x, q.z));
    g.player.teleport(b.x, b.z);
    n.inAtLock = true; n.caughtTonight = false;
    n.setTime(n.week - n.minutes + 21 * 60 + 16);
    n.update(0.05);
    return { toast: document.getElementById('toast').textContent, state: n.kp.state, locked: n.gates.every((q) => q.locked), phase: n.phase };
  });
  check('at 9:15 he goes home, the gates stay locked, and the park\'s yours', /never found you/.test(left.toast) && (left.state === 'leave' || left.state === 'away') && left.locked && left.phase === 'night', JSON.stringify(left));

  // a showdown you win (after his shift, him back for it): he goes down, the gates open, he's gone for the night
  const won = await ev(() => {
    const g = window.game, n = g.night, kp = n.kp, sd = n.showdown;
    const mid = n.parkNodes[Math.floor(n.parkNodes.length / 2)];
    const f = g.world.collision.findFreeSpot(mid.x, mid.z, 0.5);
    g.player.teleport(f.x, f.z);
    kp.x = f.x + 1; kp.z = f.z; kp.state = 'chase'; kp.target = 'me';
    n.caught();
    const started = sd.active;
    let kicks = 0, blocked = 0, fell = false;
    const p = g.player.position, beaten = (g.profile.data.progress.keeperBeaten || 0);
    for (let i = 0; i < 2400 && sd.active; i++) {
      sd.me = 100; // (you can take it)
      g.player.facing = Math.atan2(-(kp.x - p.x), -(kp.z - p.z));
      const close = Math.hypot(kp.x - p.x, kp.z - p.z) < 1.4;
      if (sd.phase === 'fight' && close && g.brawl.cool <= 0 && !g.brawl.pending) { g.brawl.strike('kick'); kicks++; }
      const was = sd.him;
      g.brawl.update(0.05, { allowed: true, hittable: true });
      if (sd.him === was - 2) blocked++;
      if (sd.phase === 'over') fell = true;
      n.update(0.05);
    }
    return { started, over: !sd.active, won: sd.won, kicks, blocked, fell, down: n.keeperDown, open: n.gates.every((q) => !q.locked), state: kp.state, visible: n.keeper.object.visible, what: document.getElementById('night-what').textContent, stat: (g.profile.data.progress.keeperBeaten || 0) - beaten, last: g.brawl.last };
  });
  check('beat him in a showdown: he goes down, the gates open and he\'s gone for the night', won.started && won.over && won.won && won.fell && won.kicks >= 10 && won.down && won.open && won.state === 'off' && !won.visible && /out for the night/.test(won.what) && won.stat === 1, JSON.stringify(won));

  // morning (Z): gates open, Lano back, he drives off
  await press('KeyZ');
  await page.waitForFunction(() => window.game.night.phase === 'day', { timeout: 20000, polling: 50 }); // (the key goes in on the next frame)
  const gone = await fastForward(page, 600, "n.kp.state === 'off'");
  const morning = await ev(() => { const g = window.game, n = g.night, kp = n.kp; return { phase: n.phase, open: n.gates.every((q) => !q.locked), lano: g.play.buddy.npc.object.visible, state: kp.state, van: n.van.visible, time: n.minutes, t: kp.t, leftAt: kp.leftAt, idx: kp.idx, len: kp.path?.length, at: [kp.x, kp.z], auth: n.authority }; });
  check('Z waits till 8 am: gates open, Lano back, the keeper gone', morning.phase === 'day' && morning.open && morning.lano && gone && !morning.van, JSON.stringify(morning));
  const back = await ev(() => window.game.night.keeperDown);
  check('he\'s back the next night (beaten only till morning)', back === false);

  // hide and seek with Lano stops when it gets dark
  const hsStop = await ev(() => {
    const g = window.game, n = g.night, l = g.play.buddy.npc, p = l.object.position;
    n.setTime(n.week - n.minutes + 17 * 60);
    for (let i = 0; i < 20; i++) n.update(0.05);
    g.player.teleport(p.x + 2, p.z);
    return true;
  });
  await press('KeyK');
  await new Promise((r) => setTimeout(r, 300));
  await press('Digit2'); // seek
  await new Promise((r) => setTimeout(r, 500));
  const hsOn = await ev(() => window.game.hideSeek.phase);
  await ev(() => { const n = window.game.night; n.setTime(n.week - n.minutes + 20 * 60); });
  await fastForward(page, 2, 'n.lanoAway');
  const hsAfter = await ev(() => ({ phase: window.game.hideSeek.phase, frozen: window.game.player.frozen, lano: window.game.play.buddy.npc.object.visible }));
  check('hide and seek stops at 8 pm (Lano goes home)', hsStop && hsOn && hsOn !== 'pick' ? hsAfter.phase === null && !hsAfter.frozen && !hsAfter.lano : false, JSON.stringify({ hsOn, ...hsAfter }));

  // Story Mode holds the day
  const story = await ev(() => {
    const n = window.game.night;
    n.holdDay(true);
    for (let i = 0; i < 40; i++) n.update(0.05);
    const a = { m: n.minutes, phase: n.phase, hud: document.getElementById('night-hud').classList.contains('show') };
    for (let i = 0; i < 200; i++) n.update(0.05);
    a.m2 = n.minutes;
    n.holdDay(false);
    return a;
  });
  check('Story Mode holds the afternoon (clock stopped, no night HUD)', story.m === 17 * 60 && story.m2 === story.m && !story.hud, JSON.stringify(story));

  // a few frames rendered at night, for errors
  await ev(() => { const n = window.game.night; n.setTime(n.week - n.minutes + 23 * 60); });
  await new Promise((r) => setTimeout(r, 3000));
  await page.close();

  // a first visit at night: the guide doesn't send you looking for Lano (he's at home) till morning
  const fv = await open('?clock=on&time=23:30');
  const fev = (f, ...a) => fv.evaluate(f, ...a);
  const guide = () => fev(() => { const o = window.game.onboarding; return { text: document.getElementById('guide').innerText.replace(/\s+/g, ' '), target: o.target?.id ?? null, intro: !!o.intro, met: o.state.met }; });
  const nearLano = () => fev(() => { const g = window.game, l = g.onboarding.lano, p = l.object.position, f = g.world.collision.findFreeSpot(p.x + 3, p.z, 0.4); g.player.teleport(f.x, f.z); });
  await fev(() => window.game.onboarding.replay());
  await nearLano();
  await new Promise((r) => setTimeout(r, 1500));
  const g1 = await guide();
  check('first visit at night: the guide says to see Lano in the morning, and he doesn\'t come over', /in the morning/i.test(g1.text) && !/Go and say hiya/.test(g1.text) && g1.target === null && !g1.intro, JSON.stringify(g1));
  await fev(() => window.game.input.press('KeyZ'));
  await fv.waitForFunction(() => !window.game.night.active, { timeout: 30000, polling: 200 });
  await nearLano();
  const met = await fv.waitForFunction(() => !!window.game.onboarding.intro && /Go and say hiya/.test(document.getElementById('guide').innerText), { timeout: 20000, polling: 200 }).then(() => true, () => false);
  const g2 = await guide();
  check('in the morning the guide points at Lano again and he comes to say hiya', met && /Go and say hiya/.test(g2.text), JSON.stringify(g2));
  await fev(() => { const n = window.game.night; n.setTime(n.week - n.minutes + 20 * 60 + 5); });
  await fv.waitForFunction(() => window.game.night.active, { timeout: 30000, polling: 200 });
  await new Promise((r) => setTimeout(r, 500));
  const g3 = { ...(await guide()), controlled: await fev(() => window.game.onboarding.lano.controlled), toast: await fev(() => document.getElementById('toast').textContent) };
  check('dusk during his hello: it stops and he goes home (not met yet)', !g3.intro && !g3.met && !g3.controlled && /in the morning/i.test(g3.text), JSON.stringify(g3));
  // met him: on his list, the things that need him wait till morning, and the guide doesn't point at them
  const list = await fev(() => {
    const o = window.game.onboarding;
    o.state.met = true; o.state.tasks = { swing: true, skate: true };
    o.render(true);
    return { later: [...document.querySelectorAll('#guide li.later')].map((li) => li.dataset.task), target: o.target?.id ?? null, text: document.getElementById('guide').innerText.replace(/\s+/g, ' ') };
  });
  check('at night the list items that need Lano wait till morning', list.later.join() === 'bounce,buddy' && list.target === null && /In the morning/.test(list.text), JSON.stringify(list));
  await fev(() => window.game.onboarding.replay()); // (leave the guide as a new player's)
  await fv.close();

  // ?clock=off (what automated runs get by default): nothing of the night
  const off = await open('');
  const o = await off.evaluate(() => { const n = window.game.night; for (let i = 0; i < 20; i++) n.update(0.05); return { running: n.running, phase: n.phase, keeper: n.kp.state, lamps: n.lampGlow.group.visible }; });
  check('automated browsers get ?clock=off: no clock, no keeper', !o.running && o.phase === 'day' && o.keeper === 'off' && !o.lamps, JSON.stringify(o));
  await off.close();
} catch (e) {
  fail.push(`exception: ${e.stack || e}`);
  console.log('  FAIL exception', e);
}

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
await browser.close();
console.log(`\n${ok.length} ok, ${fail.length} failed (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
process.exit(fail.length ? 1 : 0);
