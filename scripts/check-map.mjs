#!/usr/bin/env node
/**
 * Prints a summary of what the game will build from public/data/map.osm.json.
 * Handy after changing location.config.json and running `npm run fetch-map`.
 */
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Projection } from '../src/core/geo.js';
import { parseOSM } from '../src/world/osm.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(resolve(root, 'location.config.json'), 'utf8'));
const raw = JSON.parse(await readFile(resolve(root, 'public/data/map.osm.json'), 'utf8'));
const f = parseOSM(raw, new Projection(config.center.lat, config.center.lon));

const count = (arr, key) => arr.reduce((m, x) => ((m[x[key]] = (m[x[key]] || 0) + 1), m), {});
console.log(`Location: ${config.name}  (data fetched ${raw.fetchedAt})`);
console.log(`Buildings: ${f.buildings.length}`);
console.log('Areas:', count(f.areas, 'kind'));
console.log('Roads/paths:', count(f.roads, 'kind'));
console.log(`Trees (mapped individually): ${f.trees.length}`);
console.log('Street furniture:', count(f.pois, 'kind'));
console.log(`Barriers: ${f.barriers.length}, railways: ${f.rails.length}`);
console.log('Named places:', [...new Set(f.labels.map((l) => l.name))].sort().join(', '));
