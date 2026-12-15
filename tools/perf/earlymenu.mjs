// The menu works while the park is still being built: how soon it's usable, and a pick made
// before the park is ready (a mode + a different character) starts the game once it is.
// node earlymenu.mjs [url] [?room=CODE to check an invite link]
import puppeteer from 'puppeteer-core';
const url = process.argv[2] || 'http://localhost:5199/';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=1280,800', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
await page.evaluateOnNewDocument(() => { localStorage.clear(); localStorage.setItem('explorer.drs', '0'); });
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load' });
const fail = (msg) => { console.log('FAIL', msg, errors); process.exitCode = 1; };

// 1. the menu is usable long before the game is
await page.waitForFunction(() => !document.getElementById('btn-freeroam').disabled, { timeout: 120000, polling: 20 });
const menuAt = Date.now() - t0;
const early = await page.evaluate(() => ({ game: !!window.game, building: document.getElementById('menu').classList.contains('building'), bar: getComputedStyle(document.getElementById('menu-loading')).display, text: document.getElementById('loading-text').textContent }));
console.log(`menu usable after ${menuAt} ms`, JSON.stringify(early));
if (early.game || !early.building || early.bar === 'none') fail('menu should be usable while building, with the progress bar showing');

// 2. pick Free Roam and the second character before the park is ready
await page.click('#btn-freeroam');
await page.waitForSelector('#btn-pick', { visible: true });
const chars = await page.$$eval('.char-card', (cs) => cs.map((c) => c.dataset.id));
const want = chars[1] || chars[0];
await page.click(`.char-card[data-id="${want}"]`);
await page.click('#btn-pick');
const waiting = await page.evaluate(() => ({ game: !!window.game, disabled: document.getElementById('btn-pick').disabled, sub: document.getElementById('btn-pick-sub').textContent }));
console.log('picked', want, 'early:', JSON.stringify(waiting));
if (waiting.game) console.log('(note: the game was already ready when Play was pressed, so the early path was not exercised)');
else if (!waiting.disabled || !/as soon as/.test(waiting.sub)) fail('Play pressed early should wait, with the button disabled');

// 3. once ready, the game starts by itself as that character
await page.waitForFunction(() => window.game?.menu && !window.game.menu.isOpen, { timeout: 600000, polling: 50 });
const readyAt = Date.now() - t0;
const state = await page.evaluate(() => ({ char: window.game.player.character.def.id, frozen: window.game.player.frozen, input: window.game.input.enabled, building: document.getElementById('menu').classList.contains('building'), pickDisabled: document.getElementById('btn-pick').disabled }));
console.log(`game started after ${readyAt} ms`, JSON.stringify(state));
if (state.char !== want || state.frozen || !state.input || state.building || state.pickDisabled) fail('the early pick did not start the game properly');

// 4. the menu still works afterwards (Esc → menu → Resume)
await page.keyboard.press('Escape');
await new Promise((r) => setTimeout(r, 300));
const reopened = await page.evaluate(() => window.game.menu.isOpen);
if (reopened) { await page.click('#btn-resume'); await new Promise((r) => setTimeout(r, 300)); }
const resumed = await page.evaluate(() => !window.game.menu.isOpen && !window.game.player.frozen);
console.log('menu reopened:', reopened, 'resumed:', resumed);
if (!reopened || !resumed) fail('menu / resume after an early start');

if (errors.length) fail('page errors');
else if (!process.exitCode) console.log('PASS');
await browser.close();
