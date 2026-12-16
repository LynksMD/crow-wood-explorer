// The park keeper's rounds and chases (issue 70) in a headless Chrome.
//   node keepertest.mjs [url]     e.g. http://localhost:5199/ (a vite preview of a build)
// Covers: he starts from the Bancroft Road gate or the Barnes Road gate, the other one the next night;
// parks by it, locks every other gate first and his own last, without getting stuck or jumping, and
// climbs the fence across the north end where there's no way round → at 9:15 he goes
// out through his gate and locks it behind him → in a chase he never jumps back to where it started
// (you leave the park: he stops at its edge and looks round there) → out of his torch his meter drains
// and he loses you, and carries on from where the chase ended. Exits 1 on any failed check.
import puppeteer from 'puppeteer-core';

const base = new URL(process.argv[2] || 'http://localhost:5199/');
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ok = [], fail = [], errors = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(name); console.log(cond ? '  ok  ' : '  FAIL', name, info); };

const browser = await puppeteer.launch({
  executablePath: chrome, headless: 'new', protocolTimeout: 900000, timeout: 300000,
  args: ['--window-size=1280,720', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('explorer.quality', 'low');
    localStorage.setItem('explorer.drs', '0');
    localStorage.setItem('explorer.onboarded', '1');
  });
  const url = new URL(base.href);
  url.search = '?clock=on&time=19:30';
  await page.goto(url.href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: 600000, polling: 500 });
  await page.evaluate(() => window.game.startFreeRoam());
  const ev = (f, ...a) => page.evaluate(f, ...a);

  // a night's lock-up, the player out of his way (outside the park, by a gate he doesn't start from)
  const lockUp = (dayOffset) => ev((dayOffset) => {
    const g = window.game, n = g.night, kp = n.kp;
    if (n.phase === 'night') { n.setTime(n.week - n.minutes + 12 * 60); n.update(0.05); } // (morning first)
    n.setTime(n.week - n.minutes + dayOffset * 1440 + 20 * 60);
    const away = n.gates.find((q, i) => q.exit && !n.starts.includes(i));
    g.player.teleport(away.outside[0], away.outside[1]);
    let slowest = 0, maxLift = 0;
    const timed = () => { const t0 = performance.now(); n.update(0.05); slowest = Math.max(slowest, performance.now() - t0); };
    for (let i = 0; i < 4 && kp.state !== 'van'; i++) timed();
    const start = n.startGate, round = [...n.round], S = n.vanSpot;
    const vanToGate = Math.hypot(S.x - n.gates[start].outside[0], S.z - n.gates[start].outside[1]);
    const order = [];
    let t = 0, maxStep = 0, last = null, stuckFor = 0, worstStuck = 0, lastLocked = 0, jump = null, pre = null;
    for (; t < 1200 && !n.gates.every((q) => q.locked); t += 0.05) {
      pre = { st: kp.state, gate: kp.gate, idx: kp.idx, len: kp.path?.length, next: kp.path?.[kp.idx]?.map((v) => +v.toFixed(1)), end: kp.path?.at(-1)?.map((v) => +v.toFixed(1)), replans: kp.replans, entering: kp.entering };
      timed();
      if (kp.state !== 'van') maxLift = Math.max(maxLift, n.keeper.object.position.y - g.world.heightAt(kp.x, kp.z));
      n.gates.forEach((q, i) => { if (q.locked && !order.includes(i)) { order.push(i); lastLocked = t; } });
      if (kp.state !== 'van') {
        const step = last ? Math.hypot(kp.x - last[0], kp.z - last[1]) : 0;
        if (step > maxStep) { maxStep = step; if (step > 2) jump = { t: +t.toFixed(1), step: +step.toFixed(1), from: last.map((v) => +v.toFixed(1)), to: [+kp.x.toFixed(1), +kp.z.toFixed(1)], pre, me: [g.player.position.x, g.player.position.z].map((v) => +v.toFixed(1)) }; }
        last = [kp.x, kp.z];
        stuckFor = kp.speed < 0.2 && kp.state === 'walk' ? stuckFor + 0.05 : 0;
        worstStuck = Math.max(worstStuck, stuckFor);
      }
    }
    const lockedAt = [kp.x, kp.z], inside = n.gates[start].inside;
    const sideOK = Math.hypot(lockedAt[0] - inside[0], lockedAt[1] - inside[1]) < 3; // (his side of his gate: the park's)
    for (let i = 0; i < 700; i++) n.update(0.05); // (a while after: off on his rounds, in the park)
    return { start, starts: n.starts, round, order, secs: +t.toFixed(0), lastLocked: +lastLocked.toFixed(0), vanToGate: +vanToGate.toFixed(1), worstStuck: +worstStuck.toFixed(1), maxStep: +maxStep.toFixed(2), sideOK, slowest: +slowest.toFixed(1), maxLift: +maxLift.toFixed(2), state: kp.state, inPark: n.inPark(kp.x, kp.z), at: [+kp.x.toFixed(1), +kp.z.toFixed(1)], jump };
  }, dayOffset);

  const a = await lockUp(0);
  console.log('night 1', JSON.stringify(a));
  const b = await lockUp(1);
  console.log('night 2', JSON.stringify(b));
  check('his start gate is the Bancroft Road or the Barnes Road gate, and the van parks by it', a.starts.length === 2 && a.starts.includes(a.start) && a.vanToGate < 40, JSON.stringify({ starts: a.starts, start: a.start, vanToGate: a.vanToGate }));
  check('he locks every other gate first, his own gate last', a.order.length === a.round.length && a.order.at(-1) === a.start && a.order.join() === a.round.join(), JSON.stringify({ order: a.order, round: a.round }));
  check('he gets round every gate without getting stuck on one or jumping', a.secs < 900 && b.secs < 900 && a.worstStuck < 3 && b.worstStuck < 3 && a.maxStep < 5 && b.maxStep < 5, JSON.stringify({ secs: [a.secs, b.secs], worstStuck: [a.worstStuck, b.worstStuck], maxStep: [a.maxStep, b.maxStep] }));
  check('he locks his own gate from the park side, then he\'s in the park on his rounds', a.sideOK && b.sideOK && a.inPark && b.inPark && a.state !== 'walk' && b.state !== 'walk', JSON.stringify({ sideOK: [a.sideOK, b.sideOK], inPark: [a.inPark, b.inPark], state: [a.state, b.state] }));

  check('where there\'s no way round (the fence across the north end) he climbs over, up and down, not through', Math.max(a.maxLift, b.maxLift) > 0.6 && Math.max(a.maxLift, b.maxLift) < 2.2, JSON.stringify({ maxLift: [a.maxLift, b.maxLift] }));
  console.log('  (slowest keeper update, ms, incl. tonight\'s van stop and his first walks:', a.slowest, b.slowest, ')');
  check('the next night he starts from the other gate, and locks it last', b.start !== a.start && b.starts.includes(b.start) && b.order.at(-1) === b.start && b.vanToGate < 40, JSON.stringify({ night1: a.start, night2: b.start, order: b.order, vanToGate: b.vanToGate }));

  // 9:15: out through his own gate, locked behind him, and back to the van
  const out = await ev(() => {
    const g = window.game, n = g.night, kp = n.kp, gate = n.gates[n.startGate];
    // (him well inside the park first)
    const mid = n.parkNodes[Math.floor(n.parkNodes.length / 2)];
    kp.x = mid.x; kp.z = mid.z; kp.state = 'look'; kp.wait = 30;
    n.setTime(n.week - n.minutes + 21 * 60 + 15);
    const legs = [];
    let unlocked = false, t = 0;
    for (; t < 200 && kp.state !== 'away' && kp.state !== 'off'; t += 0.05) {
      n.update(0.05);
      if (kp.leg && legs.at(-1) !== kp.leg) legs.push(kp.leg);
      if (!gate.locked) unlocked = true;
    }
    return { legs, unlocked, relocked: gate.locked, allLocked: n.gates.every((q) => q.locked), state: kp.state, secs: +t.toFixed(0), timedOut: t > 119 && legs.at(-1) !== 'van' };
  });
  check('at 9:15 he goes out through his own gate, unlocks it, locks it behind him and drives off', out.legs.join() === 'gate,out,van' && out.unlocked && out.relocked && out.allLocked && (out.state === 'away' || out.state === 'off') && !out.timedOut, JSON.stringify(out));

  // a chase: you run out of the park; he never jumps back to where the chase started
  const chase = await ev(() => {
    const g = window.game, n = g.night, kp = n.kp, col = g.world.collision;
    n.setTime(n.week - n.minutes + 20 * 60 + 40); // (his shift again: put him out on his rounds)
    n.keeperDown = false;
    n.arrive();
    for (let i = 0; i < 4000 && kp.state === 'van'; i++) n.update(0.05);
    n.lockAll(true);
    // him on a patrol walk to the far side, then he sees you near a way out
    const gate = n.gates.find((q) => q.exit), [ix, iz] = gate.inside;
    const far = n.parkNodes.reduce((b, q) => (Math.hypot(q.x - ix, q.z - iz) > Math.hypot(b.x - ix, b.z - iz) ? q : b));
    const p0 = col.findFreeSpot(ix + (ix - gate.x) * 3, iz + (iz - gate.z) * 3, 0.4);
    kp.x = p0.x; kp.z = p0.z;
    n.walkTo(far.x, far.z, 'patrol');
    for (let i = 0; i < 30; i++) n.update(0.05); // (a little way along it)
    const startedAt = [kp.x, kp.z];
    const pathAhead = kp.path[kp.idx];
    // you, a few metres in front of him between him and the gate, then out through the gate
    kp.facing = kp.torch = Math.atan2(-(gate.x - kp.x), -(gate.z - kp.z));
    const f = col.findFreeSpot(kp.x - Math.sin(kp.facing) * 4, kp.z - Math.cos(kp.facing) * 4, 0.4);
    g.player.teleport(f.x, f.z);
    n.sus.set('me', 1);
    n.update(0.05);
    kp.state = 'chase'; kp.target = 'me'; kp.lx = f.x; kp.lz = f.z; // (his patrol path is still there, as before)
    let chased = false, maxStep = 0, last = [kp.x, kp.z], t = 0, ended = null;
    for (; t < 40; t += 0.05) {
      // you head out of the park (over the locked gate) and keep going
      const outsideAt = [gate.outside[0] + (gate.outside[0] - gate.x) * 4, gate.outside[1] + (gate.outside[1] - gate.z) * 4];
      if (chased && t > 1) g.player.teleport(outsideAt[0], outsideAt[1]);
      n.update(0.05);
      if (kp.state === 'chase') chased = true;
      maxStep = Math.max(maxStep, Math.hypot(kp.x - last[0], kp.z - last[1]));
      last = [kp.x, kp.z];
      if (chased && kp.state !== 'chase') { ended = [kp.x, kp.z]; break; }
    }
    const endSpot = ended || [kp.x, kp.z];
    return {
      chased, lost: !!ended, state: kp.state, caught: !!n.caughtTonight, secs: +t.toFixed(1), maxStep: +maxStep.toFixed(2),
      endToGate: +Math.hypot(endSpot[0] - gate.x, endSpot[1] - gate.z).toFixed(1),
      endToStart: +Math.hypot(endSpot[0] - startedAt[0], endSpot[1] - startedAt[1]).toFixed(1),
      endToOldPath: pathAhead ? +Math.hypot(endSpot[0] - pathAhead[0], endSpot[1] - pathAhead[1]).toFixed(1) : null,
      inPark: n.inPark(kp.x, kp.z), meter: +(n.sus.get('me') || 0).toFixed(2),
    };
  });
  check('you leave the park mid-chase: he gives up at its edge (no teleport back to where the chase began)', chase.chased && chase.lost && !chase.caught && chase.maxStep < 0.6 && chase.endToGate < 15, JSON.stringify(chase));

  // out of his torch (behind him, beyond arm's reach), his meter drains and he loses you
  const cone = await ev(() => {
    const g = window.game, n = g.night, kp = n.kp, col = g.world.collision;
    const mid = n.parkNodes[Math.floor(n.parkNodes.length / 3)];
    kp.x = mid.x; kp.z = mid.z; kp.state = 'look'; kp.wait = 30; kp.path = null;
    n.sus = new Map([['me', 1]]);
    // you in front of him: he's after you
    let dir = 0;
    for (let a = 0; a < 16; a++) {
      dir = (a / 16) * Math.PI * 2;
      const x = kp.x - Math.sin(dir) * 6, z = kp.z - Math.cos(dir) * 6;
      if (n.inPark(x, z) && col.isFree(x, z, 0.4) && !col.crossesWall(kp.x, kp.z, x, z)) break;
    }
    kp.facing = kp.torch = dir;
    const f = col.findFreeSpot(kp.x - Math.sin(dir) * 6, kp.z - Math.cos(dir) * 6, 0.4);
    g.player.teleport(f.x, f.z);
    n.update(0.05);
    kp.state = 'chase'; kp.target = 'me'; kp.lx = f.x; kp.lz = f.z; n.sus.set('me', 1);
    n.update(0.05);
    const began = kp.state;
    // now you keep out of his torch: 8 m behind him, wherever he turns
    const meter = [];
    let t = 0, endedAt = null;
    for (; t < 15; t += 0.05) {
      const bx = kp.x + Math.sin(kp.facing) * 8, bz = kp.z + Math.cos(kp.facing) * 8;
      if (n.inPark(bx, bz) && col.isFree(bx, bz, 0.4)) g.player.teleport(bx, bz);
      n.update(0.05);
      if (Math.round(t * 20) % 20 === 0) meter.push(+(n.sus.get('me') || 0).toFixed(2));
      if (kp.state !== 'chase') { endedAt = [kp.x, kp.z]; break; }
    }
    // (he carries on from there: no jump anywhere, a walk at most; you well out of his way)
    const away = n.gates.find((q) => q.exit);
    g.player.teleport(away.outside[0] + (away.outside[0] - away.x) * 6, away.outside[1] + (away.outside[1] - away.z) * 6);
    let maxStep = 0, last = [kp.x, kp.z];
    for (let i = 0; i < 200; i++) { n.update(0.05); maxStep = Math.max(maxStep, Math.hypot(kp.x - last[0], kp.z - last[1])); last = [kp.x, kp.z]; }
    return { began, lostAfter: endedAt ? +t.toFixed(1) : null, meter, state: kp.state, caught: !!n.caughtTonight, maxStepAfter: +maxStep.toFixed(2) };
  });
  check('out of his torch, his meter drains and he loses you (about 5 s), and looks round from there', cone.began === 'chase' && cone.lostAfter !== null && cone.lostAfter < 7 && cone.meter.length > 2 && cone.meter.at(-1) < cone.meter[0] && !cone.caught && cone.maxStepAfter < 0.6, JSON.stringify(cone));

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('ran to the end', false, e.stack || String(e));
} finally {
  await browser.close();
}
console.log(`\n${ok.length} ok, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
