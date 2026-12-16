// Two-browser test of the lobby games: two separate headless Chromes in one lobby, against a real
// lobby server (server/games.js referees).
//   node lobbygames.mjs [url]     e.g. http://127.0.0.1:5199/ (npx vite --port 5199 with npm run server)
// Covers: the host's buttons in the lobby box → Once Bounce (ends, the serve, a dropped ball scores
// for the other player on both screens) → tag (both put in The Bongs, a tag passes "it", no
// leaving the wood) → car race (both in cars on the grid, held until green, checkpoints to the
// finish) → cage football (teams, kick-off spots, a goal counts on both screens) → hide and seek (a random
// seeker counts blind, the other hides in The Den, out of sight; the seeker looks in it and finds them) →
// no page errors.
// Exits 1 on any failed check. CHROME=path picks the browser; QUALITY=low|medium|high; ONLY=bounce,tag,…
import puppeteer from 'puppeteer-core';

const url = new URL(process.argv[2] || 'http://127.0.0.1:5199/');
const quality = process.env.QUALITY || 'low';
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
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
  await page.evaluateOnNewDocument((q) => {
    localStorage.setItem('explorer.quality', q);
    localStorage.setItem('explorer.drs', '0');
    localStorage.setItem('explorer.onboarded', '1');
  }, quality);
  return { browser, page, tag, ev: (f, ...a) => page.evaluate(f, ...a) };
}

async function ready(p, href) {
  await p.page.goto(href, { waitUntil: 'load' });
  await p.page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  log(p.tag, 'menu ready');
}

const waitFor = (p, fn, arg, ms = NET_MS) => p.page.waitForFunction(fn, { timeout: ms, polling: 200 }, arg).then(() => true, () => false);
const game = (p) => p.ev(() => window.game.lobbyGames.g && JSON.parse(JSON.stringify(window.game.lobbyGames.g)));
const pos = (p) => p.ev(() => { const q = window.game.player.position; return [q.x, q.z]; });

/** Walks the player (or their car) towards (x, z) at a believable speed, a step every 60 ms. */
const walkTo = (p, x, z, speed = 9, near = 0.8) => p.ev(async ([tx, tz, v, r]) => {
  const g = window.game, P = g.player.position;
  for (let i = 0; i < 4000; i++) {
    const car = g.vehicles.driving, s = car ? car.state : P;
    const dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz);
    if (d < r) return true;
    const step = Math.min(d, v * 0.06);
    if (car) { car.state.x += (dx / d) * step; car.state.z += (dz / d) * step; car.state.vx = car.state.vz = 0; P.x = car.state.x; P.z = car.state.z; car.sync(0); } else { P.x += (dx / d) * step; P.z += (dz / d) * step; P.y = g.world.heightAt(P.x, P.z); }
    await new Promise((res) => setTimeout(res, 60));
  }
  return false;
}, [x, z, speed, near]);

const stop = async (host, others) => {
  await host.ev(() => document.querySelector('#lobby-games [data-act="stop"]')?.click());
  for (const p of [host, ...others]) await waitFor(p, () => !window.game.lobbyGames.playing, null, 30000);
  await waitFor(host, () => !window.game.lobbyGames.g, null, 40000); // results come down after 20 s
};

const A = await launch('A');
const B = await launch('B');
try {
  await Promise.all([ready(A, url.href), ready(B, url.href)]);
  // --- A makes a lobby, B joins with the code
  await A.page.click('#btn-online');
  await A.page.waitForSelector('#btn-pick', { visible: true });
  await A.page.click('#btn-pick');
  // (no accounts here, so the lobby names them itself: A, who makes the lobby, is "Guest 1" and B is "Guest 2")
  await A.page.waitForSelector('#btn-create', { visible: true });
  await A.page.click('#btn-create');
  if (!(await waitFor(A, () => window.game.online.myId !== null && !window.game.menu.isOpen))) throw new Error('A never got into a lobby');
  const code = await A.ev(() => window.game.online.code);
  check('the host sees the five game buttons, and they need 2 players', await A.ev(() => [...document.querySelectorAll('#lobby-games [data-start]')].map((b) => `${b.dataset.start}${b.disabled ? '-' : ''}`).join() === 'bounce-,tag-,race,cage-,hide-'));
  await B.page.click('#btn-online');
  await B.page.waitForSelector('#btn-pick', { visible: true });
  await B.page.click('#btn-pick');
  await B.page.waitForSelector('#btn-join', { visible: true });
  await B.page.type('#online-code', code);
  await B.page.click('#btn-join');
  if (!(await waitFor(B, () => window.game.online.myId !== null && !window.game.menu.isOpen))) throw new Error('B never got into the lobby');
  await waitFor(A, () => window.game.online.remotes.size === 1);
  check('with 2 players, all five can be started; the guest sees who can start them',
    (await A.ev(() => document.querySelectorAll('#lobby-games [data-start]:not(:disabled)').length === 5))
    && (await B.ev(() => document.querySelector('#lobby-games .lg-hint')?.textContent.includes('Guest 1'))));
  const [idA, idB] = [await A.ev(() => window.game.online.myId), await B.ev(() => window.game.online.myId)];

  /* ------------------------------------------------------------ Once Bounce */
  if (!only || only.has('bounce')) {
    log('Once Bounce');
    await A.ev(() => document.querySelector('#lobby-games [data-start="bounce"]').click());
    const inA = await waitFor(A, () => window.game.football.link?.seat === 0);
    const inB = await waitFor(B, () => window.game.football.link?.seat === 1);
    check('both are in an online Once Bounce match, at opposite ends', inA && inB && (await A.ev(() => window.game.football.youSide)) === -(await B.ev(() => window.game.football.youSide)));
    check('the scoreboard has their names', await A.ev(() => document.querySelector('#game-side-cpu .game-name').textContent === 'Guest 2') && await B.ev(() => document.querySelector('#game-side-cpu .game-name').textContent === 'Guest 1'));
    const serving = await waitFor(A, () => window.game.football.m?.phase === 'serve' && window.game.football.m.server === 0, null, 30000);
    check('Alice serves first (her end, her ball)', serving);
    await A.ev(() => window.game.input.press('KeyF')); // drop the ball… and don't touch it
    const moving = await waitFor(B, () => window.game.football.m?.phase === 'juggle', null, 20000);
    check("Bob's game sees the serve", moving);
    // Alice lets it drop: Bob's point, on both screens (each from their own side)
    const pointA = await waitFor(A, () => window.game.football.m?.score[1] === 1, null, 30000);
    const pointB = await waitFor(B, () => window.game.football.m?.score[0] === 1, null, 30000);
    check('a dropped serve is the other player\'s point on both screens', pointA && pointB,
      JSON.stringify([await A.ev(() => window.game.football.m?.score), await B.ev(() => window.game.football.m?.score)]));
    check('Bob serves next', await waitFor(B, () => window.game.football.m?.phase === 'serve' && window.game.football.m.server === 0, null, 30000));
    check('map travel is refused during the game', await A.ev(() => window.game.lobbyGames.blocksTravel));
    await stop(A, [B]);
    check('stopping ends the match on both', await A.ev(() => !window.game.football.inMatch) && await B.ev(() => !window.game.football.inMatch));
  }

  /* -------------------------------------------------------------------- tag */
  if (!only || only.has('tag')) {
    log('tag');
    await A.ev(() => document.querySelector('#lobby-games [data-start="tag"]').click());
    const inWood = (p) => waitFor(p, () => {
      const m = window.game.lobbyGames.mode, q = window.game.player.position;
      if (!m?.arena) return false;
      let inside = false; const a = m.arena;
      for (let i = 0, j = a.length - 1; i < a.length; j = i++) if ((a[i][1] > q.z) !== (a[j][1] > q.z) && q.x < ((a[j][0] - a[i][0]) * (q.z - a[i][1])) / (a[j][1] - a[i][1]) + a[i][0]) inside = !inside;
      return inside;
    }, null, 30000);
    check('both are put in The Bongs', (await inWood(A)) && (await inWood(B)));
    const playing = await waitFor(A, () => window.game.lobbyGames.g?.phase === 'play', null, 30000);
    check('the whistle goes', playing);
    let g = await game(A);
    const it = g.it === idA ? A : B, runner = it === A ? B : A, runnerId = it === A ? idB : idA;
    log('it is', it.tag);
    // stay still, and let "it" walk over and touch
    const target = await pos(runner);
    await walkTo(it, target[0], target[1], 9, 1.0);
    const tagged = await waitFor(A, (id) => window.game.lobbyGames.g?.it === id, runnerId, 15000);
    check('running into someone tags them (on both screens)', tagged && (await B.ev((id) => window.game.lobbyGames.g?.it === id, runnerId)));
    // the new "it" can't tag straight back
    g = await game(A);
    check('no tag-backs for a moment', !!g.immune && Object.keys(g.immune).length === 1);
    // walking out of the wood: kept in
    const start = await pos(runner);
    await runner.ev(async () => {
      const g = window.game;
      for (let i = 0; i < 80; i++) { g.input.keys.add('KeyW'); await new Promise((r) => setTimeout(r, 50)); }
      g.input.keys.delete('KeyW');
    });
    check('you can\'t walk out of the wood', await inWood(runner), JSON.stringify([start, await pos(runner)]));
    check('no cars during tag', await A.ev(() => window.game.lobbyGames.blocksCars));
    await stop(A, [B]);
    check('after tag you can leave the wood again', await A.ev(() => window.game.player.bounds === null));
  }

  /* ------------------------------------------------------------------- race */
  if (!only || only.has('race')) {
    log('race');
    await A.ev(() => document.querySelector('#lobby-games [data-start="race"]').click());
    const carA = await waitFor(A, () => !!window.game.vehicles.driving && window.game.lobbyGames.g?.phase === 'grid', null, 30000);
    const carB = await waitFor(B, () => !!window.game.vehicles.driving, null, 30000);
    check('both are in cars on the grid', carA && carB, JSON.stringify(await A.ev(() => window.game.lobbyGames.g?.route?.map((c) => c.n) || { g: window.game.lobbyGames.g?.k, phase: window.game.lobbyGames.g?.phase, toast: document.getElementById('toast').textContent })));
    check('the cars are different', (await A.ev(() => window.game.vehicles.myCarId)) !== (await B.ev(() => window.game.vehicles.myCarId)));
    check('held on the grid until green', await A.ev(() => window.game.vehicles.hold === true));
    const go = await waitFor(A, () => window.game.lobbyGames.g?.phase === 'go', null, 30000);
    check('the lights go green', go && (await A.ev(() => window.game.vehicles.hold === false)));
    const route = (await game(A)).route;
    // (the test steers the car straight at each checkpoint, through houses: its own physics is off)
    await A.ev(() => { const v = window.game.vehicles.driving; v.drive = () => 0; });
    for (let i = 1; i < route.length; i++) {
      await walkTo(A, route[i].p[0], route[i].p[1], 30, 4);
      const passed = await waitFor(A, ([id, n]) => window.game.lobbyGames.g?.racers?.[id]?.next > n || window.game.lobbyGames.g?.racers?.[id]?.ms != null, [idA, i], 10000);
      check(`checkpoint ${i} (${route[i].n}) counts`, passed);
      if (!passed) break;
    }
    const done = await waitFor(B, (id) => window.game.lobbyGames.g?.racers?.[id]?.ms != null, idA, 10000);
    check('Alice\'s finish time reaches Bob', done, done ? String(await B.ev((id) => window.game.lobbyGames.g.racers[id].ms, idA)) : '');
    await stop(A, [B]);
    check('the race lets go of the cars', await A.ev(() => window.game.vehicles.hold === false));
    for (const p of [A, B]) await p.ev(() => window.game.vehicles.exit(true));
  }

  /* ------------------------------------------------------------------ cage */
  if (!only || only.has('cage')) {
    log('cage');
    await A.ev(() => document.querySelector('#lobby-games [data-start="cage"]').click());
    const kick = await waitFor(A, () => window.game.lobbyGames.g?.k === 'cage', null, 30000);
    const g = await game(A);
    check('teams: Alice is Red, Bob is Blue', kick && g.teams[0][0] === idA && g.teams[1][0] === idB);
    const nearGoal = (p, team) => p.ev((t) => { const gl = window.game.world.cage.goals[t], q = window.game.player.position; return Math.hypot(gl.x - q.x, gl.z - q.z) < 9; }, team);
    await sleep(1500);
    check('kick-off: each in their own half', (await nearGoal(A, 0)) && (await nearGoal(B, 1)));
    check('Bob sees Alice labelled Red', await B.ev(() => [...window.game.online.remotes.values()][0]?.badge === 'Red'));
    await waitFor(A, () => window.game.lobbyGames.g?.phase === 'play', null, 30000);
    // Alice (the ball host) puts it in the far goal (goal 1)
    // (the server won't count a goal from a ball that just jumped further than it can fly, GAME.ballJumpMs:
    // so it's put down 10 m out rolling slowly at the goal, then, a few seconds later, knocked in from wherever it got to)
    await A.ev(() => {
      const g = window.game, gl = g.world.cage.goals[1], b = g.football.ball;
      b.position.set(gl.x + gl.nx * 10, g.world.heightAt(gl.x, gl.z) + 0.3, gl.z + gl.nz * 10);
      b.velocity.set(-gl.nx * 2, 0.5, -gl.nz * 2);
      b.airborne = true;
    });
    await sleep(2500);
    await A.ev(() => {
      const g = window.game, gl = g.world.cage.goals[1], b = g.football.ball;
      const dx = gl.x - b.position.x, dz = gl.z - b.position.z, d = Math.hypot(dx, dz) || 1;
      b.velocity.set((dx / d) * 10, 0.5, (dz / d) * 10);
      b.airborne = true;
    });
    const goal = await waitFor(B, () => window.game.lobbyGames.g?.score?.[0] === 1, null, 15000);
    check('a goal counts on both screens', goal && (await A.ev(() => window.game.lobbyGames.g.score[0] === 1)), JSON.stringify(await B.ev(() => window.game.lobbyGames.g?.score)));
    await stop(A, [B]);
  }

  /* --------------------------------------------------------- hide and seek */
  if (!only || only.has('hide')) {
    log('hide and seek');
    await A.ev(() => document.querySelector('#lobby-games [data-start="hide"]').click());
    const started = await waitFor(A, () => window.game.lobbyGames.mode?.kind === 'hide') && await waitFor(B, () => window.game.lobbyGames.mode?.kind === 'hide');
    let g = await game(A);
    check('hide and seek starts on both, with a seeker picked by the server', started && [idA, idB].includes(g.seeker), `seeker ${g.seeker}`);
    const seeker = g.seeker === idA ? A : B, hider = seeker === A ? B : A, hiderId = hider === A ? idA : idB;
    const atDen = (p) => p.ev(() => { const s = window.game.lobbyGames.g.start, q = window.game.player.position; return Math.hypot(s[0] - q.x, s[1] - q.z) < 9; });
    await sleep(1500);
    check('both meet at The Den', (await atDen(A)) && (await atDen(B)));
    check('counting: the seeker\'s screen is dark, the hider\'s isn\'t', await waitFor(seeker, () => window.game.lobbyGames.g?.phase === 'hide' && !document.getElementById('hs-blind').hidden, null, 20000)
      && await hider.ev(() => document.getElementById('hs-blind').hidden));
    // the hider crawls into The Den
    const door = await hider.ev(() => { const d = window.game.play.hideouts.find((h) => h.main).doors[0]; return [d.x, d.z]; });
    await walkTo(hider, door[0], door[1], 5, 0.5);
    await hider.ev(() => window.game.input.press('KeyF'));
    const inDen = await waitFor(hider, () => window.game.play.ride?.item?.main === true, null, 5000);
    check('F at The Den: the hider is in it', inDen, await hider.ev(() => document.getElementById('prompt').textContent));
    const unseen = await waitFor(seeker, (id) => { const r = window.game.online.remotes.get(id); return r && r.ride?.startsWith('hide:') && !r.character.object.visible && !window.game.online.labels().length; }, hiderId, 15000);
    check('the seeker can\'t see them in the den, or their name', unseen, await seeker.ev((id) => { const r = window.game.online.remotes.get(id); const it = window.game.play.byId.get(r?.ride?.split('/')[0]); return JSON.stringify({ ride: r?.ride, visible: r?.character?.object.visible, labels: window.game.online.labels().map((l) => l.text), on: window.game.play.hideGame?.on, occ: it?.occ, type: it?.type, seats: [...window.game.play.remoteSeats.keys()], pose: r?.pose, near: window.game.play.near.includes(it) }); }, hiderId));
    // the seeker can't wander off while counting
    const before = await pos(seeker);
    await seeker.ev(() => { const P = window.game.player.position; const [x, z] = window.game.player.bounds(P.x + 3, P.z); P.x = x; P.z = z; });
    const after = await pos(seeker);
    check('the seeker stays put while counting', Math.hypot(after[0] - before[0], after[1] - before[1]) < 0.01);
    log('waiting for the count');
    const seeking = await waitFor(seeker, () => window.game.lobbyGames.g?.phase === 'seek' && document.getElementById('hs-blind').hidden, null, 70000);
    check('then the seeker can look', seeking);
    const denDoor = await seeker.ev(() => { const d = window.game.play.hideouts.find((h) => h.main).doors[0]; return [d.x, d.z]; });
    await walkTo(seeker, denDoor[0], denDoor[1], 6, 0.6);
    await sleep(300);
    const prompt = await seeker.ev(() => document.getElementById('prompt').textContent);
    check('next to The Den the seeker gets "look in The Den"', /look in The Den/.test(prompt), prompt);
    await seeker.ev(() => window.game.input.press('KeyF'));
    const over = await waitFor(hider, () => window.game.lobbyGames.g?.phase === 'over', null, 15000);
    g = await game(hider);
    check('looking in The Den finds them: everyone found, the seeker wins', over && g.why === 'all-found' && g.result.seekersWon && g.result.order[0].id === hiderId, JSON.stringify(g?.result));
    check('the hider is out of the den', await waitFor(hider, () => !window.game.play.ride, null, 5000));
    check('no cars in hide and seek', await A.ev(() => !window.game.lobbyGames.playing || window.game.lobbyGames.blocksCars));
    await waitFor(A, () => !window.game.lobbyGames.g, null, 40000);
  }
} catch (err) {
  fail.push(`crashed: ${err.message}`);
  console.error(err);
} finally {
  await Promise.all([A.browser.close(), B.browser.close()]).catch(() => {});
}
const errs = errors.filter((e) => !/favicon|ERR_CONNECTION_REFUSED|404/.test(e));
check('no page errors', !errs.length, errs.slice(0, 5).join(' | '));
console.log(`\n${ok.length} passed, ${fail.length} failed (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(fail.length ? 1 : 0);
