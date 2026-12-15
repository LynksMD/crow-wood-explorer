// Mega swing test with real key presses: pull a swing right back with S, let go, then Space at the top
// of the front swing to backflip off. Checks the flip turns the player over and the distance is kept.
//   node megaswing.mjs [url] [quality] [screenshot dir]
import puppeteer from 'puppeteer-core';
const [url = 'http://localhost:5173/', quality = 'low', shotDir = ''] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.evaluateOnNewDocument((q) => { localStorage.setItem('explorer.quality', q); localStorage.removeItem('explorer.profile'); }, quality);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.game?.play && !document.getElementById('btn-freeroam')?.disabled, { timeout: 180000 });
const ok = [], fail = [];
const check = (name, cond, info = '') => { (cond ? ok : fail).push(`${name} ${info}`); console.log(cond ? '✔' : '✖', name, info); };
const ev = (f, ...a) => page.evaluate(f, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { if (shotDir) await page.screenshot({ path: `${shotDir}/${name}.jpg`, quality: 80 }); };
await page.click('#btn-freeroam');
await page.waitForSelector('#btn-pick', { visible: true });
await page.click('#btn-pick');
await sleep(800);

// sit on the first steel swing, camera side-on so the flip shows
const id = await ev(async () => {
  const g = window.game, k = g.play;
  const it = k.items.find((i) => i.type === 'swing' && !i.def.timber);
  const s = it.spots[0];
  g.player.teleport(s.x, s.z);
  g.player.position.y = g.world.heightAt(s.x, s.z);
  await new Promise((r) => setTimeout(r, 400));
  return it.id;
});
await page.keyboard.press('KeyF');
await sleep(300);
const seat = () => ev((id) => { const it = window.game.play.byId.get(id), s = it.seats[0]; return { th: s.th, w: s.w, mega: !!s.mega, pull: !!s.pull, prompt: document.getElementById('prompt').textContent }; }, id);
check('on the swing', (await ev(() => !!window.game.play.ride?.item)));
check('prompt offers the mega swing', /pull back/.test((await seat()).prompt), (await seat()).prompt);
await ev((id) => { const it = window.game.play.byId.get(id); window.game.follow.yaw = it.rot + Math.PI / 2; }, id);

// pull right back
await page.keyboard.down('KeyS');
await sleep(2500);
let st = await seat();
check('S pulls the seat right back', st.pull && st.th < -1.2, `th=${st.th.toFixed(2)} "${st.prompt}"`);
await shot('mega-pull');
await page.keyboard.up('KeyS');
await sleep(150);
st = await seat();
check('letting go starts a mega swing', st.mega, `th=${st.th.toFixed(2)} w=${st.w.toFixed(2)}`);

// wait for the front of the swing on its way up, then let go
await page.waitForFunction((id) => { const s = window.game.play.byId.get(id).seats[0]; return s.w > 0 && s.th > 0.5; }, { polling: 'raf', timeout: 10000 }, id);
await page.keyboard.press('Space');
await sleep(60);
const flying = await ev(() => { const r = window.game.play.ride; return r && 'pitch0' in r ? { pitch: r.pitch, vx: r.vx, vz: r.vz, vy: r.vy } : null; });
check('Space flings you off in a flip', !!flying, JSON.stringify(flying));
let maxTurn = 0, maxY = 0;
for (let i = 0; i < 40; i++) {
  const f = await ev(() => { const r = window.game.play.ride; return r && 'pitch0' in r ? { turn: r.pitch - r.pitch0, y: r.y, down: r.down } : null; });
  if (!f || f.down > 0) break;
  maxTurn = Math.max(maxTurn, f.turn); maxY = Math.max(maxY, f.y);
  if (i === 6) await shot('mega-flip');
  await sleep(50);
}
check('turned right over (a backflip)', maxTurn > 4.5, `${(maxTurn / (2 * Math.PI)).toFixed(2)} turns, top ${maxY.toFixed(1)} m`);
await page.waitForFunction(() => !window.game.play.ride, { timeout: 8000 });
await shot('mega-land');
const p = await ev(() => ({ ...window.game.profile.data.progress }));
check('distance kept', p.megaSwing > 6, `${p.megaSwing} m, flips ${p.megaFlips || 0}`);
check('standing again', await ev(() => window.game.player.grounded && !window.game.player.attached));
check('no errors', !errors.length, errors.join('\n'));

console.log(`\n${ok.length} passed, ${fail.length} failed`);
await browser.close();
process.exit(fail.length ? 1 : 0);
