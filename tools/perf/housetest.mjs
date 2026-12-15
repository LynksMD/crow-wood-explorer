// Bobs House (46 Dykin Road): the pin and label on the maps, the front door with its number,
// F to go in, walk round the front room, F at the door to come back out. Real key presses in
// headless Chrome.
// Usage: node housetest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [url = 'http://localhost:5173/', quality = 'low', shots = ''] = process.argv.slice(2);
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
const frames = (n = 6) => ev((n) => new Promise((res) => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const settled = () => ev(() => new Promise((r) => { const t = setInterval(() => { if (!window.game.interiors.busy) { clearInterval(t); r(); } }, 50); }));

await page.click('#btn-freeroam');
if (await page.$('#btn-pick')) { await page.waitForSelector('#btn-pick', { visible: true }).catch(() => {}); await page.click('#btn-pick').catch(() => {}); }
await sleep(800);
await ev(() => window.game.startFreeRoam?.());
await sleep(300);

const ID = 'house:w1353740739';
// on the maps: a pin and a label, near the house's front door
const marks = await ev((id) => {
  const g = window.game, d = g.interiors.byId.get(id);
  const m = (g.world.features.markers || []).find((x) => x.name === "Bobs House");
  const l = g.world.features.labels.find((x) => x.name === "Bobs House");
  return { pin: m && { x: m.x, z: m.z }, label: l?.kind, door: d && { x: d.x, z: d.z, name: d.name, kind: d.kind, number: d.number }, inMap: m && Math.abs(m.x) < g.world.bounds.maxX && Math.abs(m.z) < g.world.bounds.maxZ };
}, ID);
console.log(JSON.stringify(marks));
check('pin on the maps', !!marks.pin && marks.inMap, JSON.stringify(marks.pin));
check('label on the maps', marks.label === 'pin');
check('the front door is enterable', marks.door?.kind === 'house' && marks.door.name === "Bobs House" && marks.door.number === 46, JSON.stringify(marks.door));
check('pin is on the house', marks.pin && marks.door && Math.hypot(marks.pin.x - marks.door.x, marks.pin.z - marks.door.z) < 8, marks.pin && marks.door ? Math.hypot(marks.pin.x - marks.door.x, marks.pin.z - marks.door.z).toFixed(1) : '');

// the big map (M) shows the pin
await tap('KeyM');
await frames(8);
await shot('house-map');
await tap('KeyM');
await frames(4);

// walk up the front path and in
await ev((id) => {
  const g = window.game, d = g.interiors.byId.get(id);
  g.player.teleport(d.x + d.nx * 2.6, d.z + d.nz * 2.6, Math.atan2(d.nx, d.nz));
  g.follow.reset(g.player);
}, ID);
await frames(20);
await shot('house-outside');
await hold(['KeyW'], 450);
await frames(4);
let p = await prompt();
check('prompt at the front door', p === "F go into Bobs House", JSON.stringify(p));
await tap('KeyF');
await sleep(200);
await frames(30);
await settled();
const inside = await ev(() => {
  const g = window.game, i = g.interiors;
  return { space: i.spaceId, x: g.player.position.x, worldShown: g.world.group.visible, roomShown: i.current?.room.group.visible, kind: i.current?.room.kind, playerWorld: g.player.world.isRoom, where: document.getElementById('where').textContent };
});
check('inside the house', inside.space === ID && inside.kind === 'house' && inside.x > 575 && inside.roomShown && !inside.worldShown && inside.playerWorld, JSON.stringify(inside));
check('where line says Bobs House', /Bobs House/.test(inside.where), JSON.stringify(inside.where));
await frames(10);
await shot('house-inside');
// turn right into the lounge and walk about: the walls and furniture hold
await hold(['KeyD'], 500);
await hold(['KeyW'], 1600);
await frames(4);
await shot('house-lounge');
const box = await ev(() => { const g = window.game, r = g.interiors.current.room, p = g.player.position; return { x: p.x - r.group.position.x, z: p.z - r.group.position.z, W: r.W, D: r.D }; });
check('still inside the room after walking', Math.abs(box.x) < box.W / 2 && Math.abs(box.z) < box.D / 2, JSON.stringify(box));
// can't walk through the settee or up the stairs
const blocked = await ev(() => {
  const g = window.game, r = g.interiors.current.room, c = r.collision, ox = r.group.position.x, oz = r.group.position.z;
  return { settee: !c.isFree(ox + 0.7, oz + 0.75, 0.3), stairs: !c.isFree(ox - 2.5, oz - 1.5, 0.3), floor: c.isFree(ox - 1.4, oz - 0.5, 0.3), door: c.isFree(r.spawn.x, r.spawn.z, 0.35) };
});
check('settee and stairs are solid, the floor and doorway clear', blocked.settee && blocked.stairs && blocked.floor && blocked.door, JSON.stringify(blocked));
// look from the doorway across the room
await ev(() => { const g = window.game, r = g.interiors.current.room; g.player.teleport(r.spawn.x + 0.9, r.spawn.z - 0.6, -0.6); g.follow.reset(g.player); });
await frames(12);
await shot('house-view');
const cam = await ev(() => { const g = window.game, r = g.interiors.current.room, c = g.camera.position; return { x: c.x - r.group.position.x, y: c.y, z: c.z - r.group.position.z, W: r.W, D: r.D, H: r.H }; });
check('camera inside the room', Math.abs(cam.x) < cam.W / 2 && Math.abs(cam.z) < cam.D / 2 && cam.y < cam.H, JSON.stringify(cam));
// back out
await ev(() => { const g = window.game, x = g.interiors.current.room.exit; g.player.teleport(x.x, x.z, 0); });
await frames(6);
p = await prompt();
check('way-out prompt', /back outside/.test(p), JSON.stringify(p));
await tap('KeyF');
await sleep(200);
await frames(30);
await settled();
const out = await ev((id) => {
  const g = window.game, d = g.interiors.byId.get(id), p = g.player.position;
  return { inside: g.interiors.inside, worldShown: g.world.group.visible, sun: g.atmosphere.sun.intensity, d: Math.hypot(p.x - d.x, p.z - d.z), playerWorld: !!g.player.world.isRoom };
}, ID);
check('back outside by the front door', !out.inside && out.worldShown && out.sun > 1 && out.d < 2 && !out.playerWorld, JSON.stringify(out));
await frames(10);
await shot('house-back-out');

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
