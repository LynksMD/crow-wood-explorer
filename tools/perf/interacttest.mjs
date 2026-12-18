// Every interaction, with real key presses: walk up to each piece of play equipment, a gate, Lano
// and a parked car, press F (and W / Space where the ride needs them) and check the character
// actually animates the interaction (the rig's dominant clip each moment), that climbs go up and
// come back down, and that rides finish. Screenshots of each, mid-action, go to the out folder.
//
//   node tools/perf/interacttest.mjs [url] [outDir]
//   (needs a dev server: npx vite --port 5192; Chrome from CHROME or the default Mac path)
//   SLOW_FRAME_MS=100 makes every frame take at least that long, the way a loaded machine does.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const [url = 'http://localhost:5192/', out = 'docs/screenshots/interactions'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', 'low'); localStorage.setItem('explorer.onboarding', JSON.stringify({ v: 1, learned: {}, met: true, tasks: {}, done: true, visited: {} })); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
if (process.env.SLOW_FRAME_MS) await page.evaluate((ms) => { const G = window.game.graphics, draw = G.render.bind(G); G.render = (dt) => { const t = performance.now(); draw(dt); while (performance.now() - t < ms); }; }, Number(process.env.SLOW_FRAME_MS));
await page.click('#btn-freeroam');
await page.waitForSelector('#btn-pick', { visible: true });
await page.click('#btn-pick');
await new Promise((r) => setTimeout(r, 1500));

const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`); console.log(`${cond ? 'ok  ' : 'FAIL'} ${name} ${info}`); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });

// in the page: what the player's doing right now
await ev(() => {
  // (class names are minified in a production build: tell the rides apart by what they hold)
  const rideKind = (r) => !r ? null : r.pts && r.prompt !== undefined ? 'RouteRide' : r.out ? 'PerchRide' : r.lens ? 'SlideRide' : r.grip !== undefined ? 'BarsRide' : r.slot !== undefined ? 'SeatRide' : 'other';
  window.__state = () => {
    const g = window.game, p = g.player, rig = p.character.rig;
    let clip = null, best = 0;
    for (const [a, w] of rig?.weights || []) if (w > best) { best = w; clip = a.getClip().name; }
    const shotClip = rig?.oneShot?.getClip().name || p.character.shot?.name || null;
    const a = rig && clip ? rig.actions[clip] : null;
    return {
      y: p.position.y, x: p.position.x, z: p.position.z, ride: rideKind(g.play.ride), pose: p.attached?.pose ?? null,
      clip, scale: a ? a.getEffectiveTimeScale() : 0, shot: shotClip, prompt: document.getElementById('prompt').textContent,
      kbd: document.querySelectorAll('#prompt.show kbd').length, rig: !!rig,
    };
  };
  // one-offs (Use, Wave) are short: log every trigger rather than hoping to sample one mid-play
  window.__shots = [];
  for (const c of [window.game.player.character, ...window.game.npcs.map((n) => n.character)]) {
    const t = c.trigger.bind(c), who = c === window.game.player.character ? 'me' : 'npc';
    c.trigger = (n) => { window.__shots.push(`${who}:${n}`); return t(n); };
  }
  // every frame's state while window.__frames is an array: a short ride (the slide's about two seconds of
  // the game's time) can start and finish between two polls from here on a busy machine
  window.__frames = null;
  const G = window.game.graphics, draw = G.render.bind(G);
  G.render = (dt) => { if (window.__frames) window.__frames.push(window.__state()); return draw(dt); };
  // stand on the ground at (x, z), looking at (lx, lz); the camera swings round behind
  window.__goto = (x, z, lx, lz) => {
    const g = window.game;
    g.play.leave();
    const facing = Math.atan2(-(lx - x), -(lz - z));
    g.player.teleport(x, z, facing);
    g.follow.yaw = facing;
  };
});
const state = () => ev(() => window.__state());
/** Samples the state every `ms` until `until(s)` or `secs` run out. */
async function watch(secs, ms = 200, until = null) {
  const out = [];
  const t0 = Date.now();
  while (Date.now() - t0 < secs * 1000) {
    const s = await state();
    out.push(s);
    if (until?.(s)) break;
    await sleep(ms);
  }
  return out;
}
/** Teleport next to a spot of an item (local lx, lz, standing at local sx, sz), check the prompt, press F. */
async function use(type, idx, sx, sz, lx, lz, labelRe) {
  const ok_ = await ev((type, idx, sx, sz, lx, lz) => {
    const it = window.game.play.items.filter((i) => i.type === type)[idx];
    if (!it) return false;
    const [x, z] = it.w(sx, sz), [tx, tz] = it.w(lx, lz);
    window.__goto(x, z, tx, tz);
    return true;
  }, type, idx, sx, sz, lx, lz);
  if (!ok_) { check(`${type} exists`, false); return null; }
  await sleep(700);
  const s = await state();
  check(`${type}: prompt "${labelRe}"`, labelRe.test(s.prompt), `got "${s.prompt}"`);
  check(`${type}: prompt shows a keycap`, s.kbd > 0, `kbd=${s.kbd}`);
  await page.keyboard.press('KeyF');
  return s;
}
const clips = (ss) => [...new Set(ss.map((s) => s.clip))].join(',');
/** Most samples (allowing for the 0.18 s cross-fade into a pose, where the last clip still leads). */
const mostly = (ss, f) => ss.length > 0 && ss.filter(f).length >= 0.8 * ss.length;
const maxY = (ss) => Math.max(...ss.map((s) => s.y));

const isRig = (await state()).rig;
console.log(`character: ${isRig ? 'rigged model' : 'simple style'}`);

// ---- climbs: up with the Ladder cycle (never the frozen vault clip), then down again
async function climb(name, type, idx, sx, sz, lx, lz, re, { perch = true, downRe = /climb down/ } = {}) {
  const y0 = (await use(type, idx, sx, sz, lx, lz, re))?.y;
  if (y0 === undefined) return;
  let shotTaken = false;
  const up = await watch(14, 150, (s) => {
    if (!shotTaken && s.pose === 'Climb' && s.y > y0 + 0.7) { shotTaken = shot(`${name}-up`); } // mid-climb
    return s.ride === 'PerchRide' || s.ride === 'SlideRide' || (!s.ride && s.y > y0 + 0.5);
  });
  await shotTaken;
  const climbing = up.filter((s) => s.ride === 'RouteRide' && s.pose === 'Climb' && s.y > y0 + 0.3);
  if (isRig) {
    check(`${name}: plays the Ladder cycle while going up`, mostly(climbing, (s) => s.clip === 'Ladder' && s.scale > 0), `clips ${clips(climbing)}`);
    check(`${name}: never the frozen vault clip`, !up.some((s) => s.pose === 'Climb' && s.clip === 'Climb'));
  }
  check(`${name}: goes up`, maxY(up) > y0 + 1.0, `max y +${(maxY(up) - y0).toFixed(2)} m`);
  if (!perch) return up;
  const top = up[up.length - 1];
  check(`${name}: ends sat on top`, top.ride === 'PerchRide', `ride ${top.ride}, prompt "${top.prompt}"`);
  if (top.ride !== 'PerchRide') return up;
  await sleep(400);
  await shot(`${name}-top`);
  check(`${name}: top prompt offers the way down`, downRe.test((await state()).prompt), `"${(await state()).prompt}"`);
  await page.keyboard.press('KeyF');
  const down = await watch(14, 150, (s) => !s.ride);
  const going = down.filter((s) => s.ride === 'RouteRide' && s.y > y0 + 0.3 && s.clip !== 'Sit'); // (Sit: still fading out)
  if (isRig) check(`${name}: climbs down with the Ladder cycle backwards`, mostly(going, (s) => s.clip === 'Ladder' && s.scale < 0), `clips ${clips(going)} scale ${going[0]?.scale}`);
  const end = down[down.length - 1];
  check(`${name}: back on the ground`, !end.ride && Math.abs(end.y - y0) < 0.25, `y ${end.y.toFixed(2)} vs ${y0.toFixed(2)}`);
  return up;
}

await climb('rope-frame', 'arch', 0, -2.25, 0, 0, 0, /climb the rope frame/);
await climb('climbing-wall', 'monkeybars', 0, -0.9, -1.05, -0.9, 0, /climb the wall/);

// the slide: up the ladder, then down the chute (sat at the top for 0.6 s, then off by itself; Space pushes off
// sooner). Every frame of it is kept, so the sit's seen however far apart our polls are.
{
  await ev(() => { window.__frames = []; });
  const up = await climb('slide-ladder', 'slide', 0, 0, -1.75, 0, 0, /climb up the slide/, { perch: false });
  if (up) {
    await page.keyboard.press('Space');
    await sleep(500);
    await shot('slide-down');
    const end = await watch(10, 150, (s) => !s.ride);
    const sliding = (await ev(() => window.__frames)).filter((s) => s.ride === 'SlideRide');
    check('slide: sits down to slide', sliding.some((s) => !isRig || s.clip === 'Slide'), `clips ${clips(sliding)} over ${sliding.length} frames`);
    check('slide: off the end', !end[end.length - 1].ride);
  }
  await ev(() => { window.__frames = null; });
}

// timber trail: up the A-frame onto the deck, then the way down from the deck
{
  const up = await climb('timber-aframe', 'climber', 0, -4.65, 0, -2.1, 0, /climb the A-frame/, { perch: false });
  if (up) {
    const s = (await watch(10, 150, (x) => !x.ride)).pop();
    check('timber: stood on the deck', !s.ride && s.y - up[0].y > 0.9, `y ${s.y.toFixed(2)} (from ${up[0].y.toFixed(2)})`);
    await ev(() => { const it = window.game.play.items.find((i) => i.type === 'climber'); const [x, z] = it.w(-2.15, 0), [tx, tz] = it.w(-4.6, 0); window.game.player.teleport(x, z, Math.atan2(-(tx - x), -(tz - z))); });
    await sleep(700);
    const st = await state();
    check('timber: deck prompt to climb down', /climb down the A-frame/.test(st.prompt), `"${st.prompt}"`);
    await page.keyboard.press('KeyF');
    await watch(3, 50, (x) => x.ride); // (the next frame starts it)
    const down = await watch(12, 150, (x) => !x.ride);
    const going = down.filter((x) => x.ride === 'RouteRide');
    if (isRig) check('timber: climbs down with the Ladder cycle backwards', going.length > 0 && mostly(going.filter((x) => x.pose === 'Climb'), (x) => x.clip === 'Ladder' && x.scale < 0), `clips ${clips(going)}`);
    check('timber: back on the ground', down[down.length - 1].y < 0.5 + up[0].y, `y ${down[down.length - 1].y.toFixed(2)}`);
  }
}

// porthole: crawl through on hands and knees
{
  const s0 = await use('porthole', 0, 1.5, -0.8, 1.5, 0, /crawl through the porthole/);
  if (s0) {
    await watch(3, 50, (s) => s.ride);
    const ss = await watch(10, 150, (s) => !s.ride);
    const crawling = ss.filter((s) => s.pose === 'Crawl');
    if (isRig) check('porthole: plays the Crawl cycle', mostly(crawling, (s) => s.clip === 'Crawl'), `clips ${clips(crawling)}`);
    const end = ss[ss.length - 1];
    const side = await ev((x, z) => { const it = window.game.play.items.find((i) => i.type === 'porthole'); return it.local(x, z)[1]; }, end.x, end.z);
    check('porthole: out the other side', !end.ride && side > 0.4, `local z ${side.toFixed(2)}`);
  }
}
await ev(() => {
  // a screenshot of the crawl itself: start it again and catch it in the hole
  const it = window.game.play.items.find((i) => i.type === 'porthole'); const [x, z] = it.w(1.5, -0.8), [tx, tz] = it.w(1.5, 0);
  window.__goto(x, z, tx, tz);
});
await sleep(600); await page.keyboard.press('KeyF'); await watch(4, 100, (s) => s.pose === 'Crawl' && s.y > 0.3); await sleep(300); await shot('porthole-crawl');
await watch(8, 200, (s) => !s.ride);

// monkey bars: hand over hand (Bars) while moving, Hang while still
{
  const s0 = await use('monkeybars', 0, -2.05, 0, 0, 0, /swing across the monkey bars/);
  if (s0) {
    await sleep(600);
    const still = await state();
    if (isRig) check('monkey bars: hangs still (Hang)', still.clip === 'Hang', `clip ${still.clip}`);
    await page.keyboard.down('KeyW');
    await sleep(700);
    const moving = await watch(1.2, 150);
    await shot('monkey-bars');
    // the camera stays out of your head (or, pulled right in, fades you out)
    const cam = await ev(() => { const g = window.game, p = g.player.position, c = g.camera.position; return { d: Math.hypot(c.x - p.x, c.y - (p.y + 1.5), c.z - p.z), dist: g.follow.currentDistance, o: g.player.character.opacity ?? 1 }; });
    check('monkey bars: camera not inside the character', cam.d > 1.2 || cam.o < 0.3, `camera ${cam.d.toFixed(2)} m from the head, follow distance ${cam.dist.toFixed(2)}, opacity ${cam.o}`);
    if (isRig) check('monkey bars: hand over hand while moving (Bars)', mostly(moving.filter((s) => s.ride === 'BarsRide'), (s) => s.clip === 'Bars'), `clips ${clips(moving)}`);
    const end = await watch(8, 150, (s) => !s.ride);
    await page.keyboard.up('KeyW');
    check('monkey bars: made it across', !end[end.length - 1].ride);
  }
}

// seats: each sits down (Sit), F gets off
// 'nest' is the timber swing's nest seat; 'swing' is a playground swing with a flat seat
for (const [type, sx, sz, re] of [['nest', null, null, /nest swing/], ['swing', null, null, /sit on the swing/], ['seesaw', -1.85, 0, /see-saw/], ['roundabout', 0, 0, /roundabout/], ['springer', 0, 0, /springer/], ['seats', null, null, /sit|bench/]]) {
  const spot = await ev((type) => { const it = window.game.play.items.find((i) => (type === 'nest' ? i.type === 'swing' && i.def?.timber : i.type === type && !(type === 'swing' && i.def?.timber))); const s = it?.spots[0]; return s ? [s.x, s.z, it.x, it.z] : null; }, type);
  if (!spot) { check(`${type} exists`, false); continue; }
  await ev((s) => window.__goto(s[0], s[1], s[2], s[3]), spot);
  await sleep(700);
  const st = await state();
  check(`${type}: prompt`, re.test(st.prompt), `"${st.prompt}"`);
  await page.keyboard.press('KeyF');
  await sleep(900);
  const on = await state();
  check(`${type}: sits`, on.ride === 'SeatRide' && on.pose === 'Sit' && (!isRig || on.clip === 'Sit'), `ride ${on.ride} pose ${on.pose} clip ${on.clip}`);
  if (type === 'swing' || type === 'nest') { await hold('KeyW', 1500); await shot(type); }
  await page.keyboard.press('KeyF');
  await sleep(700);
  check(`${type}: F gets off`, !(await state()).ride);
}

// skateboard
{
  const spot = await ev(() => { const it = window.game.play.items.find((i) => i.type === 'skateboard'); const s = it?.spots[0] ?? (it?.dynamicSpot ? null : null); return it ? [s?.x ?? it.x, s?.z ?? it.z, it.x + 1, it.z] : null; });
  if (spot) {
    await ev((s) => window.__goto(s[0], s[1], s[2], s[3]), spot);
    await sleep(700);
    const st = await state();
    check('skateboard: prompt', /skate|board/i.test(st.prompt), `"${st.prompt}"`);
    await page.keyboard.press('KeyF');
    await sleep(800);
    const on = await state();
    check('skateboard: Skate pose', on.pose === 'Skate' && (!isRig || on.clip === 'Skate'), `pose ${on.pose} clip ${on.clip}`);
    await page.keyboard.press('KeyF');
    await sleep(600);
  } else check('skateboard exists', false);
}

// the playground gate: F opens it, with a push (Use)
{
  const g = await ev(() => { const gs = window.game.world.gates?.gates || []; const g = gs[0]; if (!g) return null; return [g.mid[0], g.mid[1]]; });
  if (g) {
    await ev((g) => window.__goto(g[0] + 0.9, g[1] + 0.3, g[0], g[1]), g);
    await sleep(700);
    const st = await state();
    check('gate: prompt', /gate/.test(st.prompt), `"${st.prompt}"`);
    await ev(() => { window.__shots.length = 0; });
    await page.keyboard.press('KeyF');
    await sleep(400);
    const shots = await ev(() => window.__shots.slice());
    check('gate: pushes it (Use)', shots.includes('me:Use'), `triggers ${shots}`);
    check('gate: opens', await ev(() => window.game.world.gates.isOpen(window.game.world.gates.gates[0])));
  } else check('gate exists', false);
}

// Lano: F talks, you wave and he waves back
{
  const l = await ev(() => { const n = window.game.npcs.find((x) => x.def?.lines?.length && !x.controlled); if (!n) return null; const p = n.object.position; return [p.x, p.z]; });
  if (l) {
    await ev((l) => window.__goto(l[0] + 1.6, l[1], l[0], l[1]), l);
    await sleep(700);
    const st = await state();
    check('talk: prompt', /talk to/.test(st.prompt), `"${st.prompt}" at ${l.map((v) => v.toFixed(1))}`);
    await ev(() => { window.__shots.length = 0; });
    await page.keyboard.press('KeyF');
    await sleep(400);
    const shots = await ev(() => window.__shots.slice());
    check('talk: you wave', shots.includes('me:Wave'), `triggers ${shots}`);
    check('talk: they wave back', shots.includes('npc:Wave'), `triggers ${shots}`);
    check('talk: they say something', await ev(() => document.getElementById('speech').classList.contains('show')));
    await shot('talk');
  } else check('an NPC to talk to', false);
}

// a shop: F at the door goes in (a push on it), F at the counter buys something, F at the exit goes out
{
  const d = await ev(() => { const I = window.game.interiors, e = I.entrances.find((x) => x.kind && !x.shut); if (!e) return null; return [e.x + e.nx * 0.9, e.z + e.nz * 0.9, e.x, e.z, e.name]; });
  if (d) {
    await ev((d) => window.__goto(d[0], d[1], d[2], d[3]), d);
    await sleep(700);
    const st = await state();
    check('door: prompt', /F go into/.test(st.prompt), `"${st.prompt}"`);
    await ev(() => { window.__shots.length = 0; });
    await page.keyboard.press('KeyF');
    await sleep(400);
    check('door: pushes it (Use)', (await ev(() => window.__shots.slice())).includes('me:Use'));
    const inside = await ev(async () => { for (let i = 0; i < 60 && !window.game.interiors.current; i++) await new Promise((r) => setTimeout(r, 100)); return !!window.game.interiors.current; });
    check('door: goes inside', inside, d[4]);
    if (inside) {
      const c = await ev(() => { const r = window.game.interiors.current.room; return r.counter ? [r.counter.x, r.counter.z] : null; });
      if (c) {
        await ev((c) => { window.game.player.teleport(c[0], c[1] + 0.01); }, c);
        await sleep(600);
        const sc = await state();
        check('counter: prompt', /F (buy|talk to)/.test(sc.prompt), `"${sc.prompt}"`);
        await ev(() => { window.__shots.length = 0; });
        await page.keyboard.press('KeyF'); // (the menu: 1 buys the first thing, F puts it away)
        await sleep(400);
        if (/talk to/.test(sc.prompt)) { await page.keyboard.press('Digit1'); await sleep(400); } // ('Buy something', not a job)
        await page.keyboard.press('Digit1');
        await sleep(400);
        check('counter: hands it over (Use)', (await ev(() => window.__shots.slice())).includes('me:Use'));
        await shot('shop-counter');
        await page.keyboard.press('KeyF');
        await sleep(200);
      }
      await ev(() => { const r = window.game.interiors.current.room; window.game.player.teleport(r.exit.x, r.exit.z); });
      await sleep(600);
      check('exit: prompt', /F go back outside/.test((await state()).prompt));
      await page.keyboard.press('KeyF');
      const outside = await ev(async () => { for (let i = 0; i < 60 && window.game.interiors.current; i++) await new Promise((r) => setTimeout(r, 100)); return !window.game.interiors.current; });
      check('exit: back outside', outside);
    }
  } else check('an open shop door', false);
}

// a parked car: F breaks in, hand on the handle (Jiggle), then you're in
{
  const c = await ev(() => {
    const V = window.game.vehicles, s = V.slots.find((x) => !V.live.has(x.id));
    if (!s) return null;
    const rx = Math.cos(s.rot), rz = -Math.sin(s.rot);
    return [s.x + rx * 1.6, s.z + rz * 1.6, s.x, s.z];
  });
  if (c) {
    await ev((c) => window.__goto(c[0], c[1], c[2], c[3]), c);
    await sleep(800);
    const st = await state();
    check('car: prompt', /F (break into|get in)/.test(st.prompt), `"${st.prompt}"`);
    await page.keyboard.press('KeyF');
    await sleep(500);
    const s = await state();
    const jig = await ev(() => { const rig = window.game.player.character.rig; let c = null, b = 0; for (const [a, w] of rig?.weights || []) if (w > b) { b = w; c = a.getClip().name; } return c; });
    if (isRig) check('car: rattles the handle (Jiggle)', jig === 'Jiggle', `clip ${jig}`);
    await shot('car-breakin');
    const inCar = await watch(6, 200, () => false).then(() => ev(() => !!window.game.vehicles.driving));
    check('car: gets in', inCar);
    if (inCar) { await page.keyboard.press('KeyF'); await sleep(800); }
  } else check('a parked car', false);
}

console.log(`\n${ok.length} ok, ${fail.length} failed`);
for (const f of fail) console.log(`FAIL ${f}`);
if (errors.length) console.log(errors.slice(0, 10).join('\n'));
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
