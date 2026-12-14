import * as THREE from 'three';

/**
 * Packs many small text signs (street name plates, shop fascias, notice boards)
 * into one texture so they can all be drawn in a single mesh.
 */
export class TextAtlas {
  constructor(size = 2048, height = size) {
    this.size = size;
    this.height = height;
    this.canvas = document.createElement('canvas');
    this.canvas.width = size;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d');
    this.x = 0;
    this.y = 0;
    this.rowH = 0;
    this.cache = new Map();
    this.materials = [];
  }

  /** Registers a material whose map should become this atlas once all signs are drawn. */
  useIn(material) {
    this.materials.push(material);
    return material;
  }

  /** Call once after every sign has been added. */
  finalize(anisotropy = 4) {
    const tex = this.texture(anisotropy);
    for (const m of this.materials) { m.map = tex; m.needsUpdate = true; }
    return tex;
  }

  /**
   * Draws a sign and returns its UV rect + aspect ratio.
   * @param {string} key unique key (so identical signs share one slot)
   * @param {number} w pixel width, @param {number} h pixel height
   * @param {(ctx:CanvasRenderingContext2D, w:number, h:number) => void} draw
   */
  add(key, w, h, draw) {
    if (this.cache.has(key)) return this.cache.get(key);
    if (this.x + w > this.size) { this.x = 0; this.y += this.rowH + 2; this.rowH = 0; }
    if (this.y + h > this.height) { // full: caller skips the sign
      if (!this.warned) { console.warn('TextAtlas full: some signs were skipped'); this.warned = true; }
      return null;
    }
    const { ctx } = this;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    draw(ctx, w, h);
    ctx.restore();
    const S = this.size, SH = this.height;
    // canvas y grows down; texture v grows up (flipY)
    const rect = { u0: this.x / S, u1: (this.x + w) / S, v0: 1 - (this.y + h) / SH, v1: 1 - this.y / SH, aspect: w / h };
    this.x += w + 2;
    this.rowH = Math.max(this.rowH, h);
    this.cache.set(key, rect);
    return rect;
  }

  /** UK street name plate: white, black border, black upper-case text (BS 7273 style). */
  streetPlate(name) {
    const text = name.toUpperCase();
    // kept small (plates are 26 cm tall in the world): ~55 plates used to fill the whole atlas,
    // which silently dropped every shop fascia and sign drawn after them
    this.ctx.font = '700 36px "Helvetica Neue", Arial, sans-serif';
    const tw = this.ctx.measureText(text).width;
    const w = Math.min(620, Math.ceil(tw + 56)), h = 68;
    return this.add(`plate:${text}`, w, h, (ctx) => {
      ctx.fillStyle = '#111';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f7f7f2';
      ctx.fillRect(4, 4, w - 8, h - 8);
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 2;
      ctx.strokeRect(9, 9, w - 18, h - 18);
      ctx.fillStyle = '#111';
      ctx.font = '700 36px "Helvetica Neue", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h / 2 + 2, w - 38);
    });
  }

  /** Shop / pub fascia sign: business name on a coloured board. */
  fascia(name, bg, fg) {
    this.ctx.font = '700 64px Georgia, "Times New Roman", serif';
    const tw = this.ctx.measureText(name).width;
    const w = Math.min(1100, Math.ceil(tw + 120)), h = 120;
    return this.add(`fascia:${name}:${bg}`, w, h, (ctx) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, bg);
      g.addColorStop(1, shade(bg, -0.25));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = shade(fg, -0.1);
      ctx.lineWidth = 4;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = fg;
      ctx.font = '700 64px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(name, w / 2, h / 2 + 4, w - 70);
    });
  }

  /** Simple notice board (churches, park info). */
  board(title, bg = '#21402b') {
    const w = 512, h = 340;
    return this.add(`board:${title}`, w, h, (ctx) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f2efe6';
      ctx.font = '700 40px Georgia, serif';
      ctx.textAlign = 'center';
      wrap(ctx, title, w / 2, 60, w - 60, 46);
      ctx.fillStyle = 'rgba(242,239,230,0.85)';
      ctx.fillRect(40, 170, w - 80, 3);
      ctx.font = '26px Georgia, serif';
      ctx.fillText('Welcome', w / 2, 230);
    });
  }

  texture(anisotropy = 4) {
    const t = new THREE.CanvasTexture(this.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = anisotropy;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  }
}

function wrap(ctx, text, x, y, maxW, lineH) {
  const words = text.split(' ');
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, y);
      line = w;
      y += lineH;
    } else line = test;
  }
  ctx.fillText(line, x, y);
}

function shade(hex, amt) {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, amt);
  return `#${c.getHexString()}`;
}
