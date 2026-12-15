#!/usr/bin/env node
/**
 * Downloads the CC0 (public domain) PBR textures the game uses from Poly Haven
 * (https://polyhaven.com) into public/textures/. They're committed to the repo,
 * so you only need this to re-download or to swap a texture for another one.
 *
 * Poly Haven's 1k JPEGs are saved as WebP (about half the download; the game fetches 13 maps
 * of each kind at load): colour and roughness maps at quality 80, normal maps at 85, since
 * compression shows more in lighting than in colour.
 *
 * Usage:  npm run fetch-textures
 * To swap a texture: change the Poly Haven id below (browse polyhaven.com/textures) and re-run.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp'; // (installed with the dev dependencies)

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// name in game -> { id: Poly Haven asset id, maps: which maps to download }
export const TEXTURES = {
  brick: { id: 'red_brick', maps: ['diff', 'nor', 'rough'] },
  render: { id: 'white_stucco', maps: ['diff', 'nor'] },
  roof: { id: 'grey_roof_tiles', maps: ['diff', 'nor', 'rough'] },
  slate: { id: 'roof_slates_02', maps: ['diff', 'nor'] },
  asphalt: { id: 'asphalt_02', maps: ['diff', 'nor', 'rough'] },
  pavement: { id: 'asphalt_04', maps: ['diff', 'nor'] },
  slabs: { id: 'concrete_pavement', maps: ['diff', 'nor'] },
  concrete: { id: 'brushed_concrete', maps: ['diff', 'nor'] },
  grass: { id: 'leafy_grass', maps: ['diff', 'nor'] },
  forest: { id: 'forest_leaves_02', maps: ['diff', 'nor'] },
  dirt: { id: 'park_dirt', maps: ['diff', 'nor'] },
  bark: { id: 'bark_brown_02', maps: ['diff', 'nor'] },
  wood: { id: 'wood_planks_grey', maps: ['diff', 'nor'] },
};

const MAP_KEYS = { diff: 'Diffuse', nor: 'nor_gl', rough: 'Rough' };
const RES = '1k';

// Optional: `npm run fetch-textures -- brick roof` downloads only those.
const only = process.argv.slice(2);
for (const [name, { id, maps }] of Object.entries(TEXTURES)) {
  if (only.length && !only.includes(name)) continue;
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: { 'User-Agent': 'location-explorer-game/0.1' } });
  if (!res.ok) throw new Error(`Poly Haven: ${id} → HTTP ${res.status}`);
  const files = await res.json();
  for (const m of maps) {
    const url = files[MAP_KEYS[m]]?.[RES]?.jpg?.url;
    if (!url) { console.warn(`  ${id}: no ${m} map, skipping`); continue; }
    const out = resolve(root, `public/textures/${name}/${m}.webp`);
    await mkdir(dirname(out), { recursive: true });
    const img = await fetch(url);
    const webp = await sharp(Buffer.from(await img.arrayBuffer())).webp({ quality: m === 'nor' ? 85 : 80, effort: 6 }).toBuffer();
    await writeFile(out, webp);
    console.log(`  ${name}/${m}.webp  ←  ${id}`);
  }
}
console.log('\nDone. Textures are CC0 from Poly Haven (polyhaven.com).');
