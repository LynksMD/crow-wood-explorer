/**
 * Rotating minimap (top-right) and a full-screen map (M) you can click to travel.
 */
export class Minimap {
  constructor({ world, onTravel }) {
    this.world = world;
    this.source = world.minimapCanvas;
    this.canvas = document.getElementById('minimap');
    this.ctx = this.canvas.getContext('2d');
    this.big = document.getElementById('bigmap');
    this.bigCanvas = document.getElementById('bigmap-canvas');
    this.onTravel = onTravel;
    this.range = 140; // metres shown across the minimap
    this.pxPerMeter = this.source.width / world.mapSize;
    this.open = false;
    this.lastPlayer = { x: 0, z: 0, facing: 0 };
    this.layers = []; // extra drawing on both maps (addLayer)

    this.canvas.addEventListener('click', () => this.toggle());
    this.big.addEventListener('click', (e) => {
      if (e.target !== this.bigCanvas) return this.toggle(false);
      const rect = this.bigCanvas.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width;
      const fz = (e.clientY - rect.top) / rect.height;
      const v = this.bigView;
      const x = v.minX + fx * v.size, z = v.minZ + fz * v.size;
      const b = world.bounds;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return;
      this.onTravel?.(x, z);
      this.toggle(false);
    });
    window.addEventListener('resize', () => this.open && this.drawBig());
  }

  /**
   * Draw something extra on both maps (points of interest, collectibles…), after the pins and
   * before the player arrow. fn(ctx, view), view = { big, scale (px per metre), dpr,
   * at(x, z) → [px, py] in ctx space, upright(ctx) (undo the minimap's turn; call it after
   * translating to the point), radius (minimap: px you can draw within; big map: Infinity) }.
   * Returns a function that removes the layer.
   */
  addLayer(fn) {
    this.layers.push(fn);
    return () => { this.layers = this.layers.filter((f) => f !== fn); };
  }

  drawLayers(ctx, view) {
    for (const fn of this.layers) {
      ctx.save();
      try { fn(ctx, view); } catch (e) { console.error(e); }
      ctx.restore();
    }
  }

  toggle(force) {
    this.open = force ?? !this.open;
    this.big.classList.toggle('open', this.open);
    if (this.open) this.drawBig();
  }

  update(x, z, facing, cameraYaw) {
    this.lastPlayer = { x, z, facing };
    const { ctx, canvas } = this;
    const S = canvas.width;
    const scale = S / this.range;
    const srcPx = this.range * this.pxPerMeter;
    const sx = (x - this.world.mapMin.x) * this.pxPerMeter;
    const sz = (z - this.world.mapMin.z) * this.pxPerMeter;
    ctx.save();
    ctx.clearRect(0, 0, S, S);
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#a7b783';
    ctx.fillRect(0, 0, S, S);
    // Rotate so "up" on the minimap is where the camera looks.
    ctx.translate(S / 2, S / 2);
    ctx.rotate(cameraYaw);
    const d = srcPx * 1.5; // draw extra so corners stay filled while rotating
    ctx.drawImage(this.source, sx - d / 2, sz - d / 2, d, d, (-d / 2) * (scale / this.pxPerMeter), (-d / 2) * (scale / this.pxPerMeter), d * (scale / this.pxPerMeter), d * (scale / this.pxPerMeter));
    // Playable-area edge
    const b = this.world.bounds;
    ctx.strokeStyle = 'rgba(200,40,40,0.6)';
    ctx.lineWidth = 2;
    ctx.strokeRect((b.minX - x) * scale, (b.minZ - z) * scale, (b.maxX - b.minX) * scale, (b.maxZ - b.minZ) * scale);
    // Personal points of interest (config extras of type "poi")
    for (const m of this.world.features.markers || []) drawPin(ctx, (m.x - x) * scale, (m.z - z) * scale, 7, m.color, cameraYaw);
    this.drawLayers(ctx, { big: false, scale, dpr: 1, radius: S / 2, at: (px, pz) => [(px - x) * scale, (pz - z) * scale], upright: (c) => c.rotate(-cameraYaw) });
    // Player arrow
    ctx.rotate(-facing);
    drawArrow(ctx, 9);
    ctx.restore();
    // North marker
    const nx = S / 2 + Math.sin(cameraYaw) * (S / 2 - 12);
    const ny = S / 2 - Math.cos(cameraYaw) * (S / 2 - 12);
    ctx.fillStyle = '#c62828';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    if (this.open) this.drawBig();
  }

  drawBig() {
    const c = this.bigCanvas;
    const size = Math.min(window.innerWidth, window.innerHeight) * 0.86;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(size * dpr)) {
      c.width = c.height = Math.round(size * dpr);
      c.style.width = c.style.height = `${size}px`;
    }
    const ctx = c.getContext('2d');
    // Show the playable area plus a small margin.
    const b = this.world.bounds;
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 1.08;
    const minX = (b.minX + b.maxX) / 2 - span / 2, minZ = (b.minZ + b.maxZ) / 2 - span / 2;
    this.bigView = { minX, minZ, size: span };
    const p = this.pxPerMeter;
    ctx.drawImage(this.source, (minX - this.world.mapMin.x) * p, (minZ - this.world.mapMin.z) * p, span * p, span * p, 0, 0, c.width, c.height);
    const s = c.width / span;
    ctx.strokeStyle = 'rgba(200,40,40,0.7)';
    ctx.lineWidth = 2 * dpr;
    ctx.strokeRect((b.minX - minX) * s, (b.minZ - minZ) * s, (b.maxX - b.minX) * s, (b.maxZ - b.minZ) * s);
    // Labels for named places: most important first, each only once, kept inside the map,
    // and skipped where it would overlap one already drawn (so every label stays readable)
    ctx.font = `600 ${11 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const RANK = { pin: 0.5, park: 1, wood: 2, school: 3, cemetery: 4, pub: 5, building: 6, pitch: 7, playground: 8, grass: 9 };
    const home = this.world.config?.name;
    const placed = [];
    const seen = new Set();
    const cand = this.world.features.labels
      .filter((l) => RANK[l.kind] && l.name)
      .map((l) => ({ l, rank: l.name === home ? 0 : RANK[l.kind] }))
      .sort((a, b) => a.rank - b.rank);
    const pad = 3 * dpr, h = 14 * dpr;
    for (const { l } of cand) {
      if (seen.has(l.name)) continue;
      let lx = (l.x - minX) * s, ly = (l.z - minZ) * s;
      if (lx < 0 || ly < 0 || lx > c.width || ly > c.height) continue;
      const w = ctx.measureText(l.name).width;
      // try the spot itself, then nudged above / below / sideways, before giving up on this label
      let box = null;
      const tries = [[0, 0], [0, -(h + pad)], [0, h + pad], [-w * 0.4, 0], [w * 0.4, 0], [-w * 0.4, h + pad], [w * 0.4, -(h + pad)]];
      for (const [dx, dy] of tries) {
        const x = Math.min(c.width - w / 2 - pad, Math.max(w / 2 + pad, lx + dx));
        const y = Math.min(c.height - h / 2 - pad, Math.max(h / 2 + pad, ly + dy));
        const b = [x - w / 2 - pad, y - h / 2 - pad, x + w / 2 + pad, y + h / 2 + pad];
        if (!placed.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) { box = b; lx = x; ly = y; break; }
      }
      if (!box) continue;
      placed.push(box);
      seen.add(l.name);
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.strokeText(l.name, lx, ly);
      ctx.fillStyle = l.kind === 'pin' ? '#b71c1c' : '#2b3a2b';
      ctx.fillText(l.name, lx, ly);
    }
    for (const m of this.world.features.markers || []) drawPin(ctx, (m.x - minX) * s, (m.z - minZ) * s, 9 * dpr, m.color, 0);
    this.drawLayers(ctx, { big: true, scale: s, dpr, radius: Infinity, at: (px, pz) => [(px - minX) * s, (pz - minZ) * s], upright: () => {} });
    const { x, z, facing } = this.lastPlayer;
    ctx.save();
    ctx.translate((x - minX) * s, (z - minZ) * s);
    ctx.rotate(-facing);
    drawArrow(ctx, 11 * dpr);
    ctx.restore();
  }
}

/** Map pin with its point at (x, y); upright on screen whatever the map's rotation. */
function drawPin(ctx, x, y, r, color, rot) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-rot);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-r * 0.25, -r * 0.7, -r, -r * 1.1, -r, -r * 1.7);
  ctx.arc(0, -r * 1.7, r, Math.PI, 0);
  ctx.bezierCurveTo(r, -r * 1.1, r * 0.25, -r * 0.7, 0, 0);
  ctx.fillStyle = color;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.5, r * 0.22);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -r * 1.7, r * 0.38, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
}

function drawArrow(ctx, r) {
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(r * 0.7, r * 0.75);
  ctx.lineTo(0, r * 0.35);
  ctx.lineTo(-r * 0.7, r * 0.75);
  ctx.closePath();
  ctx.fillStyle = '#1e88e5';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
}
