import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, SMAAEffect, SMAAPreset,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { ShadowCache } from './ShadowCache.js';
import { patchN8AO, tagMaterials } from './aoIndirect.js';
import { CinematicGradeEffect } from './CinematicGrade.js';
import { FrameGovernor } from './frameGovernor.js';

/**
 * Renderer + post-processing (ambient occlusion, bloom, filmic tone mapping, colour grade)
 * with three quality levels. Quality starts from a saved choice or a guess from the
 * device. While playing, the render scale moves in small steps between `pixelRatio` and
 * `pixelRatio × minScale` to hold the frame rate (FrameGovernor); only if that isn't enough
 * does the level itself step down, once, and never over a level the player picked.
 *
 * High computes ambient occlusion at half resolution with depth-aware upsampling: at High's
 * render size (2520×1575 on a Retina laptop) the full-resolution AO was about half of the
 * frame, and the soft occlusion looks the same at half size (see docs/roadmap.md §6).
 *
 * High keeps 4× MSAA on purpose, although it's High's largest single cost: the scene render
 * takes ~28 ms with it and ~20 ms without at 2520×1575 on an M4 Air (fenced pass timing, park
 * view, Dec 2026). MSAA is what makes alpha-to-coverage work (World.setQuality turns it on for
 * leaves, railings, fences and nets only when msaa > 0). With SMAA instead, distant fences broke
 * into dashes, goal nets went moiré and gate railings striped, visibly, even in a still frame.
 * Don't swap it for SMAA without a replacement for those edges.
 */
export const QUALITY = {
  high: { label: 'High', pixelRatio: 1.75, minScale: 0.72, shadow: 4096, shadowRange: 80, ao: true, aoHalf: true, aoMode: 'Medium', msaa: 4, grass: 34, treeNear: 180, bloom: true, propDistance: 1 },
  medium: { label: 'Medium', pixelRatio: 1.25, minScale: 0.8, shadow: 2048, shadowRange: 65, ao: true, aoHalf: true, aoMode: 'Low', msaa: 0, grass: 22, treeNear: 120, bloom: true, propDistance: 0.8 },
  low: { label: 'Low', pixelRatio: 1, minScale: 0.75, shadow: 1024, shadowRange: 50, ao: false, aoHalf: true, msaa: 0, grass: 0, treeNear: 70, bloom: false, propDistance: 0.6 },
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
    // dynamic resolution (?drs=0 or localStorage explorer.drs = "0" turns it off, e.g. for benchmarks)
    let drs = null;
    try { drs = localStorage.getItem('explorer.drs'); } catch { /* private mode */ }
    this.drsEnabled = new URLSearchParams(location.search).get('drs') !== '0' && drs !== '0';
    this.governor = new FrameGovernor({ min: 1, max: 1 });
    this.autoLevelChanges = 0;
    this.setGovernorBounds();
  }

  /** Render-scale range for the current level on this display. */
  setGovernorBounds() {
    const q = this.q;
    const max = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.governor.setBounds(this.drsEnabled ? Math.max(0.6, max * q.minScale) : max, max);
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
      // Occlusion darkens only the sky/bounce share of each pixel (aoIndirect.js); ?aoindirect=0 turns it off for A/B.
      this.aoIndirect = new URLSearchParams(location.search).get('aoindirect') !== '0';
      if (this.aoIndirect) patchN8AO(this.ao);
      // Two versions of the colour pass, so turning bloom off actually skips its blur passes
      // (hiding it with opacity 0 still paid for them every frame).
      // The grade (CinematicGrade.js, in scene light), filmic tone mapping and a soft vignette,
      // all merged into the same full-screen pass.
      const grading = () => [
        new CinematicGradeEffect(),
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
        new VignetteEffect({ darkness: 0.4, offset: 0.3 }),
      ];
      // a soft glow on sunlit glass, white paint and the sky near the sun
      this.bloom = new BloomEffect({ intensity: 0.11, luminanceThreshold: 0.88, luminanceSmoothing: 0.28, mipmapBlur: true, radius: 0.7 });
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
    if (this.aoIndirect) tagMaterials(scene); // AO on indirect light only (aoIndirect.js); before compiling, so no recompiles later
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
    this.setGovernorBounds();
    r.setPixelRatio(this.governor.scale);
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

  /**
   * Feeds the frame time to the resolution governor. Returns a message if the quality level
   * was lowered automatically (at most once a session, never over a level the player chose).
   */
  trackPerformance(dt) {
    if (!this.drsEnabled && this.userChoseQuality) return null;
    const d = this.governor.sample(dt * 1000);
    if (!d) return null;
    if (d.scale && this.drsEnabled) {
      this.renderer.setPixelRatio(d.scale);
      this.resize();
      return null;
    }
    if (d.level && !this.userChoseQuality && this.level !== 'low' && this.autoLevelChanges < 1) {
      this.autoLevelChanges++;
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
      width: size.x, height: size.y, pixelRatio: r.getPixelRatio(), maxPixelRatio: this.governor.max, drs: this.drsEnabled,
      geometries: r.info.memory.geometries, textures: r.info.memory.textures, programs: r.info.programs?.length ?? 0,
    };
  }
}
