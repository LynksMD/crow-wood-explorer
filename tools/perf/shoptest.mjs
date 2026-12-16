// Shops and pubs (Phase 5a): walk up to a door of each kind, F to go in, look round, buy something
// at the counter, F at the door to come back out. Real key presses in headless Chrome.
// Usage: node shoptest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [url = 'http://localhost:5240/', quality = 'low', shots = ''] = process.argv.slice(2);
if (shots) fs.mkdirSync(shots, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', timeout: 300000, protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.setItem('explorer.drs', '0'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 900000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = async (keys, ms) => { for (const k of keys) await page.keyboard.down(k); await sleep(ms); for (const k of keys) await page.keyboard.up(k); };
const tap = async (k) => { await page.keyboard.down(k); await sleep(60); await page.keyboard.up(k); };
const prompt = () => ev(() => document.getElementById('prompt').textContent);
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
// waits until the game has drawn a few more frames (the machine may be slow)
const frames = (n = 6) => ev((n) => new Promise((res) => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);

await page.click('#btn-freeroam');
if (await page.$('#btn-pick')) { await page.waitForSelector('#btn-pick', { visible: true }).catch(() => {}); await page.click('#btn-pick').catch(() => {}); }
await sleep(800);
await ev(() => window.game.startFreeRoam?.());
await sleep(300);

const list = await ev(() => window.game.interiors.entrances.map((e) => ({ id: e.id, kind: e.kind, name: e.name, shut: e.shut, x: e.x, z: e.z })));
console.log(`${list.length} doors:`, list.map((e) => `${e.kind || 'shut'} ${e.name}`).join(', '));
check('there are doors to go into', list.filter((e) => e.kind).length >= 3, `${list.length}`);
for (const kind of ['shop', 'takeaway', 'pub']) check(`at least one ${kind}`, list.some((e) => e.kind === kind));
check('a shut unit on the parade', list.some((e) => e.shut));

// one of each kind: the parade's units first (Bancroft Road), then the nearest pub
const pick = (kind) => list.filter((e) => e.kind === kind).sort((a, b) => Math.hypot(a.x - 185, a.z + 60) - Math.hypot(b.x - 185, b.z + 60))[0];
for (const kind of ['shop', 'takeaway', 'pub']) {
  const e = pick(kind);
  console.log(`\n--- ${kind}: ${e.name} (${e.id}) ---`);
  // stand on the pavement 2.5 m out from the door, facing it, and walk in
  await ev((id) => {
    const g = window.game, d = g.interiors.byId.get(id);
    g.player.teleport(d.x + d.nx * 2.6, d.z + d.nz * 2.6, Math.atan2(d.nx, d.nz));
    g.follow.reset(g.player);
  }, e.id);
  await frames(8);
  await shot(`${kind}-outside`);
  // (until the prompt's there: a fixed time isn't far enough on a slow machine)
  let p = '';
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 80 && !/^F go into /.test(p); i++) { await sleep(50); p = await prompt(); }
  await page.keyboard.up('KeyW');
  await frames(4);
  p = await prompt();
  check(`${kind}: prompt at the door`, /^F go into /.test(p), JSON.stringify(p));
  await tap('KeyF');
  await sleep(200);
  await frames(30);
  await ev(() => new Promise((r) => { const t = setInterval(() => { if (!window.game.interiors.busy) { clearInterval(t); r(); } }, 50); }));
  const inside = await ev(() => {
    const g = window.game, i = g.interiors;
    return { space: i.spaceId, x: g.player.position.x, worldShown: g.world.group.visible, roomShown: i.current?.room.group.visible, playerWorld: g.player.world.isRoom, where: document.getElementById('where').textContent };
  });
  check(`${kind}: inside`, inside.space === e.id && inside.x > 575 && inside.roomShown && !inside.worldShown && inside.playerWorld, JSON.stringify(inside));
  await frames(10);
  await shot(`${kind}-inside`);
  // walk into the room a bit: the walls and furniture hold
  await hold(['KeyW'], 1500);
  await frames(4);
  const box = await ev(() => { const g = window.game, r = g.interiors.current.room, p = g.player.position; return { x: p.x - r.group.position.x, z: p.z - r.group.position.z, W: r.W, D: r.D }; });
  check(`${kind}: still inside the room after walking`, Math.abs(box.x) < box.W / 2 && Math.abs(box.z) < box.D / 2, JSON.stringify(box));
  // over to the counter: buy something
  await ev(() => { const g = window.game, c = g.interiors.current.room.counter; g.player.teleport(c.x, c.z, g.player.facing); });
  await frames(6);
  p = await prompt();
  check(`${kind}: counter prompt`, (kind === 'shop' ? /^F talk to / : /^F buy /).test(p), JSON.stringify(p));
  const cash = () => ev(() => ({ b: window.game.money.balance, shown: document.getElementById('money').textContent, saved: JSON.parse(localStorage.getItem('explorer.profile') || '{}').progress?.moneySpent || 0 }));
  const buyFirst = async (what) => {
    const c0 = await cash();
    await tap('KeyF');
    await frames(6);
    if (kind === 'shop' && what === 'counter') { await tap('Digit1'); await frames(6); } // (Raj: 'Buy something', or a job)
    const m = await ev(() => ({ open: !document.getElementById('shop-menu').hidden, n: document.querySelectorAll('.shop-items button').length, price: document.querySelector('.shop-items b')?.textContent || '', frozen: window.game.player.frozen }));
    await shot(`${kind}-${what}`);
    await tap('Digit1');
    await frames(6);
    const c1 = await cash(), price = m.price.startsWith('£') ? Math.round(m.price.slice(1) * 100) : parseInt(m.price, 10);
    check(`${kind}, ${what}: menu opens, you stand still`, m.open && m.n > 0 && m.frozen, `${m.n} things`);
    const refused = await ev(() => /uniform/.test(document.querySelector('.shop-said').textContent));
    check(`${kind}, ${what}: charged the price shown, and saved`, !refused && c0.b - c1.b === price && c1.saved - c0.saved === price && c1.shown !== c0.shown, `${m.price}: ${c0.shown} → ${c1.shown}`);
    await tap('KeyF');
    await frames(4);
    check(`${kind}, ${what}: F shuts it`, await ev(() => document.getElementById('shop-menu').hidden && !window.game.player.frozen));
  };
  await buyFirst('counter');
  if (kind === 'shop') {
    await ev(() => window.game.money.earn(2000));
    const shelves = await ev(() => window.game.interiors.current.room.shelves);
    check('shop: eight shelves and fridges', shelves.length === 8, shelves.map((s) => s.id).join(', '));
    for (const s of shelves) {
      // stand in front of the middle of it, facing it (the fridges from the end of an aisle)
      await ev((s) => {
        const g = window.game, t = { drinks: 0.16, energy: 0.8 }[s.id] ?? 0.5;
        g.player.teleport(s.ax + (s.bx - s.ax) * t + s.nx * 0.5, s.az + (s.bz - s.az) * t + s.nz * 0.5, Math.atan2(s.nx, s.nz));
        g.follow.reset(g.player);
      }, s);
      await frames(6);
      const at = await prompt();
      check(`shop, ${s.id}: prompt`, /^F buy /.test(at), JSON.stringify(at));
      await buyFirst(s.id);
    }
    check('shop: the drinks gave extra stamina', await ev(() => window.game.player.extraStamina > 0.4 && document.getElementById('stamina').classList.contains('show')));
    // what things do: hurt, then a bite; the counter's 18+ things change nothing
    const buyOne = async (id, i) => {
      const before = await ev((id, i) => {
        const g = window.game, p = g.player;
        g.money.earn(3000);
        if (p.health.hp > 40) p.health.damage(p.health.hp - 40, 'test');
        p.health.since = 0; // (not resting yet)
        g.interiors.browse(id);
        return { hp: p.health.hp, extra: p.extraStamina, want: g.interiors.menu.items[i], label: document.querySelectorAll('.shop-items button')[i].textContent };
      }, id, i);
      await tap(`Digit${i + 1}`);
      await frames(3);
      const after = await ev(() => { const p = window.game.player; return { hp: p.health.hp, extra: p.extraStamina, bar: document.querySelector('#health s').style.width, said: document.querySelector('.shop-said').textContent }; });
      await shot(`shop-effect-${id}`);
      await tap('KeyF');
      await frames(3);
      return { before, after };
    };
    const pasty = await buyOne('bakery', 1);
    check('shop: food puts its health back, on the bar too', pasty.after.hp - pasty.before.hp === pasty.before.want.health && pasty.after.extra === pasty.before.extra && parseInt(pasty.after.bar, 10) === pasty.after.hp, `${pasty.before.label}: ${pasty.before.hp} → ${pasty.after.hp}, "${pasty.after.said}"`);
    await ev(() => { window.game.player.extraStamina = 0; });
    const can = await buyOne('energy', 0);
    check('shop: an energy drink gives stamina, not health', can.after.hp === can.before.hp && Math.abs(can.after.extra - can.before.want.stamina) < 1e-6, `${can.before.label}, "${can.after.said}"`);
    for (const i of [0, 4, 6, 7]) {
      const r = await buyOne('counter', i);
      check('shop: 18+ things do nothing yet', r.before.want?.over18 && r.after.hp === r.before.hp && r.after.extra === r.before.extra && !/uniform/.test(r.after.said), r.before.label);
    }
  }
  const said = await ev(() => document.querySelector('#speech, .speech, #say')?.textContent || document.body.innerText.slice(0, 0));
  await shot(`${kind}-counter`);
  // camera never ends up outside the room
  const cam = await ev(() => { const g = window.game, r = g.interiors.current.room, c = g.camera.position; return { x: c.x - r.group.position.x, y: c.y, z: c.z - r.group.position.z, W: r.W, D: r.D, H: r.H }; });
  check(`${kind}: camera inside the room`, Math.abs(cam.x) < cam.W / 2 && Math.abs(cam.z) < cam.D / 2 && cam.y < cam.H, JSON.stringify(cam));
  // back to the door, F: out on the pavement by the same door
  await ev(() => { const g = window.game, x = g.interiors.current.room.exit; g.player.teleport(x.x, x.z, 0); });
  await frames(6);
  p = await prompt();
  check(`${kind}: way-out prompt`, /back outside/.test(p), JSON.stringify(p));
  await tap('KeyF');
  await sleep(200);
  await frames(30);
  await ev(() => new Promise((r) => { const t = setInterval(() => { if (!window.game.interiors.busy) { clearInterval(t); r(); } }, 50); }));
  const out = await ev((id) => {
    const g = window.game, d = g.interiors.byId.get(id), p = g.player.position;
    return { inside: g.interiors.inside, worldShown: g.world.group.visible, sky: g.atmosphere.sky.visible, sun: g.atmosphere.sun.intensity, d: Math.hypot(p.x - d.x, p.z - d.z), playerWorld: !!g.player.world.isRoom };
  }, e.id);
  check(`${kind}: back outside by the door`, !out.inside && out.worldShown && out.sky && out.sun > 1 && out.d < 2 && !out.playerWorld, JSON.stringify(out));
  void said;
}

// a shut unit says so and doesn't open
const shut = list.find((e) => e.shut);
if (shut) {
  await ev((x, z) => {
    const g = window.game, d = g.interiors.entrances.find((e) => e.shut && Math.abs(e.x - x) < 0.01 && Math.abs(e.z - z) < 0.01);
    g.player.teleport(d.x + d.nx * 1.2, d.z + d.nz * 1.2, Math.atan2(d.nx, d.nz));
  }, shut.x, shut.z);
  await frames(6);
  const p = await prompt();
  check('shut unit: says shut', /^Shut/.test(p), JSON.stringify(p));
  await tap('KeyF');
  await frames(20);
  check('shut unit: stays outside', !(await ev(() => window.game.interiors.inside || window.game.interiors.busy)));
}

const perf = await ev(() => window.game.graphics.stats());
console.log('\nrenderer:', JSON.stringify(perf));
check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
