// Writes shared/jobSpots.json: every front door a paper or a leaflet can go to (src/game/jobs/doors.js
// streetDoors) and every parked car that could be washed (Vehicles slots), as the game builds them from the
// map. The lobby server only pays a job's stop at one of these (server/jobs.js), so made-up doors earn nothing.
// Run it after changing the map, buildings or parked cars (jobtest.mjs fails when it's out of date):
//   npx vite build && npx vite preview --port 5297
//   node tools/perf/jobspots.mjs http://localhost:5297/
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const url = process.argv[2] || 'http://localhost:5297/';
const out = fileURLToPath(new URL('../../shared/jobSpots.json', import.meta.url));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 900000, args: ['--window-size=800,600'] });
try {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => { localStorage.setItem('explorer.quality', 'low'); localStorage.setItem('explorer.drs', '0'); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.game?.jobs && window.game.world?.features, { timeout: 600000, polling: 500 });
  const spots = await page.evaluate(() => window.game.jobs.spots());
  fs.writeFileSync(out, `${JSON.stringify(spots)}\n`);
  console.log(`${spots.doors.length / 2} doors, ${spots.cars.length / 2} cars → ${out}`);
} finally {
  await browser.close();
}
