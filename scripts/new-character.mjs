#!/usr/bin/env node
// Scaffolds a new playable character for the Blender pipeline.
//
//   npm run new-character -- <id> "Display Name" [--height 1.8] [--force]
//
// Creates
//   assets/characters/<id>/model.json   the spec tools/blender/build_characters.py builds from
//   assets/characters/<id>/refs/        put reference photos here (git-ignored: never committed)
//   public/characters/<id>/             where the built model.glb / portrait.png go
// and prints the next steps, including the entry to add to public/characters/characters.json
// (this script never edits that file).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const force = args.includes('--force');
if (force) args.splice(args.indexOf('--force'), 1);
const height = Number(flag('--height') ?? 1.75);
const [id, ...nameParts] = args;
const name = nameParts.join(' ').trim();

function fail(msg) {
  console.error(`new-character: ${msg}`);
  console.error('usage: npm run new-character -- <id> "Display Name" [--height 1.8] [--force]');
  process.exit(1);
}
if (!id) fail('missing <id>');
if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) fail(`id "${id}" must be lower-case letters, digits, - and _ (it's used in file paths and URLs)`);
if (!name) fail('missing "Display Name"');
if (!(height >= 1.0 && height <= 2.3)) fail('--height must be in metres, between 1.0 and 2.3');

const specDir = join(ROOT, 'assets', 'characters', id);
const specPath = join(specDir, 'model.json');
const refsDir = join(specDir, 'refs');
const outDir = join(ROOT, 'public', 'characters', id);
if (existsSync(specPath) && !force) fail(`${relative(ROOT, specPath)} already exists (pass --force to overwrite it)`);

const spec = {
  id,
  name,
  height,
  build: 'average',
  headScale: 1.0,
  look: {
    skin: '#e8b896',
    eyes: '#5b4636',
    brows: '#4a3020',
    hair: { style: 'short', color: '#4a3020', volume: 1.0 },
    beard: null,
    glasses: null,
    hat: null,
    outfit: {
      top: 'tshirt',
      shirt: '#3a86c8',
      jacket: '#2b2f3a',
      tie: null,
      badge: null,
      legs: 'trousers',
      trousers: '#3b5b8c',
      footwear: 'trainers',
      shoes: '#f2f2f2',
    },
  },
  notes: 'Describe the reference photos here: hair, glasses, usual clothes, build, anything distinctive.',
};

mkdirSync(refsDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
writeFileSync(specPath, JSON.stringify(spec, null, 2) + '\n');

const entry = {
  id,
  name,
  photo: null,
  style: 'cartoon',
  height,
  model: `${id}/model.glb`,
  portrait: `${id}/portrait.png`,
};
console.log(`Created ${relative(ROOT, specPath)}
        ${relative(ROOT, refsDir)}/   (git-ignored: reference photos stay on this machine)
        ${relative(ROOT, outDir)}/

Next:
  1. Drop reference photos into ${relative(ROOT, refsDir)}/ and describe them in "notes".
  2. Edit ${relative(ROOT, specPath)}: height, build, skin, hair, glasses, outfit...
     (every field is documented at the top of tools/blender/build_characters.py and in docs/characters.md)
  3. Build and check it:
       npm run characters -- ${id}
       npm run check-character -- ${id}
     then look at public/characters/${id}/portrait.png and fullbody.png.
  4. Add this entry to "characters" in public/characters/characters.json (this script doesn't touch it):

${JSON.stringify(entry, null, 2).replace(/^/gm, '     ')}
`);
