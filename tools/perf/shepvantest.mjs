// Shep's van (src/game/shepVan): play as Shep, find the van parked nearby, get the tent out of the
// boot, have a kip in it, pack it away, drive the van, get out, travel far: the van turns up again.
// Switch character: the van goes. Real key presses in headless Chrome.
// Usage: node shepvantest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5292/', quality = 'low', shots = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q);
  localStorage.setItem('explorer.character', 'shep');
  localStorage.setItem('explorer.drs', '0');
}, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hold = async (keys, ms) => { for (const k of keys) await page.keyboard.down(k); await sleep(ms); for (const k of keys) await page.keyboard.up(k); };
const tap = async (k) => { await page.keyboard.down(k); await sleep(60); await page.keyboard.up(k); };
const prompt = () => ev(() => document.getElementById('prompt').textContent);
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
// stand at model (x, z) of the van (x right, z backwards), facing it
const standAt = (x, z) => ev(([x, z]) => {
  const v = window.game.shepVan.van, s = v.state, c = Math.cos(s.yaw), n = Math.sin(s.yaw);
  const wx = s.x + x * c + z * n, wz = s.z - x * n + z * c;
  window.game.player.teleport(wx, wz, Math.atan2(-(s.x - wx), -(s.z - wz)));
}, [x, z]);

await page.click('#btn-freeroam');
if (await page.$('#btn-pick')) { await page.waitForSelector('#btn-pick', { visible: true }).catch(() => {}); await page.click('#btn-pick').catch(() => {}); }
await sleep(800);
await ev(() => window.game.startFreeRoam?.());
await sleep(1200);

// 1. playing as Shep: the van's parked nearby
const start = await ev(() => {
  const g = window.game, v = g.shepVan.van, p = g.player.position;
  return v && { char: g.player.character?.def?.id, d: Math.hypot(v.state.x - p.x, v.state.z - p.z), id: v.slot.id, onRoad: g.world.roadIndex.isNear(v.state.x, v.state.z, 0.5), meshes: v.group.children.length };
});
check('the van is there for Shep', !!start && start.char === 'shep', JSON.stringify(start));
check('and not far', start && start.d < 60, start && `${start.d.toFixed(1)} m`);

// a look at it, from the front three-quarters
await standAt(-3.2, -5.5);
await ev(() => { const g = window.game; g.follow.yaw = g.follow.goalYaw = g.player.facing; });
await sleep(900);
await shot('van');

// 2. the boot: get the tent out
await standAt(0, 3.4);
await sleep(300);
let p = await prompt();
check('at the boot: tent prompt', /tent out of the boot/.test(p), JSON.stringify(p));
await tap('KeyF');
await sleep(500);
check('tailgate up', await ev(() => window.game.shepVan.boot.t > 0.2));
await sleep(2600);
const tent = await ev(() => { const t = window.game.shepVan.tent; return t && { inflate: t.inflate, walls: t.solid.length, x: t.x, z: t.z }; });
check('tent pitched and pumped up', tent && tent.inflate >= 1, JSON.stringify(tent));
check('tailgate back down', await ev(() => window.game.shepVan.boot.t < 0.05));
await shot('camp');

// 3. into the tent (through the door) for a kip
if (tent) {
  await ev(() => {
    const g = window.game, t = g.shepVan.tent, c = Math.cos(t.yaw), n = Math.sin(t.yaw);
    const x = 0, z = -3; // in front of the door, facing it
    g.player.teleport(t.x + x * c + z * n, t.z - x * n + z * c, t.yaw + Math.PI);
    g.follow.yaw = g.follow.goalYaw = g.player.facing;
    g.player.stamina = 0.1;
  });
  await sleep(200);
  await hold(['KeyW'], 1400); // walk in through the door
  p = await prompt();
  const inside = await ev(() => { const g = window.game, t = g.shepVan.tent, q = g.player.position; return Math.hypot(q.x - t.x, q.z - t.z); });
  check('walked in through the door', /kip/.test(p), `${JSON.stringify(p)} ${inside.toFixed(2)} m from the middle`);
  await tap('KeyF');
  await sleep(200);
  check('kip: stamina full', await ev(() => window.game.player.stamina > 0.99));
  // the walls hold: walking at the back wall from inside doesn't get you out
  await hold(['KeyW'], 1800);
  const still = await ev(() => { const g = window.game, t = g.shepVan.tent, q = g.player.position, c = Math.cos(t.yaw), n = Math.sin(t.yaw); const dx = q.x - t.x, dz = q.z - t.z; return { x: dx * c - dz * n, z: dx * n + dz * c }; });
  check('the back wall stops you', still.z < 2.0, JSON.stringify(still));
  // 4. pack it away from outside
  await ev(() => {
    const g = window.game, t = g.shepVan.tent, c = Math.cos(t.yaw), n = Math.sin(t.yaw);
    const x = 0, z = -2.8;
    g.player.teleport(t.x + x * c + z * n, t.z - x * n + z * c, t.yaw);
  });
  await sleep(300);
  p = await prompt();
  check('outside: pack prompt', /pack the tent/.test(p), JSON.stringify(p));
  await tap('KeyF');
  await sleep(1600);
  check('tent packed (and its walls gone)', await ev(() => !window.game.shepVan.tent && !window.game.world.collision.dynamic.some((c) => c.r === 0.3 && !c.kind && !c.disabled)));
}

// 5. Shep's own van: straight in, no breaking in
await standAt(1.55, -0.3);
await sleep(300);
p = await prompt();
check('door: "get in your van"', /get in your van/.test(p), JSON.stringify(p));
await tap('KeyF');
await sleep(900);
check('in the van', await ev(() => window.game.vehicles.driving?.slot.id === window.game.shepVan.slot.id));
const before = await ev(() => ({ x: window.game.vehicles.driving.state.x, z: window.game.vehicles.driving.state.z }));
await hold(['KeyW'], 2000);
await sleep(200);
const moved = await ev((b) => { const s = window.game.vehicles.driving.state; return Math.hypot(s.x - b.x, s.z - b.z); }, before);
check('it drives', moved > 4, `${moved.toFixed(1)} m`);
await shot('driving');
await hold(['KeyS'], 1500);
await sleep(600);
await tap('KeyF');
await sleep(500);
check('out of the van', await ev(() => !window.game.vehicles.driving && window.game.player.object.visible));

// 6. travel far: the van turns up near Shep again
const far = await ev(() => {
  const g = window.game, v = g.shepVan.van;
  const spot = g.world.collision.findFreeSpot(v.state.x + 240, v.state.z + 60, 0.5);
  g.player.teleport(spot.x, spot.z);
  return spot;
});
await sleep(1200);
const after = await ev(() => { const g = window.game, v = g.shepVan.van, q = g.player.position; return v && Math.hypot(v.state.x - q.x, v.state.z - q.z); });
check('van followed Shep', after !== null && after < 60, `${after?.toFixed(1)} m (teleported to ${far.x.toFixed(0)}, ${far.z.toFixed(0)})`);

// 7. someone else: the van goes with Shep
await ev(() => window.game.useCharacter('explorer'));
await sleep(800);
check('switching character takes the van away', await ev(() => !window.game.shepVan.van));
await ev(() => window.game.useCharacter('shep'));
await sleep(800);
check('back to Shep: van back', await ev(() => !!window.game.shepVan.van));

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
