// A paper round in a lobby, against a real lobby server: the server watches it (server/jobs.js) and pays
// every paper and the bonus as it sees them done (`job` → { a: 'paid', n, earned } back).
//   npm run server                                     (terminal 1: lobby on :8787)
//   npx vite build && npx vite preview --port 5297     (it forwards /room and /api)
//   node tools/perf/onlinejobtest.mjs http://localhost:5297/
// The bike's ridden in straight lines at 9 m/s (no faster than a push bike: the server would refuse it), not
// teleported as in jobtest.mjs. Exits 1 on any failed check or page error. CHROME=path picks the browser.
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://localhost:5297/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = [], fail = [], errors = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(name); console.log(cond ? 'ok  ' : 'FAIL', name, info); };

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000,
  args: ['--window-size=960,600', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 960, height: 600 });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
  await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', 'low'); localStorage.setItem('explorer.character', 'explorer'); localStorage.setItem('explorer.drs', '0'); });
  const ev = (f, ...a) => page.evaluate(f, ...a);
  const until = async (f, ms = 20000, ...a) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(f, ...a)) return true; await sleep(60); } return false; };
  const tap = async (k) => { await page.keyboard.down(k); await sleep(90); await page.keyboard.up(k); };
  const prompt = () => ev(() => document.getElementById('prompt').textContent);
  const left = () => ev(() => window.game.jobs.active?.stops.length ?? 0);

  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: 600000, polling: 500 });

  // a lobby of one: Online → pick → Create
  await page.click('#btn-online');
  await page.waitForSelector('#btn-pick', { visible: true });
  await page.click('#btn-pick');
  await page.waitForSelector('#btn-create', { visible: true });
  await page.click('#btn-create');
  console.log('loaded');
  check('in a lobby', await until(() => window.game.online.myId !== null && !window.game.menu.isOpen, 90000));
  await ev(() => {
    const g = window.game;
    g.john.update = () => {}; g.onboarding.skip?.(); g.life.enabled = false;
    window.__paid = [];
    g.online.net.on('job', (m) => window.__paid.push(m));
    window.__fixes = 0;
    g.online.net.on('fix', () => { window.__fixes++; });
  });
  const paid = () => ev(() => window.__paid.reduce((s, m) => s + m.n, 0));

  console.log('to the shop');
  // map travel to the corner shop (allowed once every 3 s, as the map's own travel does it)
  await ev(() => {
    const g = window.game, e = g.interiors.entrances.find((d) => d.name === 'the corner shop');
    g.player.teleport(e.x + e.nx * 2, e.z + e.nz * 2);
    g.online.travelled();
  });
  await sleep(1500);

  // in, up to Raj, "Got any jobs going?" → the paper round → "I'll do it"
  await ev(() => { const I = window.game.interiors; I.enter(I.entrances.find((e) => e.name === 'the corner shop')); });
  await until(() => window.game.interiors.inside && !window.game.interiors.busy);
  await ev(() => { const g = window.game, c = g.interiors.current.room.counter; g.player.teleport(c.x, c.z); });
  await until(() => /F talk to Raj/.test(document.getElementById('prompt').textContent));
  await tap('KeyF');
  await until(() => window.game.interiors.menu?.open);
  const menu = () => ev(() => [...document.querySelectorAll('.shop-items button')].map((b) => b.textContent).join('|') + document.querySelector('.shop-brief').textContent);
  for (const n of [2, 1, 1]) { const was = await menu(); await tap(`Digit${n}`); await until((w) => [...document.querySelectorAll('.shop-items button')].map((b) => b.textContent).join('|') + document.querySelector('.shop-brief').textContent !== w || !!window.game.jobs.active, 8000, was); }
  check('took the paper round', await until(() => window.game.jobs.active?.kind === 'paper'));
  await ev(() => window.game.interiors.leave());
  await until(() => !window.game.interiors.inside && !window.game.interiors.busy);
  await sleep(500);

  // on the push bike outside
  check('on the push bike', await ev(() => {
    const g = window.game, v = g.vehicles.live.get(g.bikes.entries.find((e) => e.type.kind === 'pedal').id);
    g.vehicles.enter(v);
    return g.vehicles.driving === v;
  }));
  // rides to (x, z) in a straight line at `speed` m/s, the bike stood still between steps (so the physics adds
  // nothing), through walls and fences on the way (the lobby server has no map: what it checks is the speed)
  await ev(() => {
    const col = window.game.world.collision, orig = { resolve: col.resolve.bind(col), eachCircle: col.eachCircle.bind(col), eachSegment: col.eachSegment.bind(col) };
    window.__ghost = false;
    col.resolve = (x, z, r, ig) => (window.__ghost ? { x, z } : orig.resolve(x, z, r, ig));
    col.eachCircle = (...a) => (window.__ghost ? undefined : orig.eachCircle(...a));
    col.eachSegment = (...a) => (window.__ghost ? undefined : orig.eachSegment(...a));
    window.__ride = (tx, tz, speed) => new Promise((resolve) => {
      let steps = 0;
      window.__ghost = true;
      const done = (ok) => { window.__ghost = false; resolve(ok); };
      const step = () => {
        const v = window.game.vehicles.driving;
        if (!v) return done(false);
        const s = v.state, dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz);
        if (d < 1 || ++steps > 1200) return done(d < 3); // (a wall or a fence can keep it a little way off)
        const k = Math.min(1, (speed * 0.05) / d);
        Object.assign(s, { x: s.x + dx * k, z: s.z + dz * k, yaw: Math.atan2(-dx, -dz), vx: 0, vz: 0, yawRate: 0, steer: 0 });
        v.ground = null;
        v.sync(0);
        setTimeout(step, 50);
      };
      step();
    });
  });
  console.log('riding');
  const t0 = Date.now();
  for (let i = 0; i < 8 && await left() > 0; i++) {
    const n = await left();
    // the nearest house left, to a spot 6 m out from its door
    const to = await ev(() => {
      const g = window.game, p = g.player.position, stops = g.jobs.active.stops;
      const d = stops.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a));
      return [d.x + d.nx * 6, d.z + d.nz * 6];
    });
    await page.evaluate((x, z) => window.__ride(x, z, 9), ...to);
    const can = await until(() => /V throw/.test(document.getElementById('prompt').textContent), 4000);
    await tap('KeyV');
    const thrown = await until((m) => (window.game.jobs.active?.stops.length ?? 0) < m, 4000, n);
    if (!can || !thrown) {
      check(`paper ${i + 1}`, false, JSON.stringify(await ev((to) => { const g = window.game, v = g.vehicles.driving, p = g.player.position, d = g.jobs.active?.stops.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a)); return { prompt: document.getElementById('prompt').textContent, to, bike: v && [v.state.x, v.state.z], me: [p.x, p.z], door: d && [d.x, d.z], fixes: window.__fixes, driving: !!v, able: g.jobs.active?.able, menu: g.menu.isOpen }; }, to)));
      break;
    }
    else console.log(`  paper ${i + 1}: ${await ev(() => window.__paid.length)} paid so far`);
  }
  check('round done in the game: £1.60 and the 90p bonus', await until(() => !window.game.jobs.active, 8000) && await ev(() => window.game.money.balance) === 2000 + 250, `${await ev(() => window.game.money.balance)} after ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  check('the server saw it all and paid it all', await until(() => window.__paid.reduce((s, m) => s + m.n, 0) === 250, 5000), `${await paid()}p in ${await ev(() => window.__paid.length)} payments`);
  check('…in nine payments (a paper at a time, then the bonus)', await ev(() => window.__paid.length === 9 && window.__paid.at(-1).n === 90 && window.__paid.at(-1).earned === 250), JSON.stringify(await ev(() => window.__paid.at(-1))));

  await ev(() => window.game.online.leave(true));
  check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
} catch (e) {
  check('ran', false, e.stack);
} finally {
  await browser.close();
}
console.log(`\n${ok.length} ok, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
