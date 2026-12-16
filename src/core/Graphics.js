import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, ToneMappingEffect, ToneMappingMode,
  VignetteEffect, SMAAEffect, SMAAPreset,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { ShadowCache } from './ShadowCache.js';
import { patchN8AO, tagMaterials } from './aoIndirect.js';
import { patchAOUpsample } from './aoUpsample.js';
import { CinematicGradeEffect } from './CinematicGrade.js';
import { FrameGovernor } from './frameGovernor.js';
import { SharpenEffect, sharpenFor } from './Sharpen.js';
import { configureAlphaCoverage } from './alphaCoverage.js';
import { RefreshTracker, startRefreshProbe } from './refreshRate.js';

/**
 * Renderer + post-processing (ambient occlusion, bloom, colour grade, PBR Neutral tone mapping)
 * with three quality levels. Quality starts from a saved choice or a guess from the
 * device. While playing, the render scale moves in small steps between `pixelRatio` and
 * `pixelRatio × minScale` to hold the frame rate (FrameGovernor); only if that isn't enough
 * does the level itself step down, once, and never over a level the player picked.
 *
 * High computes ambient occlusion at half resolution with depth-aware upsampling: at High's
 * render size (2520×1575 on a Retina laptop) the full-resolution AO was about half of the
 * frame, and the soft occlusion looks the same at half size (see docs/roadmap.md §6).
 *
 * Every level aims for 60 fps. On an M4 MacBook Air High's full 1.75× scale takes ~30–40 ms
 * at the park: the per-pixel cost of the lit scene, not post-processing, sets that. So
 * High may drop to 0.6 × 1.75 ≈ 1.05× before it gives up a feature, and a contrast-adaptive
 * sharpen (Sharpen.js) makes up for the browser's soft upscale below full resolution.
 *
 * High anti-aliases with SMAA like the other levels. 4× MSAA cost ~7–9 ms a frame at High's
 * size on that GPU (the scene pass took ~28 ms with it, ~20 ms without, park view), which buys
 * ~18% more resolution at 60 fps instead. MSAA was also what made alpha-to-coverage work: with
 * plain SMAA, distant fences broke into dashes, goal nets went moiré and gate railings striped.
 * src/core/alphaCoverage.js replaces alpha-to-coverage for those cut-outs (wire fences, nets and
 * railings fade from a crisp cut-out into blended mip coverage at distance; leaves keep their mip
 * coverage). The park-gate bars are a textured panel now, not 2 cm boxes (landmarks.js
 * barPanel). Measured with tools/perf/cutouts.mjs, which compares stills and motion against 4×
 * MSAA. What SMAA still can't fix is sub-pixel *geometry*: the youth shelter's bar sides (a
 * Blender model) still moiré at distance.
 *
 * Dynamic resolution never resizes the canvas (see resize()).
 */
export const QUALITY = {
  high: { label: 'High', pixelRatio: 1.75, minScale: 0.6, shadow: 4096, shadowRange: 80, ao: true, aoHalf: true, aoMode: 'Medium', aoSamples: 12, msaa: 0, grass: 34, treeNear: 180, bloom: true, propDistance: 1 },
  medium: { label: 'Medium', pixelRatio: 1.25, minScale: 0.8, shadow: 2048, shadowRange: 65, ao: true, aoHalf: true, aoMode: 'Low', msaa: 0, grass: 22, treeNear: 120, bloom: true, propDistance: 0.8 },
  low: { label: 'Low', pixelRatio: 1, minScale: 0.75, shadow: 1024, shadowRange: 50, ao: false, aoHalf: true, msaa: 0, grass: 0, treeNear: 70, bloom: false, propDistance: 0.6 },
};
const ORDER = ['low', 'medium', 'high'];
const BLOOM_QUARTER = typeof location === 'undefined' || new URLSearchParams(location.search).get('bloomq') !== '0'; // ?bloomq=0: the old half-size bloom (A/B)
const STORAGE_KEY = 'explorer.quality';
const FPS_KEY = 'explorer.fps';
/** Frame rate dynamic resolution aims for by default: the display's refresh, up to this. */
const AUTO_FPS_CAP = 120;

/**
 * The scene's world matrices, as three.js' scene.updateMatrixWorld() would compute them, but
 * without walking into hidden subtrees (the off-duty PCSOs and keeper, the shop and pub
 * interiors, Day/Night's night-only props: ~400 objects that recomputed their matrices every
 * frame) or subtrees marked `matrixWorldAutoUpdate = false` (the static world, ~1,000).
 * A hidden object skipped under a parent that moved is flagged, so it catches up the frame it's
 * shown. Code that reads a hidden object's matrixWorld must call updateWorldMatrix() first
 * (getWorldPosition and friends already do).
 */
function updateVisibleMatrices(o, parentMoved = false) {
  if (o.matrixAutoUpdate) o.updateMatrix();
  let moved = parentMoved;
  if (o.matrixWorldNeedsUpdate || parentMoved) {
    if (o.parent === null) o.matrixWorld.copy(o.matrix);
    else o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
    o.matrixWorldNeedsUpdate = false;
    moved = true;
  }
  const c = o.children;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (ch.matrixWorldAutoUpdate !== true) continue;
    if (ch.visible) updateVisibleMatrices(ch, moved);
    else if (moved) ch.matrixWorldNeedsUpdate = true;
  }
}

export class Graphics {
  constructor(container) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
    const r = this.renderer;
    // Shader error checks read every program's link status and logs on first use, which makes
    // the driver finish compiling right there: ~0.3 s of the loading screen even after the
    // parallel compile. Kept on in development (vite dev) and with ?shadercheck=1.
    r.debug.checkShaderErrors = !import.meta.env?.PROD || new URLSearchParams(location.search).get('shadercheck') === '1';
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
    // Frame-rate target: the display's refresh rate up to 120 Hz, so a 120 Hz screen gets
    // 120 fps (resolution permitting) rather than 60. Phones stay at 60: chasing 120 there costs
    // sharpness and battery and heats them up. ?fps=60 / localStorage explorer.fps = "60" (or
    // "120", "144", "max") overrides it.
    let fps = new URLSearchParams(location.search).get('fps');
    if (!fps) try { fps = localStorage.getItem(FPS_KEY); } catch { /* private mode */ }
    this.fpsCap = fps === 'max' ? Infinity : Number(fps) > 0 ? Number(fps) : isMobile ? 60 : AUTO_FPS_CAP;
    this.refresh = new RefreshTracker(60);
    this.setRefresh(60);
    // (only a clearly higher rate counts: a false "67 Hz" would make the governor chase frames the screen can't show)
    startRefreshProbe().then((hz) => { if (hz > this.refresh.hz * 1.1) { this.refresh.hz = hz; this.setRefresh(hz); } });
    this.autoLevelChanges = 0;
    this.setGovernorBounds();
  }

  /** The display refreshes at `hz`: aim for that, up to the cap. */
  setRefresh(hz) {
    const wasFast = this.targetFps > 75;
    this.targetFps = Math.max(30, Math.min(hz, this.fpsCap));
    this.governor.setTarget(1000 / this.targetFps);
    if (wasFast !== this.targetFps > 75 && this.q) this.setGovernorBounds();
  }

  /** Render-scale range for the current level on this display. */
  setGovernorBounds() {
    const q = this.q;
    const max = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    // Aiming above 75 fps (a 120 Hz screen), a level may trade more resolution, down to half
    // size per axis, before it gives up a feature: on a weak GPU that's what reaches 120.
    const fast = this.targetFps > 75;
    const minScale = fast ? Math.min(q.minScale, 0.5) : q.minScale;
    this.governor.setBounds(this.drsEnabled ? Math.max(fast ? 0.5 : 0.6, max * minScale) : max, max);
  }

  get q() {
    return QUALITY[this.level];
  }

  /** Builds the post-processing chain once the scene and camera exist. */
  init(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    // world matrices are updated by updateVisibleMatrices() in render(), not by three.js
    scene.matrixWorldAutoUpdate = false;
    const r = this.renderer;
    try {
      this.composer = new EffectComposer(r, { frameBufferType: THREE.HalfFloatType, multisampling: this.q.msaa });
      this.composer.addPass(new RenderPass(scene, camera));
      this.ao = new N8AOPostPass(scene, camera, window.innerWidth, window.innerHeight);
      Object.assign(this.ao.configuration, {
        aoRadius: 1.8, distanceFalloff: 0.7, intensity: 2.4, aoSamples: 16, denoiseSamples: 8, denoiseRadius: 10,
        gammaCorrection: false, color: new THREE.Color(0.05, 0.06, 0.08),
        // Explicitly off. Left unset, N8AO searches the scene for transparent materials every
        // frame and, finding any, renders the scene twice more at full size (plus two depth
        // copies) just to keep AO off glass. The few transparent things here are small; the
        // bus-shelter glass writes depth instead (props.js), so AO reads the pane, not the
        // grass behind it.
        transparencyAware: false,
      });
      this.ao.autoDetectTransparency = false; // setting false over false doesn't stop the per-frame search
      this.composer.addPass(this.ao);
      // Occlusion darkens only the sky/bounce share of each pixel (aoIndirect.js); ?aoindirect=0 turns it off for A/B.
      this.aoIndirect = new URLSearchParams(location.search).get('aoindirect') !== '0';
      if (this.aoIndirect) patchN8AO(this.ao);
      // A cheaper half-res → full-res AO upsample in N8AO's compositor (aoUpsample.js; ?aoupsample=0 for A/B).
      // After patchN8AO, so it starts from (and keeps) the indirect-only compositor.
      patchAOUpsample(this.ao);
      // Two versions of the colour pass, so turning bloom off actually skips its blur passes
      // (hiding it with opacity 0 still paid for them every frame).
      // The grade (CinematicGrade.js, in scene light), tone mapping and a soft vignette,
      // all merged into the same full-screen pass.
      // Sharpening first: it reads the neighbouring scene pixels (see Sharpen.js); off at full scale.
      this.sharpeners = [];
      const sharpen = () => { const e = new SharpenEffect(); this.sharpeners.push(e); return e; };
      const grading = () => [
        new CinematicGradeEffect(),
        // Khronos PBR Neutral: keeps the sky blue and sunlit colours true where ACES bleached
        // the bright sky to white and shifted hues; contrast comes from the grade before it.
        new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }),
        new VignetteEffect({ darkness: 0.4, offset: 0.3 }),
      ];
      // a soft glow on sunlit glass, white paint and the sky near the sun
      this.bloom = new BloomEffect({ intensity: 0.11, luminanceThreshold: 0.88, luminanceSmoothing: 0.28, mipmapBlur: true, radius: 0.7, levels: 6 });
      // The bright-pass runs at full size by default, then the blur's first step halves it
      // anyway; at half size the glow looks the same and skips a full-size HDR write + read.
      this.bloom.luminancePass.resolution.scale = 0.5;
      // The glow is faint (intensity 0.11) and wide (6 mip levels): its blur chain can start at
      // quarter size instead of half without a visible change, which saves the biggest of its
      // downsample/upsample steps (~0.5 ms a frame at High's size on an M4 Air). The bright-pass
      // then only needs quarter size too.
      if (BLOOM_QUARTER) {
        const mb = this.bloom.mipmapBlurPass, setSize = mb.setSize.bind(mb);
        mb.setSize = (w, h) => setSize(w / 2, h / 2);
        this.bloom.luminancePass.resolution.scale = 0.25;
        this.bloom.intensity = 0.1; // the shorter chain keeps a touch more glow; at 0.1 frames match the old ones within a level of 255
      }
      this.bloomPass = new EffectPass(camera, sharpen(), this.bloom, ...grading());
      this.plainPass = new EffectPass(camera, sharpen(), ...grading());
      this.mainPass = this.q.bloom ? this.bloomPass : this.plainPass;
      this.composer.addPass(this.mainPass);
      this.smaaPass = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.HIGH }));
      this.composer.addPass(this.smaaPass);
    } catch (err) {
      console.warn('[graphics] Post-processing unavailable, falling back to basic rendering.', err);
      this.composer = null;
      r.toneMapping = THREE.NeutralToneMapping;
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
   * Starts compiling the shaders of `objects` (not yet in the scene) in the background, so the
   * GPU driver compiles them while the CPU keeps generating the rest of the world: World.build
   * hands over each step's meshes (its onBuilt option). warmUp() then finds most programs ready
   * instead of compiling them all at the end. They're compiled exactly as warmUp would (scene
   * lights, fog and environment, the post-processing buffer as target, AO tags, this level's
   * alpha-coverage defines), so the programs are reused, not built twice. Needs init() first.
   * @param {THREE.Object3D | THREE.Object3D[]} objects
   */
  precompile(objects) {
    if (!this.scene) return Promise.resolve();
    const r = this.renderer;
    const list = Array.isArray(objects) ? objects : [objects];
    // compileAsync only calls traverse/traverseVisible on its first argument, so a batch can be
    // compiled without reparenting it into a temporary group
    const root = {
      traverse: (fn) => { for (const o of list) o.traverse(fn); },
      traverseVisible: (fn) => { for (const o of list) o.traverseVisible(fn); },
    };
    if (this.aoIndirect) tagMaterials(root);
    // as World.setQuality will set them, so that call finds nothing left to change
    root.traverse((o) => { for (const m of Array.isArray(o.material) ? o.material : [o.material]) configureAlphaCoverage(m, this.q.msaa); });
    const prev = r.getRenderTarget();
    let done;
    try {
      if (this.composer) r.setRenderTarget(this.composer.inputBuffer);
      done = r.compileAsync(root, this.camera, this.scene);
    } catch (err) {
      done = Promise.reject(err);
    } finally {
      r.setRenderTarget(prev);
    }
    return done.catch((err) => console.warn('[graphics] precompile skipped', err));
  }

  /**
   * Gets the world ready to draw without stalls, in two steps.
   *
   * 1. Blocking (loading screen): every material in the world is compiled in parallel
   *    (`compileAsync`, against the post-processing buffer the scene really renders into, so the
   *    programs match), then one real frame is drawn, which uploads what's around the spawn and
   *    builds the shadow and post-processing shaders.
   * 2. In the background (`trickleUpload`, a few ms per frame from the next frame on, mostly
   *    while the title menu is up): everything that frame didn't draw (distant chunks, objects
   *    behind the camera or hidden by distance culling) is drawn in small batches into a 1×1
   *    target, which uploads its geometry and textures. So walking somewhere new still never
   *    uploads a whole area at once, but the loading screen no longer waits for the whole map.
   *
   * Before the split the blocking step drew everything at full size: about 1.3–3 s of the loading
   * screen, mostly texture uploads, buffer creation and waiting for shader links.
   */
  async warmUp() {
    const r = this.renderer, scene = this.scene, camera = this.camera;
    const t0 = performance.now();
    const saved = [];
    if (this.aoIndirect) tagMaterials(scene); // AO on indirect light only (aoIndirect.js); before compiling, so no recompiles later
    scene.traverse((o) => { saved.push(o, o.visible, o.frustumCulled); o.visible = true; o.frustumCulled = false; });
    try {
      const prev = r.getRenderTarget();
      if (this.composer) r.setRenderTarget(this.composer.inputBuffer);
      await Promise.all([
        r.compileAsync(scene, camera), // parallel compile where the browser supports it
        this.compilePostAsync(), // the post-processing passes' own shaders, alongside
      ]);
      r.setRenderTarget(prev);
    } catch (err) {
      console.warn('[graphics] warm-up compile skipped', err);
    } finally {
      for (let i = 0; i < saved.length; i += 3) { saved[i].visible = saved[i + 1]; saved[i].frustumCulled = saved[i + 2]; }
    }
    const t1 = performance.now();
    // one real frame: uploads what the camera sees and builds the shadow + post shaders
    const drawn = new Set();
    const mark = function () { drawn.add(this); };
    const hooked = [];
    scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine) && o.onBeforeRender === THREE.Object3D.prototype.onBeforeRender) { o.onBeforeRender = mark; hooked.push(o); } });
    const progsBefore = r.info.programs?.length ?? 0;
    try {
      this.render(0);
    } catch (err) {
      console.warn('[graphics] warm-up frame skipped', err);
    } finally {
      for (const o of hooked) delete o.onBeforeRender;
      this.shadowCache?.invalidate();
    }
    this.warmUpStats = { compileMs: Math.round(t1 - t0), frameMs: Math.round(performance.now() - t1), programs: progsBefore, post: this.postPrograms, newInFrame: (r.info.programs?.length ?? 0) - progsBefore };
    // the rest, in the background
    this.pendingUpload = [];
    scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isLine) && !drawn.has(o) && !o.isSkinnedMesh) this.pendingUpload.push(o); });
    this.pendingUpload.reverse(); // pop() takes them in scene order
  }

  /**
   * Compiles the post-processing shaders (N8AO, bloom, grade, SMAA) in parallel with the scene's,
   * instead of one after another on the first frame. Their materials are found by looking
   * through the passes' fields; each goes on a triangle in a throwaway scene for compileAsync.
   */
  compilePostAsync() {
    if (!this.composer) return Promise.resolve();
    const mats = new Set(), seen = new Set();
    const scan = (o, depth) => {
      if (!o || typeof o !== 'object' || seen.has(o) || depth > 4) return;
      seen.add(o);
      if (o.isShaderMaterial || o.isRawShaderMaterial) { mats.add(o); return; }
      if (o.isWebGLRenderer || o.isScene || o.isCamera || o.isTexture || o.isRenderTarget || o.isWebGLRenderTarget || o.isBufferGeometry || ArrayBuffer.isView(o)) return;
      for (const v of Array.isArray(o) ? o : Object.values(o)) if (v && typeof v === 'object') scan(v, depth + 1);
    };
    for (const pass of this.composer.passes) scan(pass, 0);
    for (const p of [this.bloomPass, this.plainPass, this.smaaPass]) scan(p, 0);
    const sc = new THREE.Scene(), tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    for (const m of mats) { const mesh = new THREE.Mesh(tri, m); mesh.frustumCulled = false; sc.add(mesh); }
    this.postPrograms = mats.size;
    return this.renderer.compileAsync(sc, this.camera).catch(() => {});
  }

  /**
   * Draws a batch of not-yet-drawn objects into a 1×1 target (see warmUp) until `budgetMs` of
   * main-thread time is spent. Only those objects render: they and the lights go on a spare
   * layer that the camera looks at alone for this draw. The shadow map isn't touched.
   */
  trickleUpload(budgetMs) {
    const list = this.pendingUpload;
    if (!list?.length) return;
    const r = this.renderer, scene = this.scene, camera = this.camera, LAYER = 31;
    if (!this.uploadTarget) {
      this.uploadTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
      this.uploadLights = [];
      scene.traverse((o) => { if (o.isLight) this.uploadLights.push(o); });
    }
    const t0 = performance.now();
    const batch = [], restore = [];
    const show = (o) => { restore.push(o, o.visible, o.frustumCulled, o.layers.mask); o.visible = true; o.frustumCulled = false; o.layers.enable(LAYER); };
    for (const l of this.uploadLights) show(l);
    while (list.length && batch.length < 40) {
      const o = list.pop();
      if (!o.parent) continue; // removed from the world since
      batch.push(o);
      show(o);
      for (let p = o.parent; p && p !== scene; p = p.parent) if (!p.visible) { restore.push(p, p.visible, p.frustumCulled, p.layers.mask); p.visible = true; }
    }
    if (!batch.length) return;
    const prevTarget = r.getRenderTarget(), prevMask = camera.layers.mask, prevAuto = r.shadowMap.autoUpdate, prevBg = scene.background;
    camera.layers.set(LAYER);
    r.shadowMap.autoUpdate = false;
    scene.background = null;
    try {
      r.setRenderTarget(this.uploadTarget);
      r.render(scene, camera);
    } catch (err) {
      console.warn('[graphics] background upload failed', err);
      list.length = 0;
    } finally {
      r.setRenderTarget(prevTarget);
      camera.layers.mask = prevMask;
      r.shadowMap.autoUpdate = prevAuto;
      scene.background = prevBg;
      for (let i = restore.length - 4; i >= 0; i -= 4) { const o = restore[i]; o.visible = restore[i + 1]; o.frustumCulled = restore[i + 2]; o.layers.mask = restore[i + 3]; }
    }
    this.uploadMs = (this.uploadMs || 0) + performance.now() - t0;
    if (performance.now() - t0 < budgetMs * 0.5 && list.length) this.trickleUpload(budgetMs - (performance.now() - t0));
  }

  apply() {
    const q = this.q;
    const r = this.renderer;
    this.setGovernorBounds();
    // The canvas stays at the level's full size; dynamic resolution scales only the render
    // targets inside (applyRenderScale), see resize().
    r.setPixelRatio(this.governor.max);
    if (this.composer) {
      this.composer.multisampling = q.msaa;
      // Only the scene render needs MSAA. The composer gives its second (ping-pong) buffer the
      // same sample count, so the AO pass wrote a full-size 4× multisampled HDR image and then
      // resolved it again every frame. Full-screen passes gain nothing from that.
      const out = this.composer.outputBuffer;
      if (out.samples !== 0) { out.samples = 0; out.dispose(); }
      this.ao.enabled = q.ao;
      this.ao.configuration.halfRes = q.aoHalf;
      this.ao.setQualityMode?.(q.aoMode || 'Low');
      // N8AO's depth mip atlas cost ~2 ms a frame at High's size with no visible difference at
      // this radius, and 12 samples look the same as 16 after the denoise (~1 ms less).
      this.ao.configuration.depthMips = false;
      if (q.aoSamples) this.ao.configuration.aoSamples = q.aoSamples;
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
    this.updateSharpen();
    for (const fn of this.listeners) fn(q, this.level);
  }

  /** Sharpening that makes up for the browser stretching a lower-resolution canvas. */
  updateSharpen() {
    const v = sharpenFor(this.renderScale(), window.devicePixelRatio || 1);
    for (const e of this.sharpeners || []) e.strength = v;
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

  /** The pixel ratio the scene is rendered at now (dynamic resolution), ≤ the canvas's. */
  renderScale() {
    return this.composer ? Math.min(this.governor.scale, this.renderer.getPixelRatio()) : this.renderer.getPixelRatio();
  }

  /**
   * Window size changes resize the canvas. Dynamic resolution doesn't: resizing a WebGL canvas
   * makes the browser reallocate its drawing buffer, which stalled the frame for 20–90 ms on
   * an M4 Air, a visible hitch at every step the governor took while walking. Instead the
   * canvas keeps the level's full size and only the post-processing chain's render targets
   * follow the scale; the last pass (SMAA) draws to the canvas and upscales as it samples.
   */
  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== w || size.y !== h) this.renderer.setSize(w, h);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.applyRenderScale(true);
  }

  /** Sizes the render targets for the current dynamic-resolution scale (see resize()). */
  applyRenderScale(force = false) {
    const r = this.renderer, c = this.composer;
    if (!c) {
      // no post-processing: the canvas itself has to change size
      if (r.getPixelRatio() !== this.governor.scale) { r.setPixelRatio(this.governor.scale); r.setSize(window.innerWidth, window.innerHeight); }
      r.drawHeight = r.domElement.height;
      return;
    }
    const s = this.renderScale();
    const W = Math.max(1, Math.round(window.innerWidth * s)), H = Math.max(1, Math.round(window.innerHeight * s));
    if (!force && this.targetSize && this.targetSize.x === W && this.targetSize.y === H) return;
    this.targetSize = new THREE.Vector2(W, H);
    c.inputBuffer.setSize(W, H);
    c.outputBuffer.setSize(W, H);
    c.depthRenderTarget?.setSize(W, H);
    for (const pass of c.passes) pass.setSize(W, H);
    for (const pass of [this.bloomPass, this.plainPass]) if (!c.passes.includes(pass)) pass.setSize(W, H);
    r.drawHeight = H; // what point sprites size themselves by (carFx.js)
  }

  /**
   * Feeds the frame time to the resolution governor. Returns a message if the quality level
   * was lowered automatically (at most once a session, never over a level the player chose).
   */
  trackPerformance(dt) {
    const hz = this.refresh.sample(dt * 1000);
    if (hz) this.setRefresh(hz);
    if (!this.drsEnabled && this.userChoseQuality) return null;
    const d = this.governor.sample(dt * 1000);
    if (!d) return null;
    if (d.scale && this.drsEnabled) {
      this.applyRenderScale();
      this.updateSharpen();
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
    // The view jumped (map travel, a door, a teleport): the next second or two are a transient
    // (streaming, uploads, a full shadow redraw), not the place's real cost; see FrameGovernor.hold.
    const cam = this.camera?.position;
    if (cam) {
      if (this.lastCam && this.lastCam.distanceToSquared(cam) > 20 * 20) this.governor.hold();
      (this.lastCam ||= new THREE.Vector3()).copy(cam);
    }
    const info = this.renderer.info;
    info.autoReset = false; // count every pass (shadow map, scene, post) for the stats overlay
    info.reset();
    this.shadowCache?.beginFrame();
    if (this.scene) updateVisibleMatrices(this.scene);
    if ((this.frameNo = (this.frameNo || 0) + 1) % 30 === 1) this.singlePass(this.scene);
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.lastFrame = { calls: info.render.calls, triangles: info.render.triangles };
    if (this.pendingUpload?.length) this.trickleUpload(this.uploadBudgetMs ?? 4);
  }

  /**
   * three.js draws a transparent double-sided material twice (back faces, then front faces) and
   * flags it for recompilation before each half, so every frame it looked its program up again
   * twice per mesh: ~30 lookups a frame for the wire fences, railings and glass, most of a
   * millisecond of CPU, plus twice the draws. They're thin panels, so each pixel only ever shows
   * one side and a single pass draws the same thing (the bus-shelter glass box may now show
   * its far pane behind the near one less often; at 14% opacity that isn't visible).
   * Runs every 30 frames to catch things added later (characters' glasses, cars).
   */
  singlePass(root) {
    if (!root) return;
    const seen = (this.singlePassSeen ||= new WeakSet());
    root.traverse((o) => {
      const m = o.material;
      if (!m) return;
      for (const x of Array.isArray(m) ? m : [m]) {
        if (seen.has(x)) continue;
        if (x.transparent && x.side === THREE.DoubleSide) { x.forceSinglePass = true; seen.add(x); }
      }
    });
  }

  /** Numbers for the performance overlay. */
  stats() {
    const r = this.renderer, size = this.targetSize || r.getDrawingBufferSize(new THREE.Vector2());
    return {
      ...this.lastFrame,
      quality: this.q.label,
      width: size.x, height: size.y, pixelRatio: this.renderScale(), maxPixelRatio: this.governor.max, drs: this.drsEnabled, targetFps: this.targetFps, refreshHz: this.refresh.hz,
      geometries: r.info.memory.geometries, textures: r.info.memory.textures, programs: r.info.programs?.length ?? 0,
    };
  }
}
