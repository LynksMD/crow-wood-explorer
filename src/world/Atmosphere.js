import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { installHeightFog } from './heightFog.js';

/**
 * Physically-based sky, drifting clouds, sun light with stable shadows, haze, and an
 * image-based lighting environment captured from the sky so every material picks up
 * believable ambient light and reflections.
 *
 * Look: a clear late afternoon in early summer after a passing shower. The sun is low in
 * the west-south-west (~31° up) and warm, the shade is filled by a cool blue sky, and the
 * air carries a light haze that thickens towards the ground and glows towards the sun, so
 * the streets fall back in layers (see heightFog.js). The fog colour and the sky's horizon
 * band are the same colour, so the map edge melts into the sky instead of showing a line.
 */
const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _lup = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
// How far (light space, as a share of the shadow box's half-size) the player may drift from the
// box's centre before it moves: 4 m on High (80 m), 3.25 m on Medium, 2.5 m on Low.
const SHADOW_STEP_SHARE = 0.05;

export class Atmosphere {
  constructor(scene, renderer, { sunElevation = 31, sunAzimuth = 238 } = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.sunDir = new THREE.Vector3();
    const phi = THREE.MathUtils.degToRad(90 - sunElevation);
    const theta = THREE.MathUtils.degToRad(sunAzimuth);
    // azimuth measured clockwise from north (-z); +x is east
    this.sunDir.set(
      Math.sin(phi) * Math.sin(theta),
      Math.cos(phi),
      -Math.sin(phi) * Math.cos(theta),
    );

    // --- Sky dome ---
    this.sky = new Sky();
    this.sky.scale.setScalar(2000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 2.4;
    u.rayleigh.value = 2.2;
    u.mieCoefficient.value = 0.005;
    u.mieDirectionalG.value = 0.84;
    u.sunPosition.value.copy(this.sunDir);
    // built-in drifting cloud layer: a typical "sunny spells" north-west England sky
    u.cloudCoverage.value = 0.42; // (realism pass: fuller fair-weather cumulus)
    u.cloudDensity.value = 0.62;
    u.cloudScale.value = 0.00022;
    u.cloudSpeed.value = 0.00003;
    // The physical sky is very bright next to the sunlit ground once tone-mapped; scale it
    // down so the horizon keeps its blue instead of burning out to white.
    // Near the horizon it fades into the same haze as the fog (warmer towards the sun).
    this.fogColor = new THREE.Color('#b4c2d2');
    this.sunHaze = new THREE.Color('#f2d2a6');
    const su = this.sky.material.uniforms;
    su.uExposure = { value: 0.5 };
    su.uHaze = { value: this.fogColor };
    su.uHazeSun = { value: this.sunHaze };
    this.sky.material.fragmentShader = this.sky.material.fragmentShader
      .replace('uniform float time;', 'uniform float time;\nuniform float uExposure; uniform vec3 uHaze; uniform vec3 uHazeSun;')
      .replace('gl_FragColor = vec4( texColor, 1.0 );', `vec3 skyCol = texColor * uExposure;
        float hazeBand = 1.0 - smoothstep( -0.04, 0.2, direction.y );
        float hazeSun = pow( max( cosTheta, 0.0 ), 7.0 );
        skyCol = mix( skyCol, mix( uHaze, uHazeSun, hazeSun * 0.65 ), hazeBand * 0.9 );
        gl_FragColor = vec4( skyCol, 1.0 );`);
    this.sky.material.depthWrite = false;
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // --- Haze --- (exponential height fog: ~4% at 60 m, ~20% at 350 m, ~55% at 1.2 km on the ground)
    installHeightFog({ sunDir: this.sunDir, sunHaze: this.sunHaze });
    scene.fog = new THREE.FogExp2(this.fogColor, 5e-4);
    scene.background = this.fogColor.clone();

    // --- Lights ---
    // cool sky fill in the shade, warm sun: the colour contrast that reads as "late afternoon"
    this.hemi = new THREE.HemisphereLight('#b4c9ef', '#55602f', 0.08); // cool sky fill; leaves room for warm sun/shade contrast
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#ffdfb6', 4.3); // golden late-afternoon sun
    this.sun.castShadow = true;
    this.shadowRange = 75;
    // where the shadow box is centred (light-space coordinates) and what that was computed for
    this.shadowCentre = { x: 0, y: 0, z: 0, texel: 0, dx: 0, dy: 0, dz: 0, valid: false };
    this.setShadowQuality(4096);
    scene.add(this.sun, this.sun.target);

    this.captureEnvironment();
  }

  setShadowQuality(size, range = this.shadowRange) {
    const s = this.sun.shadow;
    this.shadowRange = range;
    s.mapSize.set(size, size);
    // Depth range: the light sits 300 m from the player (update()); everything inside the box
    // lies within ±150 m of that along the light. A tight range keeps the depth bias small in
    // metres (≈6 cm instead of ≈15 cm), so contact shadows don't float off their casters.
    Object.assign(s.camera, { left: -range, right: range, top: range, bottom: -range, near: 150, far: 450 });
    s.camera.updateProjectionMatrix();
    s.bias = -0.0002;
    s.normalBias = 0.035;
    s.radius = 2;
    if (s.map) { s.map.dispose(); s.map = null; }
  }

  /** Renders the sky into a prefiltered environment map used for ambient light + reflections. */
  captureEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const sky = new Sky();
    sky.scale.setScalar(1000);
    Object.entries(this.sky.material.uniforms).forEach(([k, v]) => { if (sky.material.uniforms[k]) sky.material.uniforms[k].value = v.value; });
    sky.material.uniforms.showSunDisc.value = 0; // keep the sun's hot spot out of ambient light
    envScene.add(sky);
    // a dim green-grey "ground" half so reflections/ambient from below aren't sky blue
    const ground = new THREE.Mesh(
      new THREE.SphereGeometry(900, 32, 16, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
      new THREE.MeshBasicMaterial({ color: '#4d5a3c', side: THREE.BackSide }),
    );
    envScene.add(ground);
    const rt = pmrem.fromScene(envScene, 0.02);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.22; // keep the shade legible without flattening the late-afternoon sun
    pmrem.dispose();
  }

  /**
   * Keeps the shadow camera around the player, snapped to shadow-map texels to avoid shimmering.
   *
   * It moves only once the player is SHADOW_STEP_SHARE of the box's half-size off centre on any
   * light-space axis (4 m on High), not every frame. While it stays put ShadowCache re-uses the
   * static casters and restores only the patches moving things covered, so walking redraws the
   * whole shadow map about once a second (a car: a few times a second) instead of every frame.
   *
   * Bounds: everything within (1 − share) × shadowRange of the player in light space (76 of 80 m
   * on High) is always inside the box, so nothing near the player ever loses or lags its shadow;
   * only the shadow cut-off line about shadowRange away moves in steps of up to 4 m instead of
   * gliding. Re-centring keeps x/y on the texel grid and z on whole metres, so static shadows are
   * re-rendered on the same texel lattice and don't pop. Depth: the camera spans ±150 m along the
   * light; ground at the box edges sits about ±133 m out (sun 31° up), so a ≤4.5 m lag in z keeps
   * casters 20 m tall at the sun-side edge inside the near plane.
   */
  update(dt, focus, camera) {
    const s = this.sun.shadow;
    const texel = (this.shadowRange * 2) / s.mapSize.x;
    const step = this.shadowRange * SHADOW_STEP_SHARE;
    // Snap in light space: build a basis around the sun direction.
    const fwd = _fwd.copy(this.sunDir).negate();
    const right = _right.crossVectors(fwd, _up).normalize();
    const up = _lup.crossVectors(right, fwd);
    const fx = focus.dot(right), fy = focus.dot(up), fz = focus.dot(fwd);
    const c = this.shadowCentre, d = this.sunDir;
    if (!c.valid || c.texel !== texel || c.dx !== d.x || c.dy !== d.y || c.dz !== d.z
      || Math.abs(fx - c.x) > step || Math.abs(fy - c.y) > step || Math.abs(fz - c.z) > step) {
      c.x = Math.round(fx / texel) * texel;
      c.y = Math.round(fy / texel) * texel;
      c.z = Math.round(fz); // depth only: whole metres keep the light still between re-centres
      c.texel = texel; c.dx = d.x; c.dy = d.y; c.dz = d.z;
      c.valid = true;
    }
    const snapped = right.multiplyScalar(c.x).add(up.multiplyScalar(c.y)).add(fwd.multiplyScalar(c.z));
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(this.sunDir, 300);
    this.sun.target.updateMatrixWorld();

    this.sky.position.copy(camera.position);
    this.sky.material.uniforms.time.value += dt;
  }
}
