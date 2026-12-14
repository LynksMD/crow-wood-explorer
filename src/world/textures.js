import * as THREE from 'three';

/**
 * Loads the photo-scanned CC0 textures in public/textures/ (from Poly Haven, see
 * scripts/fetch-textures.mjs). Every texture is optional: if a file is missing the
 * materials fall back to plain colours, so the game still runs.
 */
const MANIFEST = {
  brick: ['diff', 'nor', 'rough'],
  render: ['diff', 'nor'],
  roof: ['diff', 'nor', 'rough'],
  slate: ['diff', 'nor'],
  asphalt: ['diff', 'nor', 'rough'],
  pavement: ['diff', 'nor'],
  slabs: ['diff', 'nor'],
  concrete: ['diff', 'nor'],
  grass: ['diff', 'nor'],
  forest: ['diff', 'nor'],
  dirt: ['diff', 'nor'],
  bark: ['diff', 'nor'],
  wood: ['diff', 'nor'],
};

const BASE = `${import.meta.env.BASE_URL}textures/`;

export class TextureLibrary {
  constructor(renderer) {
    this.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.tex = {};
    this.avg = {}; // average (linear) colour of each diffuse map, used to normalise detail textures
  }

  async load(onProgress = () => {}) {
    const loader = new THREE.ImageBitmapLoader();
    loader.setOptions({ imageOrientation: 'flipY' });
    const jobs = [];
    for (const [name, maps] of Object.entries(MANIFEST)) {
      this.tex[name] = {};
      for (const m of maps) jobs.push({ name, m });
    }
    let done = 0;
    await Promise.all(
      jobs.map(({ name, m }) =>
        loader
          .loadAsync(`${BASE}${name}/${m}.jpg`)
          .then((bitmap) => {
            const t = new THREE.Texture(bitmap);
            t.flipY = false; // already flipped by ImageBitmapLoader
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.anisotropy = this.maxAniso;
            t.colorSpace = m === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            t.needsUpdate = true;
            this.tex[name][m] = t;
            if (m === 'diff') this.avg[name] = averageColor(bitmap);
          })
          .catch(() => console.warn(`[textures] missing ${name}/${m}.jpg — run "npm run fetch-textures"`))
          .finally(() => onProgress(++done / jobs.length)),
      ),
    );
    return this;
  }

  get(name, map = 'diff') {
    return this.tex[name]?.[map] || null;
  }

  average(name) {
    return this.avg[name] || new THREE.Color(0.5, 0.5, 0.5);
  }
}

function averageColor(bitmap) {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const ctx = c.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
}
