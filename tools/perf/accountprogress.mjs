// Progress belongs to the account (src/account/Account.js): a shared computer, then a second computer,
// against the REAL account server.
//   npm run server                                  (terminal 1: lobby + accounts on :8787)
//   npx vite build --outDir /tmp/acct && npx vite preview --outDir /tmp/acct --port 5297   (it forwards /api)
//   node tools/perf/accountprogress.mjs http://localhost:5297/
//
// One browser profile (the shared computer): a guest earns some money → Ann logs in and sees only her
// own progress, then earns money, finds crows, sets a drift record, finishes a story mission → logs out:
// the guest's money is back, none of Ann's → Ben logs in: only Ben's (nothing of Ann's or the guest's).
// Then a fresh browser profile (another computer): Ann logs in and everything she did is there.
// Makes 2 accounts over /api (the server allows 5 sign-ups an hour from one address) and deletes them at the end.
import puppeteer from 'puppeteer-core';

const url = process.argv[2] || 'http://localhost:5297/';
const ORIGIN = new URL(url).origin;
const tag = Array.from({ length: 5 }, () => 'bdghjmnpqrtvwxz'[Math.floor(Math.random() * 15)]).join('');
let annMoney = 0;
const ANN = { username: `Ann_${tag}`, password: 'ann has crows 1' };
const BEN = { username: `Ben_${tag}`, password: 'ben has none 22' };
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` ${detail}` : ''}`); };

async function api(method, path, body, cookie) {
  const res = await fetch(new URL(path, url), { method, headers: { origin: ORIGIN, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const set = res.headers.getSetCookie?.().join(';').match(/cw_session=([^;]+)/);
  let json = null;
  try { json = await res.json(); } catch { /* 204 */ }
  return { status: res.status, json, cookie: set ? `cw_session=${set[1]}` : null };
}

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--ignore-gpu-blocklist'] });
const errors = [];
async function open(context) {
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluateOnNewDocument(() => localStorage.setItem('explorer.quality', '0'));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game?.menu && window.__crow?.account, { timeout: 300000 });
  return page;
}
// what this browser shows now (the SaveStore is the game's one copy of progress)
const shows = (page) => page.evaluate(() => {
  const s = window.__crow.saveStore, p = s.get('profile').progress;
  return { earned: p.moneyEarned || 0, crows: p.crowBits || 0, drift: s.get('records').driftBest || 0, story: s.get('story').missions.accounttest?.done || 0, who: window.__crow.account.user?.username || null };
});
const logIn = (page, u) => page.evaluate((u) => window.__crow.account.logIn(u.username, u.password), u);
const logOut = (page) => page.evaluate(() => window.__crow.account.logOut());

try {
  for (const u of [ANN, BEN]) {
    const r = await api('POST', '/api/auth/signup', u);
    if (r.status === 429) throw new Error('the server refused more sign-ups from this address (5 an hour): wait, or restart `npm run server` after deleting server/.data/accounts.json');
    if (r.status !== 201) throw new Error(`sign-up ${u.username}: ${r.status} ${JSON.stringify(r.json)}`);
  }

  console.log('the shared computer');
  const shared = await browser.createBrowserContext();
  const page = await open(shared);
  await page.evaluate(() => window.game.money.earn(300));
  check('a guest earns £3', (await shows(page)).earned === 300);

  await logIn(page, ANN);
  let s = await shows(page);
  check('Ann logs in: only her own progress (not the guest\'s £3)', s.who === ANN.username && s.earned === 0, JSON.stringify(s));
  // Ann plays: a job's pay, two crows, a drift record, a story mission
  await page.evaluate(() => {
    const g = window.game, st = window.__crow.saveStore;
    g.money.earn(1500);
    g.profile.data.progress.crowBits = (g.profile.data.progress.crowBits || 0) | 0b11;
    g.profile.store();
    st.set('records', { ...st.get('records'), driftBest: 4321 });
    st.set('story', { v: 1, missions: { ...st.get('story').missions, accounttest: { done: 1 } } });
  });
  await page.evaluate(() => window.__crow.account.syncNow());
  s = await shows(page);
  // (money: the server only takes it as fast as anyone could earn it, server/fairplay.js, so £15 a few seconds
  // into a new account comes back trimmed. What matters here is that what it kept is Ann's, and stays Ann's)
  annMoney = s.earned;
  check('Ann\'s progress is saved to her account', annMoney > 0 && annMoney <= 1500 && s.crows === 3 && s.drift === 4321 && s.story === 1, JSON.stringify(s));

  await logOut(page);
  s = await shows(page);
  check('Ann logs out: the guest\'s own £3 is back, none of Ann\'s', s.who === null && s.earned === 300 && s.crows === 0 && s.drift === 0 && s.story === 0, JSON.stringify(s));

  await logIn(page, BEN);
  s = await shows(page);
  check('Ben logs in on the same computer: none of Ann\'s or the guest\'s', s.who === BEN.username && s.earned === 0 && s.crows === 0 && s.drift === 0 && s.story === 0, JSON.stringify(s));
  await logOut(page);
  check('Ben logs out: the guest again', (await shows(page)).earned === 300);
  await page.close();
  await shared.close();

  console.log('another computer');
  const other = await browser.createBrowserContext();
  const page2 = await open(other);
  await logIn(page2, ANN);
  s = await shows(page2);
  check('Ann logs in somewhere new: all her progress follows her', s.earned === annMoney && s.crows === 3 && s.drift === 4321 && s.story === 1, JSON.stringify(s));
  await logOut(page2);
  await page2.close();
  await other.close();

  // and on the server, each account holds only its own
  const a = await api('POST', '/api/auth/login', ANN), b = await api('POST', '/api/auth/login', BEN);
  const pa = a.json?.save?.data?.profile?.progress || {}, pb = b.json?.save?.data?.profile?.progress || {};
  check('the server: Ann\'s account has her money and crows', pa.moneyEarned === annMoney && pa.crowBits === 3, JSON.stringify(pa));
  check('the server: Ben\'s account has none of it', !pb.moneyEarned && !pb.crowBits, JSON.stringify(pb));
} catch (e) {
  failed++;
  console.log('  FAIL', e.message);
} finally {
  await browser.close();
  for (const u of [ANN, BEN]) {
    const r = await api('POST', '/api/auth/login', u);
    const d = r.status === 200 ? await api('DELETE', '/api/account', { password: u.password }, r.cookie) : { status: r.status };
    console.log(`  cleanup: ${u.username} ${d.status === 204 ? 'deleted' : `NOT deleted (${d.status})`}`);
  }
}
check('no page errors', errors.length === 0, errors.join(' | '));
console.log(failed ? `accountprogress: ${failed} failed` : 'accountprogress: all good');
process.exit(failed ? 1 : 0);
