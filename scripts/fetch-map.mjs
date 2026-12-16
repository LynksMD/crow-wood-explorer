#!/usr/bin/env node
/**
 * Downloads the real-world map data for the area described in
 * `location.config.json` and saves it to `public/data/map.osm.json`.
 *
 * Data source: OpenStreetMap (via the Overpass API). OpenStreetMap is the
 * openly licensed equivalent of what you see on Google Maps: roads, paths,
 * buildings, parks, woods, sports pitches, etc. Google Maps itself is used as
 * the *visual reference* (see README), because Google's terms don't allow
 * extracting its map data into other apps.
 *
 * Usage:  npm run fetch-map
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(resolve(root, 'location.config.json'), 'utf8'));

// Fetch a margin around the playable area so roads/woods don't stop abruptly at the edge.
const MARGIN = 1.35;
const { lat, lon } = config.center;
const mPerDegLat = 111_320;
const mPerDegLon = 111_320 * Math.cos((lat * Math.PI) / 180);
const dLat = (config.halfSizeMeters.z * MARGIN) / mPerDegLat;
const dLon = (config.halfSizeMeters.x * MARGIN) / mPerDegLon;
const bbox = [lat - dLat, lon - dLon, lat + dLat, lon + dLon].map((n) => n.toFixed(6)).join(',');

const query = `
[out:json][timeout:120];
(
  way(${bbox});
  node(${bbox})[~"^(natural|amenity|leisure|highway|tourism|historic|man_made|barrier|emergency|shop|office|craft|crossing|traffic_calming)$"~"."];
  relation["type"="multipolygon"](${bbox});
);
out body;
>;
out skel qt;
`;

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

async function tryEndpoint(url) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'location-explorer-game/0.1' },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(150_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('response was not JSON (server busy?)');
  }
  if (!json.elements?.length) throw new Error('no map elements returned');
  return json;
}

console.log(`Fetching OpenStreetMap data for "${config.name}"\n  bbox (S,W,N,E): ${bbox}`);
let data;
for (const url of ENDPOINTS) {
  for (let attempt = 1; attempt <= 2 && !data; attempt++) {
    try {
      process.stdout.write(`  → ${new URL(url).host} (attempt ${attempt}) … `);
      data = await tryEndpoint(url);
      console.log('ok');
    } catch (err) {
      console.log(`failed: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  if (data) break;
}
if (!data) {
  console.error('\nCould not download map data from any Overpass server. Try again in a few minutes.');
  process.exit(1);
}

const out = {
  source: 'OpenStreetMap contributors (ODbL) via Overpass API',
  fetchedAt: new Date().toISOString(),
  location: config.name,
  bbox,
  elements: data.elements,
};
const outPath = resolve(root, 'public/data/map.osm.json');
await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(out));

const counts = data.elements.reduce((acc, e) => ((acc[e.type] = (acc[e.type] || 0) + 1), acc), {});
console.log(`\nSaved ${data.elements.length} elements to public/data/map.osm.json`, counts);
