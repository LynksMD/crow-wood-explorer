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

// What a missing map falls back to: the same look as having no map at all
// (white diffuse × the material colour, a flat normal, roughness from the material).
const NEUTRAL = { diff: [255, 255, 255, 255], nor: [128, 128, 255, 255], rough: [255, 255, 255, 255] };

/**
 * get() and average() work straight away, before any image has arrived: get() hands out the
 * texture (its image is filled in when the download finishes) and average() a colour that is
 * updated in place. So the world can be built while the textures are still downloading;
 * just await load() before the first render (main.js does).
 */
export class TextureLibrary {
  constructor(renderer) {
    this.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.tex = {};
    this.avg = {}; // average (linear) colour of each diffuse map, used to normalise detail textures
    for (const [name, maps] of Object.entries(MANIFEST)) {
      this.tex[name] = {};
      this.avg[name] = new THREE.Color(0.5, 0.5, 0.5);
      for (const m of maps) {
        const t = new THREE.Texture();
        t.flipY = false; // the bitmap is flipped when it's decoded
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = this.maxAniso;
        t.colorSpace = m === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.name = `${name}/${m}`;
        this.tex[name][m] = t;
      }
    }
  }

  /**
   * Downloads every texture (once). Resolves when all are in, or fell back to a neutral 1×1 pixel.
   * onTexture(texture) is called as each one arrives (main.js sends it to the GPU when the page is idle).
   */
  load(onProgress = () => {}, onTexture = () => {}) {
    if (this.loading) return this.loading;
    const jobs = Object.entries(this.tex).flatMap(([name, maps]) => Object.keys(maps).map((m) => ({ name, m })));
    let done = 0;
    this.loading = Promise.all(
      jobs.map(({ name, m }) =>
        // low priority: the map data and models come first, so the world can be built meanwhile
        fetch(`${BASE}${name}/${m}.webp`, { priority: 'low' })
          .then((res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.blob(); })
          .then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY' }))
          .then((bitmap) => {
            this.tex[name][m].image = bitmap;
            if (m === 'diff') this.avg[name].copy(averageColor(bitmap));
          })
          .catch(() => {
            console.warn(`[textures] missing ${name}/${m}.webp — run "npm run fetch-textures"`);
            this.tex[name][m].image = new ImageData(new Uint8ClampedArray(NEUTRAL[m] || NEUTRAL.diff), 1, 1);
            // the shaders divide the colour map by its average: keep them in step with the fallback
            if (m === 'diff') this.avg[name].setRGB(1, 1, 1);
          })
          .finally(() => { this.tex[name][m].needsUpdate = true; onProgress(++done / jobs.length); onTexture(this.tex[name][m]); }),
      ),
    ).then(() => this);
    return this.loading;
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
  const ctx = c.getContext('2d', { willReadFrequently: true }); // CPU canvas: no GPU read-back per texture
  ctx.drawImage(bitmap, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
}
