import * as THREE from 'three';

/**
 * Re-uses the sun's shadow map for everything that isn't moving.
 *
 * three.js redraws every shadow caster in range into the shadow map on every render. Most of
 * them (houses, walls, trees, street furniture) never move, so while the shadow camera stays
 * put (the player is standing, talking, playing Once Bounce, or the menu is open), their part
 * of the map is identical from one frame to the next. This keeps a copy of the static part
 * and, each frame, copies it back and draws only the casters that are moving (characters,
 * the ball, swinging gates) on top. The result is pixel-identical to a full redraw.
 *
 * - Per-object tracking lives on the object (`__sc`, `__scDyn`).
 * - Moving objects are found automatically: any caster whose world matrix, or for an instanced
 *   mesh whose instances or instance count, changed in the last second counts as dynamic, so
 *   nothing has to be tagged.
 * - The cache is rebuilt whenever the shadow camera moves or when the static set changes in any way
 *   (an object shown/hidden by distance culling, a tree swapping detail level, an instanced
 *   mesh being rewritten, a quality change).
 * - three.js also redraws the shadow map on every extra `renderer.render` call in a frame
 *   (N8AO's transparency pass makes two); only the first call per frame draws it.
 * - Only the parts of the map the moving casters drew into last frame are copied back (their
 *   bounds projected into the map, a few small rectangles), not the whole map: a full copy of
 *   a 4096² depth map is ~128 MB of memory traffic, about 1.3 ms a frame on an M4 Air. If the
 *   rectangles would cover most of the map, or a caster has no usable bounds, it copies it all.
 */
const STILL_FRAMES = 60; // a caster that moved within this many frames is treated as dynamic
const MAX_RECTS = 128;
const PAD = 3; // texels around each rectangle (rasterisation rounding)
const BONE_PAD = 0.6; // metres around a skinned mesh's bones (skin, hair, clothes)
// Crowd shadows use three.js' plain depth material, so their vertex-shader limb motion is not
// present in the shadow pass. The instance matrices still give the exact rest-pose bounds.
const INSTANCE_RADIUS_SCALE = 1;

const _s = new THREE.Sphere();
const _m = new THREE.Matrix4();

export class ShadowCache {
  constructor(renderer, light) {
    this.renderer = renderer;
    this.light = light;
    this.shadowMap = renderer.shadowMap;
    this.original = this.shadowMap.render;
    this.shadowMap.render = (lights, scene, camera) => this.render(lights, scene, camera);
    this.enabled = true;
    this.frame = 0;
    this.drawnFrame = -1;
    this.lightSig = new Float64Array(16 + 16 + 16 + 3);
    this.staticHash = 0;
    this.valid = false;
    this.cache = null;
    this.dynamic = [];
    this.statics = [];
    this.noop = () => {};
    this.stats = { full: 0, rebuild: 0, cached: 0, skipped: 0, partial: 0 };
    // texel rectangles the moving casters drew into last frame: [x0, y0, x1, y1] each
    this.dirty = { n: 0, full: true, r: new Int32Array(MAX_RECTS * 4) };
    this.cur = { n: 0, full: false, r: new Int32Array(MAX_RECTS * 4) };
    this.region = new THREE.Box2();
    // The moving casters are drawn from a stand-in root that holds only them, so three.js
    // doesn't walk the whole scene (1,600 objects) to find the dozen that move.
    this.dynRoot = { visible: true, layers: new THREE.Layers(), children: [], isObject3D: false, traverse(fn) { for (const c of this.children) c.traverse(fn); } };
    // three.js draws every plain caster with one shared depth material, so skinned, instanced and
    // plain casters in a row each switch its program (a cache lookup of ~30 µs). Skinned and
    // instanced casters without alpha get their own depth material instead (see depthFor).
    this.depthSkinned = new THREE.MeshDepthMaterial();
    this.depthInstanced = new THREE.MeshDepthMaterial();
    this.depthInstancedColor = new THREE.MeshDepthMaterial(); // (instance colours are part of the program too)
    this.dstPos = new THREE.Vector2();
  }

  /** Call once per frame before rendering. */
  beginFrame() {
    this.frame++;
  }

  invalidate() {
    this.valid = false;
  }

  dispose() {
    this.shadowMap.render = this.original;
    this.cache?.dispose();
    this.cache = null;
  }

  render(lights, scene, camera) {
    const sm = this.shadowMap;
    if (!this.enabled || lights.length !== 1 || lights[0] !== this.light || sm.enabled === false) {
      // The un-cached path may overwrite the map without keeping our saved copy in sync, but
      // only if it draws this light's map. three.js calls this on every renderer.render(), so
      // each post-processing pass arrives here with no lights: invalidating on those threw the
      // cache away every frame (rebuilt 100% of frames, re-used 0%).
      if (lights.includes(this.light)) {
        this.valid = false;
        this.dirty.full = true;
      }
      return this.original.call(sm, lights, scene, camera);
    }
    if (sm.autoUpdate === false && sm.needsUpdate === false) return;
    // only the first render call of a frame draws the shadow map
    if (this.drawnFrame === this.frame) { this.stats.skipped++; return; }
    this.drawnFrame = this.frame;

    const lightMoved = this.updateLightSig();
    const staticHash = this.scan(scene, camera);
    const shadow = this.light.shadow;
    if (lightMoved) {
      // Rebuild the static cache at the new shadow-camera position in this same call.
      this.valid = false;
      this.stats.full++;
      this.dirty.full = true;
    }
    if (!shadow.map) {
      // First shadow render creates the map; it will be split into static/dynamic next frame.
      this.valid = false;
      if (!lightMoved) this.stats.full++;
      this.dirty.full = true;
      return this.original.call(sm, lights, scene, camera);
    }
    const r = this.renderer;
    const map = shadow.map;
    // the depth copies below change the bound framebuffer; put back whatever three.js had
    const target = r.getRenderTarget(), face = r.getActiveCubeFace(), level = r.getActiveMipmapLevel();
    if (!this.cache || this.cache.width !== map.width || this.cache.height !== map.height) {
      this.cache?.dispose();
      this.cache = new THREE.WebGLRenderTarget(map.width, map.height, { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: true, generateMipmaps: false });
      this.cache.depthTexture = new THREE.DepthTexture(map.width, map.height, THREE.UnsignedIntType);
      this.cache.depthTexture.format = THREE.DepthFormat;
      this.valid = false;
    }
    if (!this.valid || staticHash !== this.staticHash || this.cacheMap !== map) {
      // static part only, then keep a copy
      this.setCast(this.dynamic, false);
      try { this.original.call(sm, lights, scene, camera); } finally { this.setCast(this.dynamic, true); }
      r.setRenderTarget(this.cache); // makes sure the copy target exists on the GPU
      r.copyTextureToTexture(map.depthTexture, this.cache.depthTexture);
      this.valid = true;
      this.staticHash = staticHash;
      this.cacheMap = map;
      this.stats.rebuild++;
    } else {
      const d = this.dirty;
      if (d.full) r.copyTextureToTexture(this.cache.depthTexture, map.depthTexture);
      else {
        // put back only where last frame's moving casters drew
        const box = this.region, pos = this.dstPos, a = d.r;
        for (let i = 0; i < d.n; i++) {
          const k = i * 4;
          box.min.set(a[k], a[k + 1]); box.max.set(a[k + 2], a[k + 3]);
          pos.set(a[k], a[k + 1]);
          r.copyTextureToTexture(this.cache.depthTexture, map.depthTexture, box, pos);
        }
        this.stats.partial++;
      }
      this.stats.cached++;
    }
    r.setRenderTarget(target, face, level);
    this.markDirty(map.width, map.height);
    if (!this.dynamic.length) return;
    // moving casters on top of the static map, without clearing it
    const roots = this.dynRoot.children;
    roots.length = 0;
    for (let i = 0; i < this.dynamic.length; i++) {
      const o = this.dynamic[i];
      let nested = false; // under another moving caster, which draws it already
      for (let p = o.parent; p; p = p.parent) if (p.__scDyn === this.frame) { nested = true; break; }
      if (!nested) roots.push(o);
    }
    const clear = r.clear;
    r.clear = this.noop;
    try {
      this.original.call(sm, lights, this.dynRoot, camera);
    } finally {
      r.clear = clear;
      roots.length = 0;
    }
  }

  /**
   * Where this frame's moving casters land in the map, as merged texel rectangles; becomes
   * the region to restore next frame. Uses the shadow matrix from the last shadow render,
   * which is current: this only runs when the light hasn't moved.
   */
  markDirty(W, H) {
    const cur = this.cur, dyn = this.dynamic;
    cur.n = 0; cur.full = false;
    const S = this.light.shadow.matrix.elements; // world → [0,1] map coordinates
    const ax = Math.abs(S[0]) * W, ay = Math.abs(S[4]) * W, az = Math.abs(S[8]) * W;
    const bx = Math.abs(S[1]) * H, by = Math.abs(S[5]) * H, bz = Math.abs(S[9]) * H;
    // a world-space box (centre, half extents) → a texel rectangle
    const add = (x, y, z, hx, hy, hz) => {
      if (cur.full) return;
      const u = (S[0] * x + S[4] * y + S[8] * z + S[12]) * W, v = (S[1] * x + S[5] * y + S[9] * z + S[13]) * H;
      const hu = ax * hx + ay * hy + az * hz + PAD, hv = bx * hx + by * hy + bz * hz + PAD;
      if (!(Number.isFinite(u) && Number.isFinite(v) && Number.isFinite(hu) && Number.isFinite(hv))) { cur.full = true; return; }
      let x0 = Math.max(0, Math.floor(u - hu)), y0 = Math.max(0, Math.floor(v - hv));
      let x1 = Math.min(W, Math.ceil(u + hu)), y1 = Math.min(H, Math.ceil(v + hv));
      if (x1 <= x0 || y1 <= y0) return; // outside the map
      const a = cur.r;
      for (let i = 0; i < cur.n; i++) {
        const k = i * 4;
        if (x0 <= a[k + 2] + 16 && x1 >= a[k] - 16 && y0 <= a[k + 3] + 16 && y1 >= a[k + 1] - 16) {
          if (x0 < a[k]) a[k] = x0; if (y0 < a[k + 1]) a[k + 1] = y0;
          if (x1 > a[k + 2]) a[k + 2] = x1; if (y1 > a[k + 3]) a[k + 3] = y1;
          return;
        }
      }
      if (cur.n === MAX_RECTS) { cur.full = true; return; }
      const k = cur.n++ * 4;
      a[k] = x0; a[k + 1] = y0; a[k + 2] = x1; a[k + 3] = y1;
    };
    for (let i = 0; i < dyn.length && !cur.full; i++) {
      const o = dyn[i];
      if (o.isSkinnedMesh && o.skeleton) {
        // the bind-pose bounds don't follow the animation; the bones do
        const bones = o.skeleton.bones;
        if (!bones.length) { cur.full = true; break; }
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let j = 0; j < bones.length; j++) {
          const e = bones[j].matrixWorld.elements;
          if (e[12] < x0) x0 = e[12]; if (e[12] > x1) x1 = e[12];
          if (e[13] < y0) y0 = e[13]; if (e[13] > y1) y1 = e[13];
          if (e[14] < z0) z0 = e[14]; if (e[14] > z1) z1 = e[14];
        }
        add((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, (x1 - x0) / 2 + BONE_PAD, (y1 - y0) / 2 + BONE_PAD, (z1 - z0) / 2 + BONE_PAD);
        continue;
      }
      const g = o.geometry, pa = g?.attributes?.position;
      if (!pa) { cur.full = true; break; }
      if (!g.boundingSphere || g.userData.__bsVersion !== pa.version) { g.computeBoundingSphere(); g.userData.__bsVersion = pa.version; }
      if (o.isInstancedMesh) {
        // one sphere per instance: crowds rewrite their instances every frame
        const im = o.instanceMatrix.array, gs = g.boundingSphere, n = Math.min(o.count, im.length / 16);
        if (n > 512) { cur.full = true; break; }
        for (let j = 0; j < n && !cur.full; j++) {
          const k = j * 16;
          // Unused crowd and vehicle slots have zero-scale matrices and cast no shadow.
          if (Math.hypot(im[k], im[k + 1], im[k + 2]) === 0
            || Math.hypot(im[k + 4], im[k + 5], im[k + 6]) === 0
            || Math.hypot(im[k + 8], im[k + 9], im[k + 10]) === 0) continue;
          _m.fromArray(im, k).premultiply(o.matrixWorld);
          _s.copy(gs).applyMatrix4(_m);
          const rad = _s.radius * INSTANCE_RADIUS_SCALE;
          add(_s.center.x, _s.center.y, _s.center.z, rad, rad, rad);
        }
        continue;
      }
      _s.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
      add(_s.center.x, _s.center.y, _s.center.z, _s.radius, _s.radius, _s.radius);
    }
    // mostly covered anyway: one full copy is cheaper than many blits
    if (!cur.full) {
      let area = 0;
      for (let i = 0; i < cur.n; i++) { const k = i * 4; area += (cur.r[k + 2] - cur.r[k]) * (cur.r[k + 3] - cur.r[k + 1]); }
      if (area > W * H * 0.5) cur.full = true;
    }
    // swap: this frame's rectangles are next frame's restore region
    const t = this.dirty; this.dirty = cur; this.cur = t;
  }

  /** Gives a skinned or instanced caster its own depth material (see the constructor). */
  depthFor(o) {
    if (o.customDepthMaterial || !(o.isSkinnedMesh || o.isInstancedMesh) || o.isBatchedMesh) return;
    const m = o.material;
    if (!m || Array.isArray(m)) return;
    // three's own alpha-tested / displaced variants stay as they are
    if ((m.map || m.alphaMap) && (m.alphaTest > 0 || m.alphaToCoverage) || (m.displacementMap && m.displacementScale !== 0) || m.clippingPlanes?.length) return;
    if (o.morphTargetInfluences) return;
    o.customDepthMaterial = o.isSkinnedMesh ? this.depthSkinned : o.instanceColor ? this.depthInstancedColor : this.depthInstanced;
  }

  setCast(list, on) {
    for (let i = 0; i < list.length; i++) list[i].castShadow = on;
  }

  /** True if the shadow camera or map changed since the last frame. */
  updateLightSig() {
    const L = this.light, s = L.shadow, sig = this.lightSig;
    L.updateMatrixWorld();
    L.target.updateMatrixWorld();
    let changed = false, k = 0;
    const put = (v) => { if (sig[k] !== v) { sig[k] = v; changed = true; } k++; };
    for (const e of L.matrixWorld.elements) put(e);
    for (const e of L.target.matrixWorld.elements) put(e);
    for (const e of s.camera.projectionMatrix.elements) put(e);
    put(s.mapSize.x); put(s.mapSize.y); put(s.map ? s.map.texture.id : -1);
    return changed;
  }

  /**
   * Splits the visible shadow casters into moving and static ones and returns a hash of
   * the static set (which objects, their geometry, instance count/data and material).
   */
  scan(scene, camera) {
    const dyn = this.dynamic, sta = this.statics, frame = this.frame;
    dyn.length = 0;
    sta.length = 0;
    let h = 17;
    const mix = (v) => { h = (Math.imul(h, 31) + (v | 0)) | 0; };
    const layers = camera.layers;
    const visit = (o) => {
      if (o.visible === false) return;
      if (o.castShadow && (o.isMesh || o.isLine || o.isPoints) && o.layers.test(layers)) {
        const e = o.matrixWorld.elements;
        let t = o.__sc; // (a property, not a WeakMap: the lookup was most of this walk's cost)
        if (!t) { t = o.__sc = { m: new Float32Array(e), moved: -1e9, iv: -1, ic: -1 }; this.depthFor(o); }
        else {
          const m = t.m;
          for (let i = 0; i < 16; i++) if (m[i] !== Math.fround(e[i])) { m.set(e); t.moved = frame; break; }
        }
        // Instances that move inside a still mesh (the bobbing crows, a car's wheels) count as
        // moving too: otherwise their changing instance data rebuilt the static cache every frame.
        if (o.isInstancedMesh) {
          const v = o.instanceMatrix.version, n = o.count;
          if (v !== t.iv || n !== t.ic) { if (t.iv !== -1) t.moved = frame; t.iv = v; t.ic = n; }
        }
        if (frame - t.moved < STILL_FRAMES || o.isSkinnedMesh || o.userData.shadowDynamic) { dyn.push(o); o.__scDyn = frame; } // shadowDynamic: instanced crowds (src/game/life) rewrite their instances every frame
        else {
          sta.push(o);
          const g = o.geometry;
          mix(o.id); mix(g.id); mix(o.material?.id ?? 0); mix(g.drawRange.start); mix(g.drawRange.count === Infinity ? -1 : g.drawRange.count);
          if (g.index) mix(g.index.version);
          if (o.isInstancedMesh) { mix(o.count); mix(o.instanceMatrix.version); }
          if (o.morphTargetInfluences) for (const v of o.morphTargetInfluences) mix(v * 1e4);
        }
      }
      const c = o.children;
      for (let i = 0; i < c.length; i++) visit(c[i]);
    };
    visit(scene);
    return h;
  }
}
