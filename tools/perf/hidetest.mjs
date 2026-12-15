// Hide and seek with Lano in free roam (src/game/hide), in a headless Chrome.
//   node hidetest.mjs [url]     e.g. http://127.0.0.1:5199/ (a vite preview of a build)
// Covers: the hiding spots are built (The Den first, with its map label) → K near Lano opens the card
// → you seek: eyes shut, frozen, Lano goes into a spot and his name disappears; a wrong spot says
// "Nobody…", the right one finds him → you hide: F gets you into a spot (hidden), Lano counts and
// looks; out in the open next to him he spots you; tucked away far from him and the clock runs out,
// you win → K/Esc stops it → no page errors. SHOTS=dir saves pictures of a den, a log pile and bushes.
// Exits 1 on any failed check. CHROME=path picks the browser; QUALITY=low|medium|high.
import puppeteer from 'puppeteer-core';

const url = new URL(process.argv[2] || 'http://127.0.0.1:5199/');
const quality = process.env.QUALITY || 'low';
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shots = process.env.SHOTS || '';
const LOAD_MS = Number(process.env.LOAD_TIMEOUT || 600000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = [], fail = [], errors = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`.trim()); console.log(cond ? '  ok  ' : '  FAIL', name, info); };
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);

const browser = await puppeteer.launch({
  executablePath: chrome, headless: 'new', protocolTimeout: 900000, timeout: 300000,
  args: ['--window-size=1280,720', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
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
const ev = (f, ...a) => page.evaluate(f, ...a);
const waitFor = (fn, arg, ms = 20000) => page.waitForFunction(fn, { timeout: ms, polling: 100 }, arg).then(() => true, () => false);
const press = (code) => ev((c) => window.game.input.press(c), code);
const hs = () => ev(() => { const h = window.game.hideSeek; return { phase: h.phase, role: h.role }; });
const prompt = () => ev(() => document.getElementById('prompt').textContent);
/** Stand at (x, z) facing (yaw), on foot. */
const standAt = (x, z, yaw) => ev(([x, z, yaw]) => { window.game.player.teleport(x, z, yaw ?? window.game.player.facing); }, [x, z, yaw]);

try {
  await page.goto(url.href, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game && document.getElementById('menu')?.classList.contains('ready'), { timeout: LOAD_MS, polling: 500 });
  await ev(() => window.game.startFreeRoam());
  log('playing');

  const info = await ev(() => {
    const g = window.game, hs = g.play.hideouts;
    const kinds = {};
    for (const h of hs) kinds[h.kind] = (kinds[h.kind] || 0) + 1;
    return { n: hs.length, kinds, den: hs[0] && { name: hs[0].name, main: hs[0].main }, label: g.world.features.labels.some((l) => l.name === 'The Den'), mesh: !!g.world.group.getObjectByName('hideouts') || g.world.chunks?.length > 0 };
  });
  check('hiding spots are built: dens, log piles and bushes, The Den first and on the map', info.n >= 20 && info.kinds.den >= 2 && info.kinds.logs && info.kinds.bush && info.den?.main && info.label, JSON.stringify(info));

  if (shots) {
    // a look at each kind, from a few metres in front of its opening
    for (const kind of ['main', 'den', 'logs', 'bush']) {
      await ev((k) => {
        const g = window.game, h = g.play.hideouts.find((x) => (k === 'main' ? x.main : x.kind === k && !x.main));
        const d = h.doors[0], dx = d.x - h.x, dz = d.z - h.z, l = Math.hypot(dx, dz) || 1;
        g.player.teleport(h.x + (dx / l) * 6, h.z + (dz / l) * 6, Math.atan2(dx / l, dz / l));
        g.follow.yaw = g.player.facing; g.follow.reset?.(g.player);
      }, kind);
      await sleep(2500);
      await page.screenshot({ path: `${shots}/hide-${kind}.png` });
    }
  }

  /* ------------------------------------------------------- you seek, Lano hides */
  log('you seek');
  const lanoAt = await ev(() => { const p = window.game.npcs.find((n) => n.def.character === 'friend').object.position; return [p.x, p.z]; });
  await standAt(lanoAt[0] + 3, lanoAt[1]);
  await sleep(300);
  await press('KeyK');
  check('K near Lano opens the card', await waitFor(() => !document.getElementById('hs-card').hidden && window.game.hideSeek.phase === 'pick'));
  await press('Digit2');
  check('2: you seek; eyes shut and you can\'t move', await waitFor(() => window.game.hideSeek.phase === 'count' && !document.getElementById('hs-blind').hidden && window.game.player.frozen));
  // skip the count
  await ev(() => { window.game.hideSeek.until = performance.now(); });
  check('then the seeking starts', await waitFor(() => window.game.hideSeek.phase === 'seek' && document.getElementById('hs-blind').hidden && !window.game.player.frozen));
  const lano = await ev(() => {
    const g = window.game, h = g.hideSeek, npc = h.lano, s = h.lanoSpot;
    return { hidden: !npc.object.visible, inSpot: s?.occ[0] === 'lano', far: Math.hypot(s.x - h.from.x, s.z - h.from.z), spot: s.id, label: !document.querySelector('#labels')?.textContent.includes(npc.name) };
  });
  check('Lano is in a hiding spot near you, out of sight, no name over him', lano.hidden && lano.inSpot && lano.far < 145 && lano.label, JSON.stringify(lano));
  // a wrong spot first
  const wrong = await ev(() => { const g = window.game, s = g.play.hideouts.find((h) => h !== g.hideSeek.lanoSpot); return [s.doors[0].x, s.doors[0].z]; });
  await standAt(wrong[0], wrong[1]);
  await sleep(400);
  const p1 = await prompt();
  check('at another spot: "F look in/behind…"', /^F look (in|behind)/.test(p1), p1);
  await press('KeyF');
  await sleep(300);
  check('nobody there', /^Nobody/.test(await ev(() => document.getElementById('ob-pop').textContent)) && (await hs()).phase === 'seek');
  // the shout: told which way
  await ev(() => { window.game.hideSeek.nextShout = 0; });
  check('Lano shouts "Coo-ee!" and you\'re told roughly where from', await waitFor(() => /shouted from the (north|south|east|west)/.test(document.getElementById('toast').textContent), null, 5000));
  const right = await ev(() => { const s = window.game.hideSeek.lanoSpot; return [s.doors[0].x, s.doors[0].z]; });
  await standAt(right[0], right[1]);
  await sleep(400);
  await press('KeyF');
  check('the right spot finds him: you win', await waitFor(() => window.game.hideSeek.phase === 'over' && /Found Lano/.test(document.getElementById('ob-banner-title').textContent), null, 5000));
  check('he comes out', await ev(() => window.game.hideSeek.lano.object.visible));
  check('it tidies up after', await waitFor(() => window.game.hideSeek.phase === null && document.getElementById('lgame').hidden && !window.game.play.hideGame, null, 8000));

  /* ------------------------------------------------------- you hide, Lano seeks */
  log('you hide');
  const lano2 = await ev(() => { const p = window.game.hideSeek.lano.object.position; return [p.x, p.z]; });
  await standAt(lano2[0] + 3, lano2[1]);
  await press('KeyK');
  await waitFor(() => window.game.hideSeek.phase === 'pick');
  await press('Digit1');
  check('1: you hide; Lano counts', await waitFor(() => window.game.hideSeek.phase === 'count' && window.game.hideSeek.role === 'hide' && document.getElementById('hs-blind').hidden));
  // hide in the spot furthest from Lano within 120 m
  const far = await ev(() => {
    const g = window.game, l = g.hideSeek.lano.object.position;
    const s = g.play.hideouts.filter((h) => Math.hypot(h.x - l.x, h.z - l.z) < 120).sort((a, b) => Math.hypot(b.x - l.x, b.z - l.z) - Math.hypot(a.x - l.x, a.z - l.z))[0];
    return { id: s.id, door: [s.doors[0].x, s.doors[0].z], d: Math.hypot(s.x - l.x, s.z - l.z) };
  });
  await standAt(far.door[0], far.door[1]);
  await sleep(400);
  const p2 = await prompt();
  check('at a spot: "F hide in/behind…"', /^F hide (in|behind)/.test(p2), p2);
  await press('KeyF');
  check('F: you\'re in it', await waitFor((id) => window.game.play.ride?.item?.id === id, far.id, 3000));
  await ev(() => { window.game.hideSeek.until = performance.now(); });
  check('Lano comes looking', await waitFor(() => window.game.hideSeek.phase === 'seek' && window.game.hideSeek.lano.driveSpeed > 0, null, 8000));
  // run the clock out while he's still a way off
  await sleep(1500);
  const lanoD = await ev(() => { const l = window.game.hideSeek.lano.object.position, p = window.game.player.position; return Math.hypot(l.x - p.x, l.z - p.z); });
  await ev(() => { window.game.hideSeek.until = performance.now(); });
  check('stay hidden till the end: you win', await waitFor(() => window.game.hideSeek.phase === 'over' && /You win/.test(document.getElementById('ob-banner-title').textContent), null, 5000), `Lano ${lanoD.toFixed(0)} m away, spot ${far.d.toFixed(0)} m from his count`);
  await waitFor(() => window.game.hideSeek.phase === null, null, 8000);
  check('you\'re out of the spot after', await ev(() => !window.game.play.ride));

  /* ------------------------------------------------- spotted in the open */
  log('spotted');
  await waitFor(() => window.game.play.buddy.state === 'free' && !window.game.hideSeek.lano.controlled, null, 30000); // (back home from the last game)
  const lano3 = await ev(() => { const p = window.game.hideSeek.lano.object.position; return [p.x, p.z]; });
  await standAt(lano3[0] + 3, lano3[1]);
  await press('KeyK');
  await waitFor(() => window.game.hideSeek.phase === 'pick');
  await press('Digit1');
  await waitFor(() => window.game.hideSeek.phase === 'count');
  await ev(() => { window.game.hideSeek.until = performance.now(); });
  const state = () => ev(() => { const g = window.game, h = g.hideSeek, l = h.lano.object.position, p = g.player.position; return JSON.stringify({ phase: h.phase, role: h.role, d: +Math.hypot(l.x - p.x, l.z - p.z).toFixed(1), toast: document.getElementById('toast').textContent, banner: document.getElementById('ob-banner-title').textContent, buddy: g.play.buddy.state }); });
  check('out in the open right next to him when he stops counting: he finds you', await waitFor(() => window.game.hideSeek.phase === 'over' && /found you/.test(document.getElementById('ob-banner-title').textContent), null, 5000), await state());
  await waitFor(() => window.game.hideSeek.phase === null, null, 8000);

  /* ------------------------------------------------------------------ stopping */
  await standAt(lano3[0] + 3, lano3[1]);
  await press('KeyK');
  await waitFor(() => window.game.hideSeek.phase === 'pick');
  await press('Digit3');
  check('3: picked for you', await waitFor(() => window.game.hideSeek.phase === 'count' && ['hide', 'seek'].includes(window.game.hideSeek.role)));
  await press('Escape');
  check('Esc stops it', await waitFor(() => window.game.hideSeek.phase === null && !window.game.player.frozen && document.getElementById('hs-blind').hidden && !window.game.menu.isOpen, null, 3000));
  check('Lano is back to himself', await waitFor(() => window.game.hideSeek.lano.object.visible, null, 3000));
} catch (err) {
  fail.push(`crashed: ${err.message}`);
  console.error(err);
} finally {
  await browser.close().catch(() => {});
}
const errs = errors.filter((e) => !/favicon|ERR_CONNECTION_REFUSED|404/.test(e));
check('no page errors', !errs.length, errs.slice(0, 5).join(' | '));
console.log(`\n${ok.length} passed, ${fail.length} failed (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(fail.length ? 1 : 0);
