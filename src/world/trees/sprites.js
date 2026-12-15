import * as THREE from 'three';

/**
 * Leaf-sprig atlas for the botanical trees: one cell per leaf type, each a twig tip carrying
 * real-sized leaves of that species (lobed oak, palmate sycamore, pinnate ash, small birch,
 * palmate-compound horse chestnut, heart-shaped lime, small lobed hawthorn, needle sprays).
 * The sprig's stem leaves the bottom centre of the cell: that point sits on the twig in the
 * mesh (trees/grow.js), so leaves hang off branches instead of floating.
 *
 * Each sprig is drawn twice: a darker, denser inner layer, then the lit outer leaves. The gaps
 * between outer leaves show shaded foliage rather than 1-px pin-holes of sky (the canopy
 * speckle fixed in the previous graphics pass). Everything is clipped to the hexagonal card
 * outline used by the near tier, so no leaf is cut off by the card edge.
 */
export const CELLS = { oak: 0, sycamore: 1, ash: 2, birch: 3, chestnut: 4, lime: 5, hawthorn: 6, conifer: 7 };
const COLS = 4, ROWS = 2, C = 512;

/** Card-local (u across 0..1, v from the twig 0..1) → atlas UV. */
export function cellUV(cell, u, v) {
  const i = typeof cell === 'string' ? CELLS[cell] : cell;
  const cx = i % COLS, cy = Math.floor(i / COLS);
  return [(cx + u) / COLS, 1 - (cy + 1 - v) / ROWS];
}

export function makeSprigAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = C * COLS;
  canvas.height = C * ROWS;
  const ctx = canvas.getContext('2d');
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const hsl = (h, s, l) => `hsl(${h + (rnd() - 0.5) * 12}, ${s + (rnd() - 0.5) * 10}%, ${l + (rnd() - 0.5) * 10}%)`;

  // ---- leaf outlines, drawn in leaf space: base at (0,0), pointing towards −y, length l, width w
  const ovate = (l, w, point = 0.1) => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(w * 0.6, -l * 0.1, w * 0.55, -l * (0.75 - point), 0, -l);
    ctx.bezierCurveTo(-w * 0.55, -l * (0.75 - point), -w * 0.6, -l * 0.1, 0, 0);
  };
  const lobed = (l, w, lobes, depth) => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    const N = 28;
    for (const side of [1, -1]) {
      for (let i = side === 1 ? 1 : N - 1; side === 1 ? i <= N : i >= 0; i += side) {
        const t = i / N;
        const env = Math.sin(Math.PI * Math.min(1, t * 1.08)) ** 0.7;
        const lobe = 1 - depth * (0.5 - 0.5 * Math.cos(t * Math.PI * 2 * lobes));
        ctx.lineTo(side * w * 0.5 * env * lobe, -l * t);
      }
    }
    ctx.closePath();
  };
  const heart = (l, w) => {
    ctx.beginPath();
    ctx.moveTo(0, -l * 0.08);
    ctx.bezierCurveTo(w * 0.35, l * 0.05, w * 0.65, -l * 0.3, 0, -l);
    ctx.bezierCurveTo(-w * 0.65, -l * 0.3, -w * 0.35, l * 0.05, 0, -l * 0.08);
  };
  const fillLeaf = (draw, col, rib = true) => {
    draw();
    ctx.fillStyle = col;
    ctx.fill();
    if (rib) {
      ctx.strokeStyle = 'rgba(25,40,12,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  };
  const at = (x, y, ang, fn) => { ctx.save(); ctx.translate(x, y); ctx.rotate(ang); fn(); ctx.restore(); };

  // leaf drawers: (len px, colour)
  const LEAF = {
    oak: (s, col) => fillLeaf(() => lobed(s, s * 0.55, 3.5, 0.38), col),
    sycamore: (s, col) => { // five pointed lobes from the petiole tip
      ctx.fillStyle = col;
      for (const [a, k] of [[0, 1], [0.75, 0.85], [-0.75, 0.85], [1.45, 0.55], [-1.45, 0.55]]) at(0, 0, a, () => { ovate(s * k, s * 0.42 * k, 0.25); ctx.fill(); });
    },
    ash: (s, col) => { // pinnate: rachis with opposite leaflets and a terminal one
      ctx.strokeStyle = 'rgba(70,85,40,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -s); ctx.stroke();
      ctx.fillStyle = col;
      for (let i = 0; i < 5; i++) {
        const y = -s * (0.25 + i * 0.17);
        for (const side of [1, -1]) at(0, y, side * 1.15, () => { ovate(s * 0.3, s * 0.1, 0.25); ctx.fill(); });
      }
      at(0, -s * 0.95, 0, () => { ovate(s * 0.3, s * 0.1, 0.25); ctx.fill(); });
    },
    birch: (s, col) => fillLeaf(() => ovate(s, s * 0.72, 0.28), col),
    chestnut: (s, col) => { // palmate compound: seven obovate leaflets on a long stalk
      ctx.fillStyle = col;
      for (let i = 0; i < 7; i++) {
        const a = (i - 3) * 0.42, k = 1 - Math.abs(i - 3) * 0.14;
        at(0, 0, a, () => { ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(s * 0.06, -s * 0.3 * k, s * 0.16 * k, -s * 0.8 * k, 0, -s * k); ctx.bezierCurveTo(-s * 0.16 * k, -s * 0.8 * k, -s * 0.06, -s * 0.3 * k, 0, 0); ctx.fill(); });
      }
    },
    lime: (s, col) => fillLeaf(() => heart(s, s * 0.9), col),
    hawthorn: (s, col) => fillLeaf(() => lobed(s, s * 0.8, 1.6, 0.55), col),
  };

  /** One sprig: a curving stem with side shoots, leaves alternating along them. */
  const sprig = (cell, kind, { h, s, l, leafLen, count, stalk = 0.1, spread = 1 }) => {
    const ox = (cell % COLS) * C, oy = Math.floor(cell / COLS) * C;
    const X = (u) => ox + (u + 0.5) * C, Y = (v) => oy + (1 - v) * C;
    ctx.save();
    // hexagonal card outline (trees/grow.js HEX), inset 2 px
    ctx.beginPath();
    for (const [u, v] of [[-0.12, 0], [0.12, 0], [0.5, 0.28], [0.5, 1], [-0.5, 1], [-0.5, 0.28]]) ctx.lineTo(X(u * 0.99), Y(v * 0.99 + 0.005));
    ctx.closePath();
    ctx.clip();
    const bend = (rnd() - 0.5) * 0.12;
    const stem = (t) => [bend * Math.sin(t * Math.PI) + 0, 0.02 + t * 0.9];
    const shoots = [];
    for (let i = 0; i < 5; i++) {
      const t = 0.3 + i * 0.14, side = i % 2 ? 1 : -1;
      shoots.push({ t, side, len: (0.35 - i * 0.04) * spread });
    }
    // twigs
    ctx.strokeStyle = '#4d4030';
    ctx.lineCap = 'round';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (let i = 0; i <= 20; i++) { const [u, v] = stem(i / 20); i ? ctx.lineTo(X(u), Y(v)) : ctx.moveTo(X(u), Y(v)); }
    ctx.stroke();
    ctx.lineWidth = 3;
    for (const sh of shoots) {
      const [u, v] = stem(sh.t);
      ctx.beginPath(); ctx.moveTo(X(u), Y(v)); ctx.lineTo(X(u + sh.side * sh.len * 0.8), Y(v + sh.len * 0.6)); ctx.stroke();
    }
    // leaf positions along stem and shoots, pointing outwards and up
    const spots = [];
    for (let i = 0; i < count; i++) {
      let u, v, ang;
      if (i % 3 === 0) {
        const t = stalk + (1 - stalk) * (i / count);
        [u, v] = stem(t);
        ang = (i % 2 ? 1 : -1) * (0.5 + rnd() * 0.6);
      } else {
        const sh = shoots[i % shoots.length], k = 0.3 + rnd() * 0.7;
        const [su, sv] = stem(sh.t);
        u = su + sh.side * sh.len * 0.8 * k; v = sv + sh.len * 0.6 * k;
        ang = sh.side * (0.6 + rnd() * 0.8);
      }
      spots.push([u, v, ang + (rnd() - 0.5) * 0.5]);
    }
    // darker inner layer, then lit outer leaves
    for (const [u, v, ang] of spots) at(X(u * 0.8), Y(v * 0.95), ang * 0.7, () => LEAF[kind](leafLen * 0.85 * (0.85 + rnd() * 0.3), hsl(h + 4, s, l - 9)));
    for (const [u, v, ang] of spots) at(X(u), Y(v), ang, () => LEAF[kind](leafLen * (0.85 + rnd() * 0.3), hsl(h, s, l + (v - 0.5) * 8)));
    ctx.restore();
  };

  // real leaf sizes for ~1 m sprigs (a 512 px cell): oak ~10 cm, sycamore ~15, ash leaf ~30, chestnut ~25
  sprig(CELLS.oak, 'oak', { h: 98, s: 40, l: 24, leafLen: 70, count: 48 });
  sprig(CELLS.sycamore, 'sycamore', { h: 95, s: 42, l: 27, leafLen: 80, count: 38 });
  sprig(CELLS.ash, 'ash', { h: 88, s: 40, l: 28, leafLen: 165, count: 20, spread: 1.15 });
  sprig(CELLS.birch, 'birch', { h: 82, s: 42, l: 29, leafLen: 50, count: 84 });
  sprig(CELLS.chestnut, 'chestnut', { h: 100, s: 40, l: 23, leafLen: 125, count: 22, spread: 1.15 });
  sprig(CELLS.lime, 'lime', { h: 88, s: 42, l: 27, leafLen: 60, count: 52 });
  sprig(CELLS.hawthorn, 'hawthorn', { h: 104, s: 38, l: 23, leafLen: 40, count: 84 });

  // conifer: flat needle spray along drooping branchlets
  {
    const cell = CELLS.conifer, ox = (cell % COLS) * C, oy = Math.floor(cell / COLS) * C;
    ctx.save();
    ctx.beginPath(); ctx.rect(ox + 2, oy + 2, C - 4, C - 4); ctx.clip();
    for (let i = 0; i < 18; i++) {
      const sx = ox + C * 0.5 + (rnd() - 0.5) * C * 0.25, sy = oy + C * (0.92 - rnd() * 0.1);
      const ang = -Math.PI / 2 + (rnd() - 0.5) * 1.5;
      const len = C * (0.45 + rnd() * 0.4);
      for (let t = 0; t < len; t += 3) {
        const px = sx + Math.cos(ang) * t, py = sy + Math.sin(ang) * t + (t / len) ** 2 * 26;
        for (const side of [-1, 1]) {
          ctx.strokeStyle = hsl(128, 30, 20 + (t / len) * 6);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px, py);
          const nl = 18 * (1 - (t / len) * 0.5);
          ctx.lineTo(px + Math.cos(ang + side * 1.1) * nl, py + Math.sin(ang + side * 1.1) * nl);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
  const tex = new THREE.Texture();
  tex.image = canvas;
  tex.mipmaps = coverageMips(canvas, COLS, ROWS, 0.45);
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Mip chain whose alpha keeps each cell's alpha-tested coverage (the fraction of texels at or
 * above `cut`) equal to the full-size image's. Box-filtered mips average a sparse sprig's
 * alpha below the alpha test, so canopies thin out with distance and leaves vanish from the
 * shadow map (whose texels are a few centimetres wide). Each level's alpha is scaled per cell
 * by the factor that restores the level-0 coverage (found on a 256-bin histogram).
 */
function coverageMips(src, cols, rows, cut) {
  const levels = [];
  const coverage = (data, w, h, scale) => {
    const out = new Float64Array(cols * rows);
    const cw = w / cols, ch = h / rows;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] * scale >= cut * 255) out[Math.min(rows - 1, Math.floor(y / ch)) * cols + Math.min(cols - 1, Math.floor(x / cw))]++;
    }
    for (let i = 0; i < out.length; i++) out[i] /= cw * ch;
    return out;
  };
  const w0 = src.width, h0 = src.height;
  const target = coverage(src.getContext('2d').getImageData(0, 0, w0, h0).data, w0, h0, 1);
  levels.push(src);
  let prev = src, w = w0, h = h0;
  while (w > 1 || h > 1) {
    w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(prev, 0, 0, w, h);
    if (w >= cols * 2 && h >= rows * 2) {
      const img = ctx.getImageData(0, 0, w, h), d = img.data;
      const cw = w / cols, ch = h / rows;
      // per cell: alpha histogram, then the smallest scale reaching the level-0 coverage
      const hist = Array.from({ length: cols * rows }, () => new Float64Array(256));
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) hist[Math.floor(y / ch) * cols + Math.floor(x / cw)][d[(y * w + x) * 4 + 3]]++;
      const scales = hist.map((hb, i) => {
        const n = cw * ch;
        let lo = 0.5, hi = 8;
        for (let it = 0; it < 14; it++) {
          const s = (lo + hi) / 2;
          let cov = 0;
          for (let a = 255; a > 0 && a * s >= cut * 255; a--) cov += hb[a];
          if (cov / n < target[i]) lo = s; else hi = s;
        }
        return hi;
      });
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4 + 3;
        d[k] = Math.min(255, d[k] * scales[Math.floor(y / ch) * cols + Math.floor(x / cw)]);
      }
      ctx.putImageData(img, 0, 0);
    }
    levels.push(c);
    prev = c;
  }
  return levels;
}
