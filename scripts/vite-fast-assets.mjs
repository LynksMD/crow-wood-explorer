// Build-time asset squeezing for a faster first load (vite.config.js runs it after `vite build`).
// public/ is left alone: only the copies in the output folder change, so the Blender and
// new-character pipelines keep writing the same files.
//
// 1. Every .glb gets a gzipped twin, <name>.glb.gz. Cloudflare doesn't compress .glb files, and
//    the rigged characters are mostly vertex and animation data that gzips to about a quarter.
//    src/core/loadGlb.js fetches the .gz in a built game (the .glb stays for anything that loads
//    it directly). Models that are mostly WebP textures still shrink by about a fifth.
// 2. Character portraits (PNG, 300+ KB each) are re-encoded as WebP (about 30 KB) and
//    characters.json is pointed at them. Skipped, keeping the PNGs, if `sharp` isn't installed.
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { gzipSync, constants } from 'node:zlib';
import path from 'node:path';

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

/** gzips every .glb into <file>.gz (every one, so loadGlb.js can count on the twin being there). */
export async function gzipModels(outDir, log = () => {}) {
  let before = 0, after = 0, n = 0;
  for await (const file of walk(outDir)) {
    if (!file.endsWith('.glb')) continue;
    const raw = await readFile(file);
    const gz = gzipSync(raw, { level: constants.Z_BEST_COMPRESSION });
    await writeFile(`${file}.gz`, gz);
    before += raw.length; after += gz.length; n++;
  }
  log(`gzip-glb: ${n} models, ${(before / 1048576).toFixed(1)} MB → ${(after / 1048576).toFixed(1)} MB`);
  return { n, before, after };
}

/** Re-encodes the characters' PNG portraits as WebP and points characters.json at them. */
export async function webpPortraits(outDir, log = () => {}) {
  const jsonPath = path.join(outDir, 'characters', 'characters.json');
  let sharp;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    log('webp-portraits: sharp not installed, keeping the PNG portraits');
    return null;
  }
  let data;
  try {
    data = JSON.parse(await readFile(jsonPath, 'utf8'));
  } catch {
    return null; // no characters.json in this build
  }
  let before = 0, after = 0, n = 0;
  for (const c of data.characters || []) {
    if (typeof c.portrait !== 'string' || !/\.png$/i.test(c.portrait) || /^(https?:|data:|\/)/.test(c.portrait)) continue;
    const src = path.join(outDir, 'characters', c.portrait);
    try {
      const webp = await sharp(src).webp({ quality: 86, alphaQuality: 90, effort: 5 }).toBuffer();
      const size = (await stat(src)).size;
      if (webp.length >= size) continue;
      const name = c.portrait.replace(/\.png$/i, '.webp');
      await writeFile(path.join(outDir, 'characters', name), webp);
      c.portrait = name;
      before += size; after += webp.length; n++;
    } catch (err) {
      log(`webp-portraits: ${c.portrait} skipped (${err.message})`);
    }
  }
  if (n) await writeFile(jsonPath, JSON.stringify(data, null, 2) + '\n');
  log(`webp-portraits: ${n} portraits, ${(before / 1024).toFixed(0)} KB → ${(after / 1024).toFixed(0)} KB`);
  return { n, before, after };
}

/** The Vite plugin: both steps, once the build (and the public/ copy) is written. */
export function fastAssets() {
  let outDir;
  return {
    name: 'fast-assets',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const log = (m) => console.log(`  ${m}`);
      await gzipModels(outDir, log);
      await webpPortraits(outDir, log);
    },
  };
}
