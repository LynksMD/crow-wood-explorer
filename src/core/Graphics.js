import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, HueSaturationEffect, BrightnessContrastEffect, SMAAEffect, SMAAPreset,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { ShadowCache } from './ShadowCache.js';

/**
 * Renderer + post-processing (ambient occlusion, bloom, filmic tone mapping, colour grade)
 * with three quality levels. Quality starts from a saved choice or a guess from the
 * device, and steps down automatically if the frame rate is poor.
 */
export const QUALITY = {
  high: { label: 'High', pixelRatio: 1.75, shadow: 4096, shadowRange: 80, ao: true, aoHalf: false, aoMode: 'Medium', msaa: 4, grass: 34, treeNear: 180, bloom: true, propDistance: 1 },
  medium: { label: 'Medium', pixelRatio: 1.25, shadow: 2048, shadowRange: 65, ao: true, aoHalf: true, aoMode: 'Low', msaa: 0, grass: 22, treeNear: 120, bloom: true, propDistance: 0.8 },
  low: { label: 'Low', pixelRatio: 1, shadow: 1024, shadowRange: 50, ao: false, aoHalf: true, msaa: 0, grass: 0, treeNear: 70, bloom: false, propDistance: 0.6 },
};
const ORDER = ['low', 'medium', 'high'];
const STORAGE_KEY = 'explorer.quality';

export class Graphics {
  constructor(container) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
    const r = this.renderer;
    r.setSize(window.innerWidth, window.innerHeight);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping; // done in post
    container.appendChild(r.domElement);
    this.listeners = [];

    let saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* private mode */ }
    this.userChoseQuality = !!(saved && QUALITY[saved]);
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && window.innerWidth < 1100);
    this.level = this.userChoseQuality ? saved : isMobile ? 'low' : 'high';
    this.fpsSamples = [];
    this.autoWindowEnds = performance.now() + 25000;
  }

  get q() {
    return QUALITY[this.level];
  }

  /** Builds the post-processing chain once the scene and camera exist. */
  init(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    const r = this.renderer;
    try {
      this.composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: this.q.msaa });
      this.composer.addPass(new RenderPass(scene, camera));
      this.ao = new N8AOPostPass(scene, camera, window.innerWidth, window.innerHeight);
      Object.assign(this.ao.configuration, {
        aoRadius: 1.8, distanceFalloff: 0.7, intensity: 2.4, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 10,
        gammaCorrection: false, color: new THREE.Color(0.05, 0.06, 0.08),
      });
      this.composer.addPass(this.ao);
      // Two versions of the colour pass, so turning bloom off actually skips its blur passes
      // (hiding it with opacity 0 still paid for them every frame).
      const grading = () => [
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
        new HueSaturationEffect({ saturation: 0.05 }),
        new BrightnessContrastEffect({ brightness: -0.02, contrast: 0.14 }),
        new VignetteEffect({ darkness: 0.38, offset: 0.32 }),
      ];
      this.bloom = new BloomEffect({ intensity: 0.07, luminanceThreshold: 0.95, luminanceSmoothing: 0.2, mipmapBlur: true });
      this.bloomPass = new EffectPass(camera, this.bloom, ...grading());
      this.plainPass = new EffectPass(camera, ...grading());
      this.mainPass = this.q.bloom ? this.bloomPass : this.plainPass;
      this.composer.addPass(this.mainPass);
      this.smaaPass = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }));
      this.composer.addPass(this.smaaPass);
    } catch (err) {
      console.warn('[graphics] Post-processing unavailable, falling back to basic rendering.', err);
      this.composer = null;
      r.toneMapping = THREE.ACESFilmicToneMapping;
    }
    // Static shadows are re-used while the sun's shadow camera stays put (see ShadowCache.js).
    // ?shadowcache=0 turns it off for comparisons.
    let sun = null;
    scene.traverse((o) => { if (!sun && o.isDirectionalLight && o.castShadow) sun = o; });
    if (sun && new URLSearchParams(location.search).get('shadowcache') !== '0') this.shadowCache = new ShadowCache(r, sun);
    this.apply();
    window.addEventListener('resize', () => this.resize());
  }

  /**
   * Compiles every shader the world needs and uploads all geometry and textures before play,
   * so walking somewhere new for the first time doesn't freeze the game for a second or two.
   *
   * Everything is made visible and un-culled for one hidden frame (restored afterwards):
   * that also builds the shadow-map depth shaders and the post-processing passes, which
   * renderer.compile() alone doesn't. Shaders are compiled against the post-processing
   * buffer the scene really renders into; compiling for the screen produced versions
   * (other colour space / tone mapping) that were never used.
   */
  async warmUp() {
    const r = this.renderer, scene = this.scene, camera = this.camera;
    const saved = [];
    scene.traverse((o) => { saved.push(o, o.visible, o.frustumCulled); o.visible = true; o.frustumCulled = false; });
    try {
      const prev = r.getRenderTarget();
      if (this.composer) r.setRenderTarget(this.composer.inputBuffer);
      await r.compileAsync(scene, camera); // parallel compile where the browser supports it
      r.setRenderTarget(prev);
      this.render(0);
    } catch (err) {
      console.warn('[graphics] warm-up skipped', err);
    } finally {
      for (let i = 0; i < saved.length; i += 3) { saved[i].visible = saved[i + 1]; saved[i].frustumCulled = saved[i + 2]; }
      this.shadowCache?.invalidate();
    }
  }

  apply() {
    const q = this.q;
    const r = this.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    if (this.composer) {
      this.composer.multisampling = q.msaa;
      this.ao.enabled = q.ao;
      this.ao.configuration.halfRes = q.aoHalf;
      this.ao.setQualityMode?.(q.aoMode || 'Low');
      // SMAA replaces MSAA on lower settings; whichever pass is last must draw to the screen
      const want = q.bloom ? this.bloomPass : this.plainPass;
      if (want !== this.mainPass) {
        const at = this.composer.passes.indexOf(this.mainPass);
        this.composer.removePass(this.mainPass);
        this.composer.addPass(want, at);
        this.mainPass = want;
      }
      this.smaaPass.enabled = q.msaa === 0;
      this.mainPass.renderToScreen = !this.smaaPass.enabled;
      this.smaaPass.renderToScreen = this.smaaPass.enabled;
    }
    this.resize();
    for (const fn of this.listeners) fn(q, this.level);
  }

  onChange(fn) {
    this.listeners.push(fn);
    fn(this.q, this.level);
  }

  setLevel(level, { user = false } = {}) {
    if (!QUALITY[level] || level === this.level) return;
    this.level = level;
    if (user) {
      this.userChoseQuality = true;
      try { localStorage.setItem(STORAGE_KEY, level); } catch { /* ignore */ }
    }
    this.apply();
  }

  cycle() {
    const next = ORDER[(ORDER.indexOf(this.level) + 1) % ORDER.length];
    this.setLevel(next, { user: true });
    return QUALITY[next].label;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Returns a message if quality was lowered automatically. */
  trackPerformance(dt) {
    if (this.userChoseQuality || performance.now() > this.autoWindowEnds || this.level === 'low') return null;
    this.fpsSamples.push(dt);
    if (this.fpsSamples.length < 120) return null;
    const avg = this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length;
    this.fpsSamples.length = 0;
    if (1 / avg < 40) {
      const lower = ORDER[ORDER.indexOf(this.level) - 1];
      this.setLevel(lower);
      return `Graphics set to ${QUALITY[lower].label} for smoother movement (press G to change)`;
    }
    return null;
  }

  render(dt) {
    const info = this.renderer.info;
    info.autoReset = false; // count every pass (shadow map, scene, post) for the stats overlay
    info.reset();
    this.shadowCache?.beginFrame();
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.lastFrame = { calls: info.render.calls, triangles: info.render.triangles };
  }

  /** Numbers for the performance overlay. */
  stats() {
    const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2());
    return {
      ...this.lastFrame,
      quality: this.q.label,
      width: size.x, height: size.y, pixelRatio: r.getPixelRatio(),
      geometries: r.info.memory.geometries, textures: r.info.memory.textures, programs: r.info.programs?.length ?? 0,
    };
  }
}
