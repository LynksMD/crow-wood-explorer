import * as THREE from 'three';

/** Loads an image URL (or data URL). Resolves null if it fails, so a bad photo never breaks the game. */
export function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      console.warn(`[characters] Could not load photo "${src}" – using a placeholder instead.`);
      resolve(null);
    };
    img.src = src;
  });
}

function toTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Full-body "cardboard cut-out" texture with a white sticker outline.
 * Works with any photo: a transparent PNG gets an outline that follows the
 * person's silhouette, a normal photo gets a white border like a printed card.
 */
export function standeeTexture(img, outline = 10) {
  const maxH = 768;
  const scale = Math.min(1, maxH / img.height, 1024 / img.width);
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const pad = outline + 2;
  const canvas = document.createElement('canvas');
  canvas.width = w + pad * 2;
  canvas.height = h + pad * 2;
  const ctx = canvas.getContext('2d');

  // Silhouette: draw the image around a circle of offsets, then fill white.
  const sil = document.createElement('canvas');
  sil.width = canvas.width;
  sil.height = canvas.height;
  const sctx = sil.getContext('2d');
  for (let a = 0; a < 16; a++) {
    const ang = (a / 16) * Math.PI * 2;
    sctx.drawImage(img, pad + Math.cos(ang) * outline, pad + Math.sin(ang) * outline, w, h);
  }
  sctx.globalCompositeOperation = 'source-in';
  sctx.fillStyle = '#ffffff';
  sctx.fillRect(0, 0, sil.width, sil.height);

  ctx.drawImage(sil, 0, 0);
  ctx.drawImage(img, pad, pad, w, h);
  return { texture: toTexture(canvas), aspect: canvas.width / canvas.height, bottomPad: pad / canvas.height };
}

/** Circular face texture for the "head" style (centre-crops the photo). */
export function faceTexture(img, crop = null) {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S / 2 - 10, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S / 2 - 22, 0, Math.PI * 2);
  ctx.clip();
  // crop = { x, y, size } as fractions of the photo (0–1). Default: centred square, biased up for faces.
  const side = Math.min(img.width, img.height) * (crop?.size ?? 1);
  const sx = crop?.x !== undefined ? crop.x * img.width : (img.width - side) / 2;
  const sy = crop?.y !== undefined ? crop.y * img.height : Math.max(0, (img.height - side) * 0.3);
  ctx.drawImage(img, sx, sy, side, side, 22, 22, S - 44, S - 44);
  ctx.restore();
  return toTexture(canvas);
}

function initials(name) {
  return (name || '?').split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
}

/** Placeholder full-body figure drawn on a canvas (used until a photo is added). */
export function placeholderStandee(name, color = '#e4572e') {
  const W = 256, H = 640;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const outline = (draw) => {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 18;
    draw(true);
    ctx.restore();
    draw(false);
  };
  const body = (stroke) => {
    // legs
    ctx.fillStyle = '#2f3b52';
    ctx.beginPath(); ctx.roundRect(78, 380, 44, 230, 18); stroke ? ctx.stroke() : ctx.fill();
    ctx.beginPath(); ctx.roundRect(134, 380, 44, 230, 18); stroke ? ctx.stroke() : ctx.fill();
    // torso
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(62, 190, 132, 220, 36); stroke ? ctx.stroke() : ctx.fill();
    // arms
    ctx.beginPath(); ctx.roundRect(28, 200, 38, 170, 18); stroke ? ctx.stroke() : ctx.fill();
    ctx.beginPath(); ctx.roundRect(190, 200, 38, 170, 18); stroke ? ctx.stroke() : ctx.fill();
    // head
    ctx.fillStyle = '#f1c9a5';
    ctx.beginPath(); ctx.arc(128, 115, 78, 0, Math.PI * 2); stroke ? ctx.stroke() : ctx.fill();
  };
  outline(body);
  // face
  ctx.fillStyle = '#3b2a20';
  ctx.beginPath(); ctx.arc(100, 110, 8, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(156, 110, 8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#3b2a20'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(128, 135, 22, 0.2, Math.PI - 0.2); ctx.stroke();
  // initials on shirt
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = 'bold 64px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials(name), 128, 300);
  // "add photo" hint
  ctx.font = '600 20px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText('PHOTO', 128, 360);
  return { texture: toTexture(c), aspect: W / H, bottomPad: 30 / H };
}

/** Placeholder face (coloured disc with initials). */
export function placeholderFace(name, color = '#e4572e') {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2 - 10, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
  ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2 - 22, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 200px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials(name), S / 2, S / 2 + 10);
  return toTexture(c);
}
