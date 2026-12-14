import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

/**
 * Physically-based sky, drifting clouds, sun light with stable shadows, haze, and an
 * image-based lighting environment captured from the sky so every material picks up
 * believable ambient light and reflections.
 *
 * The sun sits where it would on a summer afternoon in Widnes (south-west, ~38° up).
 */
export class Atmosphere {
  constructor(scene, renderer, { sunElevation = 38, sunAzimuth = 225 } = {}) {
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
    u.turbidity.value = 3.2;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.82;
    u.sunPosition.value.copy(this.sunDir);
    // built-in drifting cloud layer: a typical "sunny spells" north-west England sky
    u.cloudCoverage.value = 0.5;
    u.cloudDensity.value = 0.62;
    u.cloudScale.value = 0.00022;
    u.cloudSpeed.value = 0.00003;
    // The physical sky is very bright next to the sunlit ground once tone-mapped; scale it
    // down so the horizon keeps its blue instead of burning out to white.
    this.sky.material.uniforms.uExposure = { value: 0.62 };
    this.sky.material.fragmentShader = this.sky.material.fragmentShader
      .replace('uniform float time;', 'uniform float time;\nuniform float uExposure;')
      .replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( texColor * uExposure, 1.0 );');
    this.sky.material.depthWrite = false;
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);

    // --- Haze ---
    this.fogColor = new THREE.Color('#bccbd9');
    scene.fog = new THREE.Fog(this.fogColor, 260, 1900);
    scene.background = this.fogColor.clone();

    // --- Lights ---
    this.hemi = new THREE.HemisphereLight('#c9d9f5', '#56662f', 0.2); // green bounce from all the grass
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff3e0', 3.1);
    this.sun.castShadow = true;
    this.shadowRange = 75;
    this.setShadowQuality(4096);
    scene.add(this.sun, this.sun.target);

    this.captureEnvironment();
  }

  setShadowQuality(size, range = this.shadowRange) {
    const s = this.sun.shadow;
    this.shadowRange = range;
    s.mapSize.set(size, size);
    Object.assign(s.camera, { left: -range, right: range, top: range, bottom: -range, near: 10, far: 600 });
    s.camera.updateProjectionMatrix();
    s.bias = -0.00025;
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
    this.scene.environmentIntensity = 0.36;
    pmrem.dispose();
  }

  /** Keeps the shadow camera centred on the player, snapped to shadow-map texels to avoid shimmering. */
  update(dt, focus, camera) {
    const s = this.sun.shadow;
    const texel = (this.shadowRange * 2) / s.mapSize.x;
    // Snap in light space: build a basis around the sun direction.
    const fwd = this.sunDir.clone().negate();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd);
    const px = Math.round(focus.dot(right) / texel) * texel;
    const py = Math.round(focus.dot(up) / texel) * texel;
    const pz = focus.dot(fwd);
    const snapped = right.multiplyScalar(px).add(up.multiplyScalar(py)).add(fwd.multiplyScalar(pz));
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(this.sunDir, 300);
    this.sun.target.updateMatrixWorld();

    this.sky.position.copy(camera.position);
    this.sky.material.uniforms.time.value += dt;
  }
}
