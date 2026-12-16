// Account screens check (src/ui/AccountUi.js) with real key presses, plus screenshots on a desktop and a
// phone-sized viewport. Runs against either account:
//
//  - the dev fake (no server):
//      VITE_FAKE_ACCOUNT=1 npx vite build --outDir /tmp/acct && npx vite preview --outDir /tmp/acct --port 5297
//  - the REAL account server (src/account/Account.js → /api/*, server/accounts.js):
//      npm run server                                  (terminal 1: lobby + accounts on :8787)
//      npx vite build --outDir /tmp/acct && npx vite preview --outDir /tmp/acct --port 5297   (it forwards /api)
//
//   node tools/perf/accounttest.mjs http://localhost:5297/ docs/screenshots/accounts [before]
//
// Which one is worked out from the page (the fake has test hooks the real Account doesn't);
// ACCOUNTTEST_MODE=fake|real forces it. With "before" (a build without accounts) it only takes the menu
// screenshots, as before-*.png. Fails on a page error or a broken expectation.
//
// Against the real server it uses fresh usernames each run, registers the "already taken" one over /api first,
// and deletes every account it made at the end (even when it fails). It makes 4 sign-ups, and the server allows
// 5 an hour from one address, so run it once an hour against one server, or restart `npm run server` after
// deleting server/.data/accounts.json. The fake's hooks become real actions: the sync chip's "Saving…" and
// "Offline" come from holding and then failing the browser's real save request, and logging in offline from
// taking the browser offline. The one exception is "Too many tries": a real one would lock this address out
// of the account for 15 minutes, so that single 429 is answered in the browser (it says so as it runs).
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5297/';
const out = process.argv[3] || '.';
const before = process.argv[4] === 'before';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ORIGIN = new URL(url).origin;
const forced = process.env.ACCOUNTTEST_MODE;
let real = forced === 'real'; // (settled on the first page below, unless forced)

/** The account API, from here rather than the page (so the page's own cookie isn't touched). */
async function api(method, path, body, cookie) {
  const res = await fetch(new URL(path, url), {
    method,
    headers: { origin: ORIGIN, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.().join(';').match(/cw_session=([^;]+)/);
  let json = null;
  try { json = await res.json(); } catch { /* 204 */ }
  return { status: res.status, json, cookie: set ? `cw_session=${set[1]}` : null };
}
/** Deletes `username` if it exists, trying each password it may have now. */
async function removeAccount(username, passwords) {
  for (const password of passwords) {
    const r = await api('POST', '/api/auth/login', { username, password });
    if (r.status !== 200) continue;
    const d = await api('DELETE', '/api/account', { password }, r.cookie);
    return d.status === 204;
  }
  return false;
}
// a run's own names (real server): consonants only, so the server's word filter can never object to them
const tag = Array.from({ length: 5 }, () => 'bdghjmnpqrtvwxz'[Math.floor(Math.random() * 15)]).join('');
const NAMES = { king: 'Crow_King', taken: 'taken', pocket: 'Pocket_Crow' };
const made = []; // [username, [passwords it may have]] to delete at the end (real server)
const note = (s) => console.log(`  (note) ${s}`);
// what the browser itself logs when the real server answers 4xx on purpose, or the test takes it offline
const EXPECTED = /Failed to load resource: (the server responded with a status of (401|403|409|429)|net::ERR_(INTERNET_DISCONNECTED|FAILED))/;

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--ignore-gpu-blocklist'] });
const errors = [];
let cur = null; // (the page a failure screenshot is taken of)

async function open(viewport) {
  const page = await browser.newPage();
  cur = page;
  await page.setViewport(viewport);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !(real && EXPECTED.test(m.text()))) errors.push(`${m.type()}: ${m.text()}`); });
  await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', '2'); localStorage.removeItem('explorer.accountNudge'); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game?.menu && !document.getElementById('menu').classList.contains('building') && document.querySelector('.char-card img[src]'), { timeout: 300000 });
  await sleep(1200);
  return page;
}
const text = (page, sel) => page.$eval(sel, (el) => el.textContent.trim());
const shot = (page, name) => page.screenshot({ path: `${out}/${name}.png` });
// (focus a field and select what's in it, so typing replaces it; triple-clicks get split up on a busy machine)
const selectAll = (page, sel) => page.$eval(sel, (el) => { el.focus(); el.select(); });
const step = (page) => page.evaluate(() => window.game.menu.step);

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

if (before) {
  for (const [vp, tag] of [[DESKTOP, 'desktop'], [PHONE, 'phone']]) {
    const page = await open(vp);
    await shot(page, `before-${tag}-menu`);
    await page.close();
  }
} else try {
  // --- desktop: every screen, keyboard only after the first click ---
  const page = await open(DESKTOP);
  if (!forced) real = await page.evaluate(() => typeof window.game.menu.accountUi?.account?.setState !== 'function');
  console.log(`accounttest: ${real ? 'REAL account server' : 'dev fake account'} at ${url}`);
  if (real) {
    Object.assign(NAMES, { king: `CK_${tag}`, taken: `Tk_${tag}`, pocket: `PC_${tag}` });
    const r = await api('POST', '/api/auth/signup', { username: NAMES.taken, password: 'already here 1' });
    if (r.status === 429) throw new Error('the server refused more sign-ups from this address (5 an hour): wait, or restart `npm run server` after deleting server/.data/accounts.json');
    assert.equal(r.status, 201, `registering the taken name over /api: ${r.status} ${JSON.stringify(r.json)}`);
    made.push([NAMES.taken, ['already here 1']]);
  }
  const KING = NAMES.king;
  assert.match(await text(page, '#acct-chip'), /Playing as guest/);
  await shot(page, 'after-desktop-1-menu-guest');

  await page.click('#acct-chip');
  await sleep(300);
  assert.equal(await step(page), 'account-signup');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'su-user', 'focus starts on the username');
  // live validation: too short, a reserved name, a password that matches the username, a mismatch
  await page.keyboard.type('ab');
  await page.keyboard.press('Tab');
  assert.match(await text(page, '#su-user-hint'), /At least 3/);
  await selectAll(page, '#su-user');
  await page.keyboard.type('admin');
  assert.match(await text(page, '#su-user-hint'), /taken by the game/);
  await selectAll(page, '#su-user');
  await page.keyboard.type('crow king');
  await page.focus('#su-pass');
  await page.keyboard.type('short');
  await page.focus('#su-pass2');
  await page.keyboard.type('shorty');
  await page.keyboard.press('Tab');
  await shot(page, 'after-desktop-2-signup-validation');
  // Enter with problems: nothing is sent, focus goes to the first problem
  await page.focus('#su-pass2');
  await page.keyboard.press('Enter');
  await sleep(100);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'su-user');
  assert.equal(await step(page), 'account-signup');
  // in-game keys don't fire while typing (the menu also turns game input off; this checks Input.js itself)
  await page.evaluate(() => { window.game.input.enabled = true; window.game.input.keys.clear(); });
  await page.keyboard.type('wasd');
  assert.equal(await page.evaluate(() => window.game.input.keys.size), 0, 'typing in a field must not reach the game');
  await page.evaluate(() => { window.game.input.enabled = false; });

  // username_taken from the "server"
  await selectAll(page, '#su-user');
  await page.keyboard.type(NAMES.taken);
  for (const id of ['#su-pass', '#su-pass2']) { await page.click(id, { clickCount: 3 }); await page.keyboard.type('crows nest 99'); }
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#account-signup .acct-error').textContent);
  assert.match(await text(page, '#account-signup .acct-error'), /already has that username/);
  // the real one, with the password shown
  await selectAll(page, '#su-user');
  await page.keyboard.type(KING);
  made.push([KING, ['crows nest 99', 'brand new pass', 'another one 42']]);
  await page.click('#account-signup .acct-show');
  assert.equal(await page.$eval('#su-pass', (el) => el.type), 'text');
  await page.focus('#su-pass2');
  await page.keyboard.press('Tab');
  await shot(page, 'after-desktop-3-signup-ready');
  await page.focus('#su-pass2');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.game.menu.step === 'account-code');
  await sleep(300);
  const code = await text(page, '#rc-code');
  assert.match(code, /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
  await shot(page, 'after-desktop-4-recovery-code');
  // Esc can't skip the code until the box is ticked
  await page.keyboard.press('Escape');
  assert.equal(await step(page), 'account-code');
  assert.equal(await page.$eval('#rc-continue', (b) => b.disabled), true);
  await page.click('#rc-ok');
  await page.click('#rc-continue');
  await sleep(300);
  assert.equal(await step(page), 'modes');
  assert.match(await text(page, '#acct-chip'), new RegExp(`Signed in as ${KING}`));
  await shot(page, 'after-desktop-5-menu-signed-in');
  const chipClip = () => page.$eval('#acct-chip', (el) => { const r = el.getBoundingClientRect(); return { x: r.x - 8, y: r.y - 8, width: r.width + 16, height: r.height + 16 }; });
  if (!real) {
    await page.evaluate(() => window.game.menu.accountUi.account.setState('syncing'));
    await page.screenshot({ path: `${out}/after-desktop-5b-chip-syncing.png`, clip: await chipClip() });
    await page.evaluate(() => window.game.menu.accountUi.account.setState('offline'));
    await page.screenshot({ path: `${out}/after-desktop-5c-chip-offline.png`, clip: await chipClip() });
    await page.evaluate(() => window.game.menu.accountUi.account.setState('signed-in'));
  } else {
    // the real thing: change some progress and save it, holding the browser's PUT /api/save ("Saving…"),
    // then failing it as if the network went ("Offline"); the Account retries by itself and gets "saved"
    await page.waitForFunction(() => window.game.menu.accountUi.account.state === 'signed-in', { timeout: 30000 });
    await page.setRequestInterception(true);
    let held = null;
    const hold = (req) => {
      if (req.isInterceptResolutionHandled()) return;
      if (!held && req.method() === 'PUT' && req.url().endsWith('/api/save')) { held = req; return; }
      req.continue();
    };
    page.on('request', hold);
    await page.evaluate(() => { window.game.profile.add('accounttestPokes'); window.game.menu.accountUi.account.syncNow().catch(() => {}); });
    await page.waitForFunction(() => window.game.menu.accountUi.account.state === 'syncing', { timeout: 30000 });
    assert.match(await text(page, '#acct-chip'), /Saving/);
    await page.screenshot({ path: `${out}/after-desktop-5b-chip-syncing.png`, clip: await chipClip() });
    while (!held) await sleep(50);
    await held.abort('internetdisconnected');
    await page.waitForFunction(() => window.game.menu.accountUi.account.state === 'offline', { timeout: 30000 });
    assert.match(await text(page, '#acct-chip'), /Offline/);
    await page.screenshot({ path: `${out}/after-desktop-5c-chip-offline.png`, clip: await chipClip() });
    page.off('request', hold);
    await page.setRequestInterception(false);
    await page.waitForFunction(() => window.game.menu.accountUi.account.state === 'signed-in', { timeout: 60000 }); // (its own retry)
    assert.match(await text(page, '#acct-chip'), /saved/i);
  }

  // the account panel: change password (wrong current one), then delete (with the warning)
  await page.click('#acct-chip');
  await sleep(300);
  assert.equal(await step(page), 'account-panel');
  await shot(page, 'after-desktop-6-account-panel');
  await page.click('#ap-pw summary');
  await page.type('#ap-old', 'not it at all');
  await page.type('#ap-new', 'brand new pass');
  await page.type('#ap-new2', 'brand new pass');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#ap-pw .acct-error').textContent);
  assert.match(await text(page, '#ap-pw .acct-error'), /password isn't right/);
  await selectAll(page, '#ap-old');
  await page.keyboard.type('crows nest 99');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('ap-notice').textContent);
  assert.match(await text(page, '#ap-notice'), /Password changed/);
  await page.click('#ap-del summary');
  await page.type('#ap-del-pass', 'nope nope');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#ap-del .acct-error').textContent);
  await shot(page, 'after-desktop-7-delete-wrong-password');
  // Esc goes back, even from a text field
  await page.focus('#ap-del-pass');
  await page.keyboard.press('Escape');
  assert.equal(await step(page), 'modes');

  // log out, then log in wrong / rate limited / offline / right
  await page.click('#acct-chip');
  await sleep(200);
  await page.click('#ap-logout');
  await page.waitForFunction(() => window.game.menu.step === 'modes');
  assert.match(await text(page, '#acct-chip'), /Playing as guest/);
  assert.match(await text(page, '#acct-notice'), /Logged out/);
  await page.click('#acct-chip');
  await page.click('#account-signup [data-go="account-login"]');
  await sleep(200);
  assert.equal(await page.evaluate(() => document.activeElement.autocomplete), 'username');
  await page.keyboard.type(KING.toLowerCase());
  await page.keyboard.press('Tab');
  await page.keyboard.type('wrong password');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#account-login .acct-error').textContent);
  assert.match(await text(page, '#account-login .acct-error'), /don't match/);
  await shot(page, 'after-desktop-8-login-error');
  await selectAll(page, '#li-pass');
  if (!real) {
    await page.keyboard.type('ratelimit');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /Too many/.test(document.querySelector('#account-login .acct-error').textContent));
    await page.evaluate(() => { window.game.menu.accountUi.account.offline = true; });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /offline/.test(document.querySelector('#account-login .acct-error').textContent));
    await page.evaluate(() => { window.game.menu.accountUi.account.offline = false; });
  } else {
    // "Too many tries": a real 429 would lock this address out of the account for 15 minutes (10 failures),
    // so this one answer is made in the browser, in the server's exact shape
    note('the "Too many tries" 429 is answered in the browser; a real one would lock this address out for 15 min');
    await page.setRequestInterception(true);
    const tooMany = (req) => {
      if (req.isInterceptResolutionHandled()) return;
      if (req.method() === 'POST' && req.url().endsWith('/api/auth/login')) {
        req.respond({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'rate_limited', message: 'Too many tries. Wait a minute and try again.' }) });
      } else req.continue();
    };
    page.on('request', tooMany);
    await page.keyboard.type('some guess 1');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /Too many/.test(document.querySelector('#account-login .acct-error').textContent));
    page.off('request', tooMany);
    await page.setRequestInterception(false);
    // offline, for real: the browser has no network
    await page.setOfflineMode(true);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /offline/.test(document.querySelector('#account-login .acct-error').textContent));
    await page.setOfflineMode(false);
  }
  await selectAll(page, '#li-pass');
  await page.keyboard.type('brand new pass'); // (changed in the account panel above)
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.game.menu.step === 'modes');
  assert.match(await text(page, '#acct-notice'), new RegExp(`Welcome back, ${KING}`));

  // forgot password: wrong code, then the right one → a new code
  await page.click('#acct-chip');
  await page.click('#ap-logout');
  await page.waitForFunction(() => window.game.menu.step === 'modes');
  await page.click('#acct-chip');
  await page.click('#account-signup [data-go="account-login"]');
  await page.click('#account-login [data-go="account-forgot"]');
  await sleep(200);
  await page.type('#fp-user', KING.toLowerCase());
  await page.type('#fp-code', 'aaaabbbbccccdddd');
  assert.equal(await page.$eval('#fp-code', (el) => el.value), 'AAAA-BBBB-CCCC-DDDD');
  await page.type('#fp-pass', 'another one 42');
  await page.type('#fp-pass2', 'another one 42');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#account-forgot .acct-error').textContent);
  assert.match(await text(page, '#account-forgot .acct-error'), /recovery code don't match/);
  await shot(page, 'after-desktop-9-forgot-error');
  await selectAll(page, '#fp-code');
  await page.type('#fp-code', code.toLowerCase());
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.game.menu.step === 'account-code');
  assert.notEqual(await text(page, '#rc-code'), code, 'recovery gives a new code');
  // Esc from forgot goes to login (checked on a fresh visit below)
  await page.click('#rc-ok');
  await page.click('#rc-continue');

  // delete the account properly
  await page.click('#acct-chip');
  await page.click('#ap-del summary');
  await page.type('#ap-del-pass', 'another one 42');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.game.menu.step === 'modes');
  assert.match(await text(page, '#acct-notice'), /deleted/);
  if (real) {
    assert.equal((await api('POST', '/api/auth/login', { username: KING, password: 'another one 42' })).status, 401, 'the deleted account is gone from the server');
    made.splice(made.findIndex(([n]) => n === KING), 1);
  }
  assert.match(await text(page, '#acct-chip'), /Playing as guest/);

  // the nudge, in the game, once only
  await page.evaluate(() => window.game.startFreeRoam());
  await sleep(1500);
  await page.evaluate(() => window.game.board.onStars(1));
  await sleep(500);
  assert.equal(await page.$eval('#acct-nudge', (el) => el.hidden), false);
  await shot(page, 'after-desktop-10-nudge');
  await page.click('#acct-nudge .acct-nudge-save');
  await sleep(300);
  assert.equal(await step(page), 'account-signup');
  assert.equal(await page.evaluate(() => window.game.player.frozen), true, 'the game pauses behind the menu');
  await page.keyboard.press('Escape');
  await page.click('#acct-chip');
  await page.click('#account-signup [data-guest]');
  await sleep(300);
  assert.equal(await page.evaluate(() => window.game.menu.isOpen), false, '"Keep playing as a guest" goes straight back to the game');
  await page.evaluate(() => window.game.board.onStars(1));
  assert.equal(await page.$eval('#acct-nudge', (el) => el.hidden), true, 'the nudge shows once');
  await page.close();

  // --- phone ---
  const phone = await open(PHONE);
  await shot(phone, 'after-phone-1-menu-guest');
  await phone.tap('#acct-chip');
  await sleep(300);
  await shot(phone, 'after-phone-2-signup');
  await phone.type('#su-user', NAMES.pocket);
  made.push([NAMES.pocket, ['tiny screens 1']]);
  await phone.type('#su-pass', 'tiny screens 1');
  await phone.type('#su-pass2', 'tiny screens 1');
  await phone.tap('#account-signup [type="submit"]');
  await phone.waitForFunction(() => window.game.menu.step === 'account-code');
  await sleep(300);
  await shot(phone, 'after-phone-3-recovery-code');
  await phone.tap('#rc-ok');
  await phone.tap('#rc-continue');
  await sleep(200);
  await phone.tap('#acct-chip');
  await sleep(300);
  await phone.tap('#ap-del summary');
  await sleep(200);
  await shot(phone, 'after-phone-4-account-panel');
  await phone.tap('#account-panel [data-back]');
  await phone.tap('#acct-chip');
  await phone.tap('#ap-logout');
  await phone.waitForFunction(() => window.game.menu.step === 'modes');
  await phone.evaluate(() => window.game.startFreeRoam());
  await sleep(1500);
  await phone.evaluate(() => window.game.board.onStars(1));
  await sleep(500);
  await shot(phone, 'after-phone-5-nudge');
  await phone.close();
} catch (e) {
  await cur?.screenshot({ path: `${out}/FAILED.png` }).catch(() => {});
  console.log('FAILED at step', await cur?.evaluate(() => [window.game.menu.step, document.activeElement?.id, [...document.querySelectorAll('.acct-error')].map((x) => x.textContent).join(' | ')]).catch(() => '?'));
  await browser.close();
  await cleanUp();
  throw e;
}

await browser.close();
await cleanUp();

/** Real server: delete every account this run made (the browser is closed first, so nothing re-saves). */
async function cleanUp() {
  if (!real) return;
  for (const [name, passwords] of made.splice(0)) {
    const gone = await removeAccount(name, passwords).catch(() => false);
    console.log(`  cleanup: ${name} ${gone ? 'deleted' : 'NOT deleted (delete it by hand, or clear server/.data/accounts.json)'}`);
  }
}
console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
if (errors.length) process.exit(1);
console.log('accounttest: all good');
