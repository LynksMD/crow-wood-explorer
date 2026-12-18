import * as THREE from 'three';

/**
 * The shape of the ground.
 *
 * The real terrain comes from the Environment Agency's LiDAR DTM (public/data/terrain.bin, made by
 * tools/lidar/terrain.py; see docs/lidar.md): heights on a 2 m grid over the whole map, relative
 * to the ground at the spawn point (the park's plateau by the pavilion is y = 0). ground(x, z)
 * interpolates it exactly as the ground mesh is triangulated (ground.js), so feet, wheels and
 * the draped roads and paths (drape.js) all sit on the surface that's drawn.
 *
 * Without the file (tests, or an old checkout) the map is flat, with optional grassy mounds and
 * dips from location.config.json → extras of type "ground_shape" ({ lat, lon, radius, height },
 * height < 0 for a dip): smooth cosine bumps; the ground plane is cut away under each (see
 * ground.js) and replaced by a small displaced patch. With the DTM they're ignored: it has the
 * real mounds.
 *
 * On top of the ground there are platforms (the pavilion terrace, skate ramps) and road humps.
 * The player, NPCs, vehicles, the ball and grass blades all follow heightAt().
 */

/** Started at page load (World.js is imported by main.js) so it downloads beside the map. */
export const terrainReady = typeof window === 'undefined' || typeof fetch === 'undefined' || typeof DecompressionStream === 'undefined'
  ? Promise.resolve(null)
  : fetch(`${import.meta.env?.BASE_URL ?? '/'}data/terrain.bin`)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => (buf ? decodeTerrain(buf) : null))
    .catch((e) => { console.warn('[terrain] no ground heights, the map is flat', e); return null; });

/** Gunzips and parses terrain.bin (layout in tools/lidar/terrain.py). */
export async function decodeTerrain(buf) {
  const raw = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return parseTerrain(raw);
}

export function parseTerrain(raw) {
  const dv = new DataView(raw);
  if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'CWT1') throw new Error('not a terrain file');
  const n = dv.getInt32(4, true), step = dv.getFloat32(8, true), minX = dv.getFloat32(12, true), minZ = dv.getFloat32(16, true), datum = dv.getFloat32(20, true);
  const h = new Float32Array(n * n);
  for (let j = 0, o = 24; j < n; j++) {
    let acc = 0;
    for (let i = 0; i < n; i++, o += 2) { acc += dv.getInt16(o, true); h[j * n + i] = acc / 100; }
  }
  return { n, step, minX, minZ, datum, h };
}

function inRing(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export class Terrain {
  constructor(shapes = [], grid = null) {
    this.grid = grid;
    // the DTM has the real mounds and dips, so the hand-made ones are only for a flat map
    this.shapes = grid ? [] : shapes.filter((s) => s.radius > 0.5 && s.height).slice(0, 8);
    this.platforms = []; // flat raised areas you can step up onto (e.g. the pavilion terrace)
    this.bumps = []; // low drive-over humps in the road (speed humps, raised tables): not kerbs to cars
    this.decks = []; // bridges: a level over the ground (the DTM has the cutting under them)
  }

  /** Switches to the real ground (from terrainReady); the hand-made mounds and dips go. */
  setGrid(grid) {
    if (!grid) return;
    this.grid = grid;
    this.shapes = [];
  }

  /**
   * The bare ground at (x, z): the DTM, interpolated over the same triangles as the ground mesh
   * (each grid cell split along its (i, j)–(i+1, j+1) diagonal). Outside the grid it holds the edge.
   */
  ground(x, z) {
    const g = this.grid;
    if (!g) return 0;
    const n = g.n, last = n - 1;
    let fx = (x - g.minX) / g.step, fz = (z - g.minZ) / g.step;
    fx = fx < 0 ? 0 : fx > last ? last : fx;
    fz = fz < 0 ? 0 : fz > last ? last : fz;
    let i = Math.floor(fx), j = Math.floor(fz);
    if (i === last) i = last - 1;
    if (j === last) j = last - 1;
    const tx = fx - i, tz = fz - j, h = g.h, k = j * n + i;
    const h00 = h[k], h11 = h[k + n + 1];
    return tx >= tz ? h00 + tx * (h[k + 1] - h00) + tz * (h11 - h[k + 1]) : h00 + tz * (h[k + n] - h00) + tx * (h11 - h[k + n]);
  }

  /**
   * A raised area: ring of [x, z] and its top height (a number, or (x, z) => y for a ramp), above
   * the ground at `anchor` ({ x, z }: a rigid structure such as the pavilion terrace, which is
   * lifted as one piece) or, without one, above the ground under each point. The mesh is drawn by
   * whoever adds it.
   */
  addPlatform(ring, h, anchor = null) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    this.platforms.push({ ring, h, anchor, minX, maxX, minZ, maxZ });
  }

  /** A low hump that cars drive over (vehicles treat `platforms` as kerbs, so these are kept apart). h: (x, z) => y above the ground. */
  addBump(ring, h) {
    this.addPlatform(ring, h);
    this.bumps.push(this.platforms.pop());
  }

  /**
   * A bridge deck over the ground: ring of [x, z] and at(x, z, terrain) → its surface height.
   * heightAt() returns the deck to anything at or above it (or when no height is given), and
   * the ground below to anything well under it (traffic in the cutting).
   */
  addDeck(ring, at) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    this.decks.push({ ring, at, minX, maxX, minZ, maxZ });
  }

  /** Where a platform's heights are measured from at (x, z). */
  platformBase(p, x, z) {
    if (!p.anchor) return this.ground(x, z);
    if (p.base === undefined) p.base = this.ground(p.anchor.x, p.anchor.z);
    return p.base;
  }

  /** The surface at (x, z); `y` (where the asker is now) picks the deck or the ground under a bridge. */
  heightAt(x, z, y) {
    if (this.grid) {
      for (const d of this.decks) {
        if (x < d.minX || x > d.maxX || z < d.minZ || z > d.maxZ || !inRing(d.ring, x, z)) continue;
        const top = d.at(x, z, this) + 0.02;
        if (y === undefined || y > top - 1.5) return top;
      }
    }
    for (const p of this.platforms) {
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      let inside = false;
      for (let i = 0, j = p.ring.length - 1; i < p.ring.length; j = i++) {
        const [xi, zi] = p.ring[i], [xj, zj] = p.ring[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return this.platformBase(p, x, z) + (typeof p.h === 'function' ? p.h(x, z) : p.h);
    }
    for (const p of this.bumps) {
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      let inside = false;
      for (let i = 0, j = p.ring.length - 1; i < p.ring.length; j = i++) {
        const [xi, zi] = p.ring[i], [xj, zj] = p.ring[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return this.ground(x, z) + p.h(x, z);
    }
    let h = this.ground(x, z);
    for (const s of this.shapes) {
      const d = Math.hypot(x - s.x, z - s.z) / s.radius;
      if (d < 1) h += s.height * 0.5 * (1 + Math.cos(Math.PI * d));
    }
    return h;
  }

  /** Displaced polar-grid patches covering every shape, with uvs matching the ground plane. */
  patchGeometry(mapMin, mapSize, rings = 18, segs = 56) {
    if (!this.shapes.length) return null;
    const pos = [], uv = [], idx = [];
    for (const s of this.shapes) {
      const base = pos.length / 3;
      for (let r = 0; r <= rings; r++) {
        const rr = (r / rings) * s.radius;
        const n = r === 0 ? 1 : segs;
        for (let k = 0; k < n; k++) {
          const a = (k / segs) * Math.PI * 2, x = s.x + Math.cos(a) * rr, z = s.z + Math.sin(a) * rr;
          pos.push(x, this.heightAt(x, z) + 0.002, z);
          uv.push((x - mapMin.x) / mapSize, 1 - (z - mapMin.z) / mapSize);
        }
      }
      const at = (r, k) => (r === 0 ? base : base + 1 + (r - 1) * segs + (k % segs));
      for (let k = 0; k < segs; k++) idx.push(at(0, 0), at(1, k + 1), at(1, k));
      for (let r = 1; r < rings; r++) {
        for (let k = 0; k < segs; k++) {
          const a = at(r, k), b = at(r, k + 1), c = at(r + 1, k), d = at(r + 1, k + 1);
          idx.push(a, b, d, a, d, c);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  /** vec4(x, z, radius, 1) per shape for the ground shader's cut-out. */
  uniformArray() {
    const out = [];
    for (let i = 0; i < 8; i++) {
      const s = this.shapes[i];
      out.push(s ? new THREE.Vector4(s.x, s.z, s.radius, 1) : new THREE.Vector4(0, 0, 0, 0));
    }
    return out;
  }
}
