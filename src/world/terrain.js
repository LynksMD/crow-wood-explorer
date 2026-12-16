import * as THREE from 'three';

/**
 * Local ground shaping on an otherwise flat map: grassy play mounds and dips, from
 * location.config.json → extras of type "ground_shape" ({ lat, lon, radius, height }, height < 0
 * for a dip). Each shape is a smooth cosine bump; the ground plane is cut away under it
 * (see ground.js) and replaced by a small displaced patch, and the player, NPCs and grass
 * blades follow heightAt().
 */
export class Terrain {
  constructor(shapes = []) {
    this.shapes = shapes.filter((s) => s.radius > 0.5 && s.height).slice(0, 8);
    this.platforms = []; // flat raised areas you can step up onto (e.g. the pavilion terrace)
    this.bumps = []; // low drive-over humps in the road (speed humps, raised tables): not kerbs to cars
  }

  /** A raised area: ring of [x, z] and its top height (a number, or (x, z) => y for a ramp). The mesh is drawn by whoever adds it. */
  addPlatform(ring, h) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    this.platforms.push({ ring, h, minX, maxX, minZ, maxZ });
  }

  /** A low hump that cars drive over (vehicles treat `platforms` as kerbs, so these are kept apart). h: (x, z) => y. */
  addBump(ring, h) {
    this.addPlatform(ring, h);
    this.bumps.push(this.platforms.pop());
  }

  heightAt(x, z) {
    for (const p of this.platforms) {
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      let inside = false;
      for (let i = 0, j = p.ring.length - 1; i < p.ring.length; j = i++) {
        const [xi, zi] = p.ring[i], [xj, zj] = p.ring[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return typeof p.h === 'function' ? p.h(x, z) : p.h;
    }
    for (const p of this.bumps) {
      if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) continue;
      let inside = false;
      for (let i = 0, j = p.ring.length - 1; i < p.ring.length; j = i++) {
        const [xi, zi] = p.ring[i], [xj, zj] = p.ring[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
      }
      if (inside) return p.h(x, z);
    }
    let y = 0;
    for (const s of this.shapes) {
      const d = Math.hypot(x - s.x, z - s.z) / s.radius;
      if (d < 1) y += s.height * 0.5 * (1 + Math.cos(Math.PI * d));
    }
    return y;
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
