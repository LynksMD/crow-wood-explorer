import * as THREE from 'three';
import { weatherUniforms, WET_OFF } from './wetSurface.js';
import { makeShowers, rainAt, overcastAt, stepWetness, seedFrom } from './weatherState.js';
import { sfx } from '../game/sfx.js';

/**
 * Weather: Widnes showers that drift in and out (seeded; weatherState.js), rain you can see and
 * hear, and ground that gets wet, puddles, and dries slowly afterwards (wetSurface.js).
 * Method from .claude/skills/threejs-precipitation-surfaces, ported to WebGL.
 *
 * Read-only outputs for other systems (sky, sun, fog, grade belong to Atmosphere.js):
 *   weather.overcast  0..1  cloud cover: rises ~1 min before a shower, clears ~1.5 min after
 *   weather.wetness   0..1  how wet the ground is (also uniforms.uWet)
 *   weather.rain      0..1  rain falling now
 *
 * Controls: ?weather=rain | dry | auto (default auto; automated browsers default to dry so
 * benchmarks stay comparable), ?weather=off builds nothing at all (A/B checks), ?wseed=… picks
 * the day's showers (default: today's date). U cycles auto → rain → dry in the game.
 *
 * Presets (keyed by the Graphics level name; Graphics.js is not changed):
 *   high/medium: rain streaks, splashes and puddle ripples; low: fewer streaks, wet ground and
 *   puddles without ripples or splashes.
 */
const PRESETS = {
  high: { drops: 6000, splashes: 160, ripples: 1 },
  medium: { drops: 4000, splashes: 100, ripples: 1 },
  low: { drops: 2200, splashes: 0, ripples: 0 },
};
const MAX_DROPS = 6000, MAX_SPLASH = 160;
const VOL = new THREE.Vector3(26, 15, 26); // rain volume round the camera (m)
const FALL = 8.5; // m/s
const SPLASH_LIFE = 0.32; // s
const FORCED_RAIN = 0.85;
const MODES = ['auto', 'rain', 'dry'];
const MODE_TEXT = { auto: 'Weather: showers come and go', rain: 'Weather: raining', dry: 'Weather: dry' };

const RAIN_VERT = /* glsl */`
attribute vec4 aSeed; // xyz: place in the volume 0..1, w: random
uniform vec3 uCentre, uVol, uWind;
uniform float uWTime, uSpeed, uLen, uWidth, uPix, uCount;
varying vec2 vUv;
varying float vA;
void main() {
  float speed = uSpeed * (0.85 + 0.3 * aSeed.w);
  vec3 vel = vec3(uWind.x, -speed, uWind.z);
  // world-anchored lattice of drops, wrapped into a box round the camera: drops keep their
  // world position as the camera moves and only wrap at the box faces, where they're faded out
  vec3 origin = uCentre - 0.5 * uVol;
  vec3 head = mod(aSeed.xyz * uVol + vel * uWTime - origin, uVol) + origin;
  vec3 local = (head - origin) / uVol;
  vec3 edge = smoothstep(0.0, 0.14, local) * smoothstep(1.0, 0.86, local);
  vec3 axis = normalize(vel);
  vec3 toCam = cameraPosition - head;
  float dist = length(toCam);
  // a streak about as long as a drop travels in ~1/20 s (what the eye smears it into)
  vec3 tail = head - axis * uLen * (speed / uSpeed);
  vec3 side = normalize(cross(axis, toCam));
  // never thinner than ~1.3 px: keep its brightness by thinning the alpha instead (no shimmer)
  float w = max(uWidth, uPix * dist * 1.3);
  vec3 p = mix(tail, head, position.y) + side * position.x * w;
  vUv = vec2(position.x * 2.0, position.y);
  float alive = step(aSeed.w * 0.9999, uCount); // drops beyond the current density are hidden
  vA = edge.x * edge.y * edge.z * (uWidth / w) * smoothstep(0.6, 2.5, dist) * alive;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (vA < 0.002) gl_Position = vec4(0.0, 0.0, -2.0, 1.0); // culled
}`;

const RAIN_FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;
varying float vA;
void main() {
  float across = 1.0 - vUv.x * vUv.x;
  float along = smoothstep(0.0, 0.35, vUv.y) * (0.55 + 0.45 * vUv.y);
  float a = uAlpha * vA * across * along;
  gl_FragColor = vec4(uColor, a);
}`;

const SPLASH_VERT = /* glsl */`
attribute vec4 aSplash; // world xyz, start time
attribute float aRand;
uniform float uWTime, uLife;
varying vec2 vUv;
varying float vP;
varying float vRand;
void main() {
  float p = (uWTime - aSplash.w) / uLife;
  vP = p;
  vRand = aRand;
  vec3 toCam = cameraPosition - aSplash.xyz;
  vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x));
  float s = 0.1 + 0.06 * aRand;
  vec3 pos = aSplash.xyz + right * position.x * s * 2.2 + vec3(0.0, position.y * s * 1.2, 0.0);
  vUv = vec2(position.x * 2.0, position.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
  if (p < 0.0 || p > 1.0) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
}`;

const SPLASH_FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;
varying float vP;
varying float vRand;
void main() {
  // a crown of droplets thrown up and out on little arcs
  float a = 0.0;
  for (int k = 0; k < 6; k++) {
    float fk = float(k);
    float dir = (fk + 0.5) / 6.0 * 2.0 - 1.0;
    float h = fract(sin((fk + 1.0) * (vRand * 91.7 + 3.1)) * 4375.85);
    vec2 c = vec2(dir * (0.25 + 0.65 * vP), (0.5 + 0.5 * h) * 3.6 * vP * (1.0 - vP));
    float r = 0.09 * (1.0 - 0.5 * vP);
    a = max(a, 1.0 - smoothstep(r * 0.5, r, length((vUv - c) * vec2(1.0, 1.4))));
  }
  // and a thin sheet at the foot, first moments only
  a = max(a, (1.0 - smoothstep(0.0, 0.12, vUv.y)) * (1.0 - smoothstep(0.0, 0.35, vP)) * (1.0 - abs(vUv.x)) * 0.7);
  a *= uAlpha * (1.0 - vP);
  gl_FragColor = vec4(uColor, a);
}`;

const _fwd = new THREE.Vector3();

export class Weather {
  constructor({ scene, world, graphics = null, hud = null, input = null }) {
    this.world = world;
    this.hud = hud;
    this.input = input;
    this.off = WET_OFF;
    this.u = weatherUniforms;
    const params = new URLSearchParams(location.search);
    const asked = params.get('weather');
    this.mode = MODES.includes(asked) ? asked : navigator.webdriver ? 'dry' : 'auto';
    const day = new Date().toISOString().slice(0, 10);
    this.showers = makeShowers(seedFrom(params.get('wseed') || day));
    this.t = 0; // seconds of play (drives the shower timeline)
    this._rain = 0;
    this._wet = 0;
    this._overcast = 0;
    if (asked === 'rain') { this._rain = FORCED_RAIN; this._wet = 1; this._overcast = 1; } // screenshots: straight to a wet day
    this.wind = new THREE.Vector3(1.6, 0, 1.1); // the south-westerly (vegetation's gusts blow north-east)
    this.preset = PRESETS.high;
    if (this.off) return;

    // ---- rain streaks: one instanced draw, positions computed on the GPU
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seeds = new Float32Array(MAX_DROPS * 4);
    let s = 12345;
    const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < MAX_DROPS; i++) seeds.set([r(), r(), r(), i / MAX_DROPS], i * 4); // w: index order, so density trims evenly
    // w is also the per-drop speed variation: shuffle it into a random-looking order
    for (let i = MAX_DROPS - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = seeds[i * 4 + 3]; seeds[i * 4 + 3] = seeds[j * 4 + 3]; seeds[j * 4 + 3] = t; }
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = MAX_DROPS;
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: {
        uCentre: { value: new THREE.Vector3() }, uVol: { value: VOL }, uWind: { value: this.wind },
        uWTime: this.u.uWTime, uSpeed: { value: FALL }, uLen: { value: FALL / 20 }, uWidth: { value: 0.006 },
        uPix: { value: 0.001 }, uCount: { value: 0 }, uColor: { value: new THREE.Color(0.62, 0.66, 0.72) }, uAlpha: { value: 0 },
      },
      vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG,
      transparent: true, depthWrite: false,
    });
    this.rainMesh = new THREE.Mesh(g, this.rainMat);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.userData.treatAsOpaque = true; // N8AO's transparency-aware AO would otherwise draw it a second time into its mask (one draw, not two)
    this.rainMesh.renderOrder = 30;
    this.rainMesh.name = 'rain';
    this.rainMesh.visible = false;
    scene.add(this.rainMesh);

    // ---- splashes: placed on the CPU on hard ground near the camera, animated on the GPU
    const sg = new THREE.InstancedBufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    sg.setIndex([0, 1, 2, 0, 2, 3]);
    this.aSplash = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPLASH * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const rand = new Float32Array(MAX_SPLASH);
    for (let i = 0; i < MAX_SPLASH; i++) { rand[i] = r(); this.aSplash.setXYZW(i, 0, -1000, 0, -10 - rand[i] * SPLASH_LIFE); }
    sg.setAttribute('aSplash', this.aSplash);
    sg.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 1));
    sg.instanceCount = 0;
    this.splashMat = new THREE.ShaderMaterial({
      uniforms: { uWTime: this.u.uWTime, uLife: { value: SPLASH_LIFE }, uColor: { value: new THREE.Color(0.7, 0.74, 0.8) }, uAlpha: { value: 0 } },
      vertexShader: SPLASH_VERT, fragmentShader: SPLASH_FRAG,
      transparent: true, depthWrite: false,
    });
    this.splashMesh = new THREE.Mesh(sg, this.splashMat);
    this.splashMesh.frustumCulled = false;
    this.splashMesh.userData.treatAsOpaque = true;
    this.splashMesh.renderOrder = 30;
    this.splashMesh.name = 'rain-splashes';
    this.splashMesh.visible = false;
    scene.add(this.splashMesh);
    this.rng = r;

    graphics?.onChange((q, level) => this.setPreset(level));
  }

  /** Cloud cover 0..1 (read-only; for the sky / sun / fog owner). */
  get overcast() { return this._overcast; }
  /** Ground wetness 0..1 (read-only). */
  get wetness() { return this._wet; }
  /** Rain falling now 0..1 (read-only). */
  get rain() { return this._rain; }

  setPreset(level) {
    this.preset = PRESETS[level] || PRESETS.high;
    this.u.uRipple.value = this.preset.ripples;
  }

  /** 'auto' | 'rain' | 'dry'. */
  setMode(mode) {
    if (MODES.includes(mode)) this.mode = mode;
    return this.mode;
  }

  cycleMode() {
    this.setMode(MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]);
    this.hud?.toast(MODE_TEXT[this.mode]);
  }

  update(dt, camera) {
    if (this.input?.wasPressed('KeyU')) this.cycleMode();
    this.t += dt;
    const target = this.mode === 'rain' ? FORCED_RAIN : this.mode === 'dry' ? 0 : rainAt(this.showers, this.t);
    const cloud = this.mode === 'rain' ? 1 : this.mode === 'dry' ? 0 : overcastAt(this.showers, this.t);
    // eased, so switching modes by hand never pops
    this._rain += (target - this._rain) * (1 - Math.exp(-dt / 4));
    this._overcast += (cloud - this._overcast) * (1 - Math.exp(-dt / 6));
    if (this._rain < 0.002 && target === 0) this._rain = 0;
    this._wet = stepWetness(this._wet, this._rain, dt);
    const u = this.u;
    u.uWet.value = this._wet;
    u.uRain.value = this._rain;
    this.updateAudio();
    if (this.off) return;

    const raining = this._rain > 0.003;
    this.rainMesh.visible = raining;
    this.splashMesh.visible = raining && this.preset.splashes > 0;
    if (!raining) {
      u.uWTime.value = 0; // nothing visible: restart the clock (keeps the wrap maths precise)
      return;
    }
    u.uWTime.value += dt;
    const m = this.rainMat.uniforms;
    camera.getWorldDirection(_fwd);
    _fwd.y = 0;
    if (_fwd.lengthSq() > 1e-6) _fwd.normalize();
    m.uCentre.value.copy(camera.position).addScaledVector(_fwd, VOL.x * 0.25);
    m.uCentre.value.y = camera.position.y + 1.5;
    m.uPix.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / (camera.zoom || 1) / this.pixelHeight();
    const density = Math.min(1, this._rain * 1.15);
    m.uCount.value = density * (this.preset.drops / MAX_DROPS);
    m.uAlpha.value = 0.32 + 0.2 * this._rain;
    this.updateSplashes(camera);
  }

  /** Render height in pixels (the canvas's drawing buffer), for the streaks' 1-pixel floor. */
  pixelHeight() {
    this.canvas ||= document.querySelector('#app canvas');
    return Math.max(1, this.canvas?.height || window.innerHeight);
  }

  updateSplashes(camera) {
    const n = this.preset.splashes;
    const g = this.splashMesh.geometry;
    g.instanceCount = n;
    if (!n) return;
    const now = this.u.uWTime.value, a = this.aSplash, w = this.world;
    const R = 11;
    const cx = camera.position.x + _fwd.x * R * 0.55, cz = camera.position.z + _fwd.z * R * 0.55;
    // fewer splashes in lighter rain: some slots sit out a cycle
    const keep = Math.min(1, this._rain * 1.2);
    let dirty = false;
    for (let i = 0; i < n; i++) {
      // (a start time ahead of the clock is from before the clock restarted: treat it as expired)
      const age = now - a.getW(i);
      if (age >= 0 && age < SPLASH_LIFE) continue;
      dirty = true;
      let placed = false;
      if (this.rng() < keep) {
        for (let k = 0; k < 3 && !placed; k++) {
          const ang = this.rng() * Math.PI * 2, rad = Math.sqrt(this.rng()) * R;
          const x = cx + Math.cos(ang) * rad, z = cz + Math.sin(ang) * rad;
          const smp = w.groundSample?.(x, z);
          if ((smp?.hard ?? 0) < 0.5 && !w.hardMask?.test(x, z)) continue; // splashes on hard ground; rain soaks into grass
          a.setXYZW(i, x, w.heightAt(x, z) + 0.04, z, now - this.rng() * 0.05);
          placed = true;
        }
      }
      if (!placed) a.setXYZW(i, 0, -1000, 0, now - this.rng() * 0.1);
    }
    if (dirty) { a.clearUpdateRanges(); a.addUpdateRange(0, n * 4); a.needsUpdate = true; }
    this.splashMat.uniforms.uAlpha.value = 0.5 * Math.min(1, this._rain * 1.5);
  }

  updateAudio() {
    if (this._rain <= 0.003 && !this.audio) return;
    this.audioT = (this.audioT || 0) - 1;
    if (this.audioT > 0) return;
    this.audioT = 15; // about four times a second
    if (!this.audio) this.audio = sfx.rain();
    this.audio?.set(this._rain);
  }
}
