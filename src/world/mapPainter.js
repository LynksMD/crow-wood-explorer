import { AREA_COLORS, MAP_ROAD_COLORS } from './palette.js';

/**
 * Paints map features onto a 2D canvas. Used for both the 3D ground texture
 * (areas only; roads and buildings are real geometry) and the minimap.
 *
 * @param {object} features parsed OSM features
 * @param {{minX:number, minZ:number, size:number, pixels:number, roads?:boolean, buildings?:boolean, detail?:boolean}} opts
 */
export function paintMap(features, opts) {
  const { minX, minZ, size, pixels } = opts;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels;
  const ctx = canvas.getContext('2d');
  const s = pixels / size;
  const tx = (x) => (x - minX) * s;
  const tz = (z) => (z - minZ) * s;

  ctx.fillStyle = AREA_COLORS.base;
  ctx.fillRect(0, 0, pixels, pixels);

  const tracePolygon = (rings) => {
    ctx.beginPath();
    for (const ring of rings) {
      ring.forEach(([x, z], i) => (i ? ctx.lineTo(tx(x), tz(z)) : ctx.moveTo(tx(x), tz(z))));
      ctx.closePath();
    }
  };

  for (const a of features.areas) {
    ctx.fillStyle = AREA_COLORS[a.kind] || AREA_COLORS.base;
    tracePolygon(a.rings);
    ctx.fill('evenodd');
    if (a.kind === 'pitch') {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = Math.max(1, 0.25 * s);
      ctx.stroke();
    }
  }

  if (opts.detail) addGroundDetail(ctx, pixels, features, tx, tz, s);

  if (opts.roads) {
    const order = ['dirt', 'track', 'path', 'service', 'minor', 'major'];
    for (const pass of ['casing', 'fill']) {
      for (const kind of order) {
        for (const r of features.roads) {
          if (r.kind !== kind) continue;
          ctx.beginPath();
          r.points.forEach(([x, z], i) => (i ? ctx.lineTo(tx(x), tz(z)) : ctx.moveTo(tx(x), tz(z))));
          ctx.lineCap = ctx.lineJoin = 'round';
          const w = Math.max(kind === 'path' || kind === 'dirt' ? 1 : 2, r.width * s * (kind === 'path' || kind === 'dirt' ? 1.4 : 1.1));
          if (pass === 'casing') {
            if (kind === 'path' || kind === 'dirt' || kind === 'track') continue;
            ctx.strokeStyle = 'rgba(120,110,95,0.55)';
            ctx.lineWidth = w + 2;
          } else {
            ctx.strokeStyle = MAP_ROAD_COLORS[kind];
            ctx.lineWidth = w;
            if (kind === 'path' || kind === 'dirt') ctx.setLineDash([3, 2]);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }

  if (opts.buildings) {
    ctx.fillStyle = '#d6cdbf';
    ctx.strokeStyle = '#b3a897';
    ctx.lineWidth = 1;
    for (const b of features.buildings) {
      tracePolygon(b.rings);
      ctx.fill('evenodd');
      ctx.stroke();
    }
  }
  return canvas;
}

/** Adds subtle colour variation so large flat areas don't look like plastic. */
function addGroundDetail(ctx, pixels, features, tx, tz, s) {
  // Low-frequency blotches
  const small = document.createElement('canvas');
  small.width = small.height = 96;
  const sctx = small.getContext('2d');
  const img = sctx.createImageData(96, 96);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 110 + Math.random() * 40;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.35;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small, 0, 0, pixels, pixels);
  ctx.restore();

  // Fine per-pixel grain
  const data = ctx.getImageData(0, 0, pixels, pixels);
  const d = data.data;
  let seed = 1234567;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const n = ((seed >> 16) & 15) - 7;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(data, 0, 0);

  // Darker soil patches under woods
  ctx.save();
  ctx.fillStyle = 'rgba(60,70,30,0.18)';
  for (const a of features.areas) {
    if (a.kind !== 'wood') continue;
    const ring = a.rings[0];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    ctx.beginPath();
    ring.forEach(([x, z], i) => (i ? ctx.lineTo(tx(x), tz(z)) : ctx.moveTo(tx(x), tz(z))));
    ctx.closePath();
    ctx.clip();
    const count = ((maxX - minX) * (maxZ - minZ)) / 30;
    for (let i = 0; i < count; i++) {
      ctx.beginPath();
      ctx.arc(tx(minX + Math.random() * (maxX - minX)), tz(minZ + Math.random() * (maxZ - minZ)), (1 + Math.random() * 2.5) * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.save();
    ctx.fillStyle = 'rgba(60,70,30,0.18)';
  }
  ctx.restore();
}
