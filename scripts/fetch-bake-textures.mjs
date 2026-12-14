/**
 * Downloads the CC0 source textures (https://polyhaven.com) that tools/blender/build_models.py
 * bakes into the park models, into assets/textures-src/<asset>/<map>.jpg (2k). They're only
 * needed to rebuild the models (npm run models), not to run the game, so they aren't committed.
 */
import { mkdir, writeFile, access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = {
  metal_plate: ['diff', 'nor', 'rough', 'metal', 'disp'], // diamond tread (ramp deck)
  red_brick: ['diff', 'nor', 'rough', 'disp'], // gate piers (1.4 m tile)
  fine_grained_wood: ['diff', 'nor', 'rough'], // bench slats
  brushed_concrete: ['diff', 'nor', 'rough'], // stone coping
  blue_metal_plate: ['diff', 'nor', 'rough'], // paint scratches
};
const KEYS = { diff: 'Diffuse', nor: 'nor_gl', rough: 'Rough', metal: 'Metal', disp: 'Displacement' };
const RES = '2k';
const headers = { 'User-Agent': 'location-explorer-game/0.1' };

for (const [id, maps] of Object.entries(SOURCES)) {
  const res = await fetch(`https://api.polyhaven.com/files/${id}`, { headers });
  if (!res.ok) throw new Error(`Poly Haven: ${id} → HTTP ${res.status}`);
  const files = await res.json();
  for (const m of maps) {
    const out = resolve(root, `assets/textures-src/${id}/${m}.jpg`);
    if (await access(out).then(() => true, () => false)) continue;
    const url = files[KEYS[m]]?.[RES]?.jpg?.url;
    if (!url) { console.warn(`  ${id}: no ${m} map`); continue; }
    await mkdir(dirname(out), { recursive: true });
    const img = await fetch(url, { headers });
    if (!img.ok) throw new Error(`${url} → HTTP ${img.status}`);
    await writeFile(out, Buffer.from(await img.arrayBuffer()));
    console.log(`  ${id}/${m}.jpg`);
  }
}
console.log('\nDone. Source textures are CC0 from Poly Haven (polyhaven.com).');
