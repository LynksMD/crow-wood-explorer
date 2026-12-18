import * as THREE from 'three';
import { TURF_TINT } from './palette.js';
import { FACE_VIEWER, WIND_GLSL } from './vegetation.js';
import { TURF_VARIATION } from './ground.js';

/**
 * Real grass blades around the player. Clumps sit on a fixed world grid (so they never
 * "swim" as you move), are placed only where the ground map says there's grass, take
 * their length and colour from it, sway in the wind, and fade out towards the edge of
 * the patch. The patch is rebuilt every few metres as the player walks.
 */
const SPACING = 0.45;

/**
 * One clump of blades. The far version uses the same first blades (so nothing jumps when a
 * clump switches), half as many, single-segment and a little wider: a quarter of the triangles.
 */
function clumpGeometry(BLADES = 14, seg = 2, widen = 1) {
  const pos = [], nor = [], uv = [];
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let b = 0; b < BLADES; b++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 0.24;
    const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
    const rot = rnd() * Math.PI;
    const w = (0.008 + rnd() * 0.009) * widen, h = 0.55 + rnd() * 0.45;
    const lean = (rnd() - 0.5) * 0.5;
    const cx = Math.cos(rot), cz = Math.sin(rot);
    const lx = -cz * lean, lz = cx * lean;
    // segments tapering to a point, bending with height
    const ring = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const ww = w * (1 - t * 0.92);
      const bend = t * t;
      ring.push([
        [bx - cx * ww + lx * bend, t * h, bz - cz * ww + lz * bend, 0, t],
        [bx + cx * ww + lx * bend, t * h, bz + cz * ww + lz * bend, 1, t],
      ]);
    }
    for (let i = 0; i < seg; i++) {
      const [a0, a1] = ring[i], [b0, b1] = ring[i + 1];
      for (const v of [a0, a1, b1, a0, b1, b0]) {
        pos.push(v[0], v[1], v[2]);
        nor.push(0, 1, 0);
        uv.push(v[3], v[4]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function hash(ix, iz, k) {
  let h = (ix * 374761393 + iz * 668265263 + k * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class GrassField {
  constructor({ sample, height = null, uniforms }) {
    this.sample = sample;
    this.height = height || (() => 0);
    this.radius = 0;
    this.max = 0;
    this.uniforms = { ...uniforms, uCentre: { value: new THREE.Vector3() }, uRadius: { value: 30 } };
    this.geometry = clumpGeometry();
    this.farGeometry = clumpGeometry(8, 1, 1.6);
    this.material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.85, color: new THREE.Color(...TURF_TINT) });
    const u = this.uniforms;
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime; uniform vec3 uCentre; uniform float uRadius; varying float vH; varying vec3 vTurf;\n${WIND_GLSL}\n${TURF_VARIATION}`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 ip = vec3(instanceMatrix[3]);
          float d = distance(ip.xz, uCentre.xz);
          float fade = smoothstep(uRadius, uRadius * 0.7, d);
          transformed.y *= fade;
          float ph = dot(ip.xz, vec2(0.31, 0.23));
          // the same travelling gusts as the trees (vegetation.js): waves visibly roll across the lawn
          float gust = windGust(ip.xz, uTime);
          float sway = (sin(uTime * 2.1 + ph) * 0.6 + sin(uTime * 3.7 + ph * 2.3) * 0.25) * (0.35 + gust);
          float k = uv.y * uv.y * 0.12;
          vec3 wl = windLocal();
          transformed.xz += wl.xz * k * (0.25 + 1.1 * gust);
          transformed.x += sway * k;
          transformed.z += sway * k * 0.5;
          vH = uv.y;
          vTurf = turfVariation(ip.xz);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vH; varying vec3 vTurf;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          // darker, bluer roots; sun-bleached tips
          diffuseColor.rgb *= mix(vec3(0.45, 0.5, 0.38), vec3(1.05, 1.04, 0.92), vH) * vTurf;`,
        )
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '') + FACE_VIEWER)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.06 * vH;');
    };
    this.material.customProgramCacheKey = () => 'grass-v4';
    this.mesh = null;
    this.last = null;
  }

  /** Sets the patch radius in metres (0 disables grass). Returns the mesh to add to the scene. */
  setRadius(radius, parent) {
    if (radius === this.radius && this.mesh) return;
    this.radius = radius;
    this.uniforms.uRadius.value = radius;
    for (const m of [this.mesh, this.farMesh]) {
      if (!m) continue;
      m.removeFromParent();
      m.dispose();
    }
    this.mesh = this.farMesh = null;
    if (!radius) return;
    this.max = Math.ceil((Math.PI * (radius + 5) ** 2) / (SPACING * SPACING));
    this.nearRadius = Math.min(18, radius * 0.55); // full-detail clumps close to the camera
    const make = (geo, name) => {
      const m = new THREE.InstancedMesh(geo, this.material, this.max);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
      m.count = 0;
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.castShadow = false;
      m.matrixAutoUpdate = false;
      m.name = name;
      m.userData.onTerrain = true; // the blades sample the ground height themselves (this.height)
      parent.add(m);
      return m;
    };
    this.mesh = make(this.geometry, 'grass');
    this.farMesh = make(this.farGeometry, 'grass-far');
    this.last = null;
  }

  /**
   * Per-cell ground lookups (surface sample + terrain height) are the slow part of a rebuild
   * and never change, so they're kept in a ring buffer the size of the patch: a rebuild after
   * walking 5 m only samples the cells that came into range. Same clumps as before.
   */
  cellCache(R) {
    const n = Math.ceil((2 * R) / SPACING) + 4;
    if (this.cache?.n === n) return this.cache;
    this.cache = { n, tag: new Int32Array(n * n * 2).fill(0x7fffffff), data: new Float64Array(n * n * 5) };
    return this.cache;
  }

  /** Writes [grass, y, r, g, b] for cell (i, j) into the cache (grass < 0: no clump here). */
  lookup(c, i, j, x, z) {
    const n = c.n;
    const k = (((i % n) + n) % n) * n + (((j % n) + n) % n);
    const d = k * 5;
    if (c.tag[k * 2] === i && c.tag[k * 2 + 1] === j) return d;
    c.tag[k * 2] = i; c.tag[k * 2 + 1] = j;
    const s = this.sample(x, z);
    if (!s || s.grass < 0.3 || s.hard > 0.35) { c.data[d] = -1; return d; }
    c.data[d] = s.grass;
    c.data[d + 1] = this.height(x, z);
    // ground colour (sRGB bytes) → roughly linear, brightened since blades catch more light
    c.data[d + 2] = Math.pow(s.color[0] / 255, 2.2) * 1.08;
    c.data[d + 3] = Math.pow(s.color[1] / 255, 2.2) * 1.02;
    c.data[d + 4] = Math.pow(s.color[2] / 255, 2.2) * 0.6;
    return d;
  }

  update(centre) {
    this.uniforms.uCentre.value.copy(centre);
    if (!this.mesh) return;
    if (this.last && Math.hypot(this.last.x - centre.x, this.last.z - centre.z) < 5) return;
    this.last = { x: centre.x, z: centre.z };
    const R = this.radius + 5; // a margin so the patch still covers the radius until the next rebuild
    const cache = this.cellCache(R), cd = cache.data;
    const N2 = (this.nearRadius + 2.5) ** 2; // + half the rebuild step, so the detailed ring stays around the camera
    const near = { mats: this.mesh.instanceMatrix.array, cols: this.mesh.instanceColor.array, n: 0 };
    const far = { mats: this.farMesh.instanceMatrix.array, cols: this.farMesh.instanceColor.array, n: 0 };
    const i0 = Math.floor((centre.x - R) / SPACING), i1 = Math.ceil((centre.x + R) / SPACING);
    const j0 = Math.floor((centre.z - R) / SPACING), j1 = Math.ceil((centre.z + R) / SPACING);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const x = (i + hash(i, j, 1)) * SPACING, z = (j + hash(i, j, 2)) * SPACING;
        const dx = x - centre.x, dz = z - centre.z;
        if (dx * dx + dz * dz > R * R) continue;
        const d = this.lookup(cache, i, j, x, z);
        const grass = cd[d];
        if (grass < 0) continue;
        const len = Math.max(0, (grass * 255 - 90) / 165); // grass length encoded in the mask
        if (hash(i, j, 3) > 0.5 + grass * 0.75) continue; // sparser where thinner
        const h = (0.03 + len * 0.3) * (0.7 + hash(i, j, 4) * 0.6); // mown lawns ~4–6 cm, rough grass longer
        const w = 0.85 + hash(i, j, 5) * 0.4;
        const a = hash(i, j, 6) * Math.PI * 2;
        const c = Math.cos(a) * w, sn = Math.sin(a) * w;
        const L = dx * dx + dz * dz < N2 ? near : far;
        if (L.n >= this.max) continue;
        const { mats, cols, n } = L;
        const o = n * 16;
        // rotation about Y, scale (w, h, w), translation
        mats[o] = c; mats[o + 1] = 0; mats[o + 2] = -sn; mats[o + 3] = 0;
        mats[o + 4] = 0; mats[o + 5] = h; mats[o + 6] = 0; mats[o + 7] = 0;
        mats[o + 8] = sn; mats[o + 9] = 0; mats[o + 10] = c; mats[o + 11] = 0;
        mats[o + 12] = x; mats[o + 13] = cd[d + 1]; mats[o + 14] = z; mats[o + 15] = 1;
        const tint = 0.85 + hash(i, j, 7) * 0.3;
        cols[n * 3] = cd[d + 2] * tint;
        cols[n * 3 + 1] = cd[d + 3] * tint;
        cols[n * 3 + 2] = cd[d + 4] * tint;
        L.n++;
      }
    }
    for (const [m, L] of [[this.mesh, near], [this.farMesh, far]]) {
      m.count = L.n;
      m.instanceMatrix.addUpdateRange(0, L.n * 16);
      m.instanceColor.addUpdateRange(0, L.n * 3);
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    }
  }
}
