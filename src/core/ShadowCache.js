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
 * - Moving objects are found automatically: any caster whose world matrix changed in the
 *   last second counts as dynamic, so nothing has to be tagged.
 * - The cache is rebuilt whenever the shadow camera moves (that frame is drawn the normal
 *   way, so walking costs no more than before), or when the static set changes in any way
 *   (an object shown/hidden by distance culling, a tree swapping detail level, an instanced
 *   mesh being rewritten, a quality change).
 * - three.js also redraws the shadow map on every extra `renderer.render` call in a frame
 *   (N8AO's transparency pass makes two); only the first call per frame draws it.
 */
const STILL_FRAMES = 60; // a caster that moved within this many frames is treated as dynamic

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
    this.track = new WeakMap(); // object → { m: Float32Array(16), moved: frame }
    this.lightSig = new Float64Array(16 + 16 + 16 + 3);
    this.staticHash = 0;
    this.valid = false;
    this.cache = null;
    this.dynamic = [];
    this.statics = [];
    this.noop = () => {};
    this.stats = { full: 0, rebuild: 0, cached: 0, skipped: 0 };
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
    if (!this.enabled || lights.length !== 1 || lights[0] !== this.light || sm.enabled === false) return this.original.call(sm, lights, scene, camera);
    if (sm.autoUpdate === false && sm.needsUpdate === false) return;
    // only the first render call of a frame draws the shadow map
    if (this.drawnFrame === this.frame) { this.stats.skipped++; return; }
    this.drawnFrame = this.frame;

    const lightMoved = this.updateLightSig();
    const staticHash = this.scan(scene, camera);
    const shadow = this.light.shadow;
    if (lightMoved || !shadow.map) {
      // shadow camera moved (walking): draw normally, cache later once it settles
      this.valid = false;
      this.staticHash = staticHash;
      this.stats.full++;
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
      r.copyTextureToTexture(this.cache.depthTexture, map.depthTexture);
      this.stats.cached++;
    }
    r.setRenderTarget(target, face, level);
    if (!this.dynamic.length) return;
    // moving casters on top of the static map, without clearing it
    this.setCast(this.statics, false);
    const clear = r.clear;
    r.clear = this.noop;
    try {
      this.original.call(sm, lights, scene, camera);
    } finally {
      r.clear = clear;
      this.setCast(this.statics, true);
    }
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
    const dyn = this.dynamic, sta = this.statics, track = this.track, frame = this.frame;
    dyn.length = 0;
    sta.length = 0;
    let h = 17;
    const mix = (v) => { h = (Math.imul(h, 31) + (v | 0)) | 0; };
    const layers = camera.layers;
    const visit = (o) => {
      if (o.visible === false) return;
      if (o.castShadow && (o.isMesh || o.isLine || o.isPoints) && o.layers.test(layers)) {
        const e = o.matrixWorld.elements;
        let t = track.get(o);
        if (!t) { t = { m: new Float32Array(e), moved: -1e9 }; track.set(o, t); }
        else {
          const m = t.m;
          for (let i = 0; i < 16; i++) if (m[i] !== Math.fround(e[i])) { m.set(e); t.moved = frame; break; }
        }
        if (frame - t.moved < STILL_FRAMES || o.isSkinnedMesh) dyn.push(o);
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
