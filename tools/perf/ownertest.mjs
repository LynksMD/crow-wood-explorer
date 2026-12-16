// The Sur-Ron owners (src/game/bikes/Owners.js): one sat on every Sur-Ron, warns you off; F takes it
// off him and the knife comes out; he stabs you if you stand there; punch and kick him down; he's
// back on it later; ride off and stop and he drags you off it; he can knock you out. Real key presses.
// Usage: node ownertest.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5199/', quality = 'low', shots = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean)] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => {
  localStorage.setItem('explorer.quality', q);
  localStorage.setItem('explorer.character', 'explorer');
  localStorage.setItem('explorer.drs', '0');
}, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game && !document.getElementById('btn-freeroam')?.disabled, { timeout: 600000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(name); console.log(cond ? 'ok  ' : 'FAIL', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000, ...a) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(f, ...a)) return true; await sleep(60); } return false; };
const tap = async (k) => { await page.keyboard.down(k); await sleep(90); await page.keyboard.up(k); };
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

await page.click('#btn-freeroam');
await sleep(800);
await ev(() => { const g = window.game; g.startFreeRoam?.(); g.john.update = () => {}; g.onboarding.skip?.(); g.life.enabled = false; });
await sleep(800);

const info = await ev(() => {
  const g = window.game;
  const surrons = g.bikes.ids.filter((i) => g.vehicles.live.get(i).type.kind === 'surron');
  return { surrons, owners: g.owners.list.map((o) => ({ id: o.id, state: o.state })) };
});
check('every Sur-Ron has its owner, sat on it', info.surrons.length >= 2 && info.owners.length === info.surrons.length && info.owners.every((o) => o.state === 'seated' && info.surrons.includes(o.id)), JSON.stringify(info));

// the skate pad's one
const id = await ev(() => { const g = window.game; const pad = g.bikes.entries.find((e) => e.type.kind === 'surron' && e.config.lat !== undefined); return pad.id; });
const standBy = (id, dist = 0.9) => ev((id, dist) => {
  const g = window.game, s = g.vehicles.live.get(id).state;
  const k = g.world.collision.insideBuilding(s.x + Math.cos(s.yaw) * dist, s.z - Math.sin(s.yaw) * dist) ? -1 : 1;
  g.player.teleport(s.x + Math.cos(s.yaw) * dist * k, s.z - Math.sin(s.yaw) * dist * k, s.yaw + (k * Math.PI) / 2);
  g.follow.reset(g.player);
  g.player.health.revive();
}, id, dist);
const owner = (id) => ev((id) => { const g = window.game, o = g.owners.list.find((q) => q.id === id), s = g.vehicles.live.get(id).state, p = g.player.position; return { state: o.state, hp: o.hp, knife: o.knife.visible, visible: o.holder.visible, onBike: Math.hypot(o.at.x - s.x, o.at.z - s.z) < 0.2, d: Math.hypot(o.at.x - p.x, o.at.z - p.z), shout: o.shoutT > 0 ? o.shout : '' }; }, id);

await standBy(id, 4);
await sleep(400);
let o = await owner(id);
check('he\'s on it, drawn, and tells you to keep walking when you come close', o.visible && o.onBike && o.state === 'seated' && !!o.shout, JSON.stringify(o));
await shot('owner-seated');
await standBy(id);
check('F by the bike: "take the Sur-Ron off him"', await until(() => /take the Sur-Ron off him/.test(document.getElementById('prompt').textContent)), await ev(() => document.getElementById('prompt').textContent));
await tap('KeyF');
await sleep(150);
o = await owner(id);
const onIt = await ev(() => !!window.game.vehicles.driving);
check('F: he\'s off it with a knife out, and you\'re not on it yet', o.state === 'hostile' && o.knife && !onIt, JSON.stringify(o));
await sleep(200);
await shot('owner-knife');

// stand there and he stabs you
const hp0 = await ev(() => window.game.player.health.hp);
check('stand there and he stabs you', await until((h) => window.game.player.health.hp <= h - 15, 4000, hp0), `${hp0} → ${await ev(() => window.game.player.health.hp)}`);
check('…the knife\'s what did it', await ev(() => window.game.player.health.lastBy === 'knife'));

// fight him: face him and punch (kept topped up, so it's the punching that's tested)
let rounds = 0;
while (rounds++ < 40) {
  o = await owner(id);
  if (o.state === 'down') break;
  await ev((id) => { const g = window.game, o = g.owners.list.find((q) => q.id === id), p = g.player.position; g.player.facing = Math.atan2(-(o.at.x - p.x), -(o.at.z - p.z)); if (g.player.health.hp < 60) g.player.health.hp = 100; }, id);
  await tap(rounds % 4 === 0 ? 'KeyX' : 'KeyV');
  await sleep(320);
}
o = await owner(id);
check('punch and kick him and he goes down, for good', o.state === 'down' && o.hp <= 0 && !o.knife, `${rounds} strikes, ${JSON.stringify(o)}`);
await shot('owner-down');
check('…and the bike\'s yours: F gets on it', await (async () => { await standBy(id); await until(() => /get on the Sur-Ron/.test(document.getElementById('prompt').textContent), 3000); await tap('KeyF'); return until((id) => window.game.vehicles.driving?.slot.id === id, 3000, id); })());
await ev(() => window.game.vehicles.exit(true));

// a while later, with you well away, he's back on it
await ev((id) => { const g = window.game, o = g.owners.list.find((q) => q.id === id); o.downT = 1e4; const s = g.vehicles.live.get(id); s.touched = -1e4; const f = g.world.collision.findFreeSpot(s.slot.x + 80, s.slot.z, 0.5); g.player.teleport(f.x, f.z); }, id);
check('later, he\'s back by his bike and on it again', await until((id) => window.game.owners.list.find((q) => q.id === id).state === 'seated', 40000, id), JSON.stringify(await owner(id)));

// take it and ride off: he chases; stop and he drags you off it
await standBy(id);
await until(() => /take the Sur-Ron off him/.test(document.getElementById('prompt').textContent), 3000);
await tap('KeyF');
await sleep(100);
await until(() => /get on the Sur-Ron/.test(document.getElementById('prompt').textContent), 3000);
await tap('KeyF');
check('got on it while he\'s winding up', await until((id) => window.game.vehicles.driving?.slot.id === id, 3000, id));
const off = await until(() => !window.game.vehicles.driving, 8000);
check('sat still on it, he stabs you off it', off && (await ev(() => window.game.player.health.lastBy === 'knife')), JSON.stringify(await owner(id)));

// he can knock you out: you come round at the start, and he goes back to his bike
await ev(() => { const g = window.game; g.player.health.hp = 15; });
check('he can knock you out', await until(() => window.game.player.health.down, 6000));
check('…and after, he\'s not after you any more', await until((id) => window.game.owners.list.find((q) => q.id === id).state !== 'hostile', 6000, id));
check('no errors', !errors.length, errors.slice(0, 5).join(' | '));
console.log(`\n${ok.length} ok, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
