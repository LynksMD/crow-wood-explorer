import * as THREE from 'three';

/**
 * What a car leaves behind: skid marks on the road (ruts on grass), tyre smoke, grass dust,
 * sparks off walls, and the brake / reversing lights. Everything here is made up front and
 * added to the scene before the shader warm-up (Graphics.warmUp compiles hidden objects too),
 * so the first skid or spark doesn't stall a frame compiling a shader.
 *
 *  - Skid marks: one mesh holding a ring buffer of quads. Each wheel that's sliding lays a
 *    strip; the oldest marks are overwritten (about 600 m of them in all), so nothing grows.
 *  - Particles: two pools of soft round points (smoke / dust blended normally, sparks added),
 *    simulated on the CPU (a few hundred at most) and sized by distance in a tiny shader.
 *  - Lights: two shared unlit materials (brake red, reversing white) that each car's own light
 *    quads switch between; bright enough to catch the bloom.
 */

const SKID_SEGS = 2400;
const SKID_STEP = 0.28; // metres between strip points
const SKID_W = 0.2;

export class CarFx {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'car-fx';
    scene.add(this.group);
    this.time = 0;
    this.viewH = 1000;
    this.makeSkids();
    this.smoke = new Particles(320, THREE.NormalBlending, 'car-smoke');
    this.sparks = new Particles(160, THREE.AdditiveBlending, 'car-sparks');
    this.group.add(this.smoke.points, this.sparks.points);
    this.lights = {
      brake: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.25, 0.2), toneMapped: false }),
      reverse: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.0), toneMapped: false }),
    };
    // a hidden quad per light material, only so the warm-up compiles them
    for (const m of Object.values(this.lights)) {
      const q = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), m);
      q.visible = false;
      q.position.y = -50;
      this.group.add(q);
    }
  }

  /* --------------------------------------------------------- skid marks */

  makeSkids() {
    const g = new THREE.BufferGeometry();
    this.skidPos = new Float32Array(SKID_SEGS * 4 * 3);
    this.skidCol = new Float32Array(SKID_SEGS * 4 * 4);
    const idx = new Uint32Array(SKID_SEGS * 6);
    for (let i = 0; i < SKID_SEGS; i++) {
      const v = i * 4;
      idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6);
    }
    g.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.skidCol, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false,
      // Pulled further forward than every road layer (paint is -4.5 / -28, src/world/surfaceMaterial.js):
      // with less, the road won the depth test in bands and the marks broke up into flickery stripes.
      polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -32,
    });
    this.skidMesh = new THREE.Mesh(g, mat);
    this.skidMesh.name = 'skid-marks';
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 1;
    this.group.add(this.skidMesh);
    this.skidNext = 0;
    this.strips = new Map(); // key → { x, z, lx, lz, rx, rz, a }
  }

  /**
   * A wheel at (x, y, z), rolling with its axle along (ax, az), is sliding with strength 0..1.
   * grass: a brown rut instead of black rubber. Call every frame it slides; endSkid when it stops.
   */
  skid(key, x, y, z, ax, az, strength, grass = false) {
    const prev = this.strips.get(key);
    const hw = SKID_W / 2;
    const p = { x, z, lx: x - ax * hw, lz: z - az * hw, rx: x + ax * hw, rz: z + az * hw, y: y + 0.02, a: strength };
    if (!prev) { this.strips.set(key, p); return; }
    const d = Math.hypot(x - prev.x, z - prev.z);
    if (d < SKID_STEP) return;
    if (d > 3) { this.strips.set(key, p); return; } // teleported: start a new strip
    const i = this.skidNext;
    this.skidNext = (i + 1) % SKID_SEGS;
    const P = this.skidPos, C = this.skidCol, o = i * 12;
    P.set([prev.lx, prev.y, prev.lz, prev.rx, prev.y, prev.rz, p.lx, p.y, p.lz, p.rx, p.y, p.rz], o);
    const [r, gg, b] = grass ? [0.16, 0.12, 0.07] : [0.035, 0.035, 0.04];
    const a0 = Math.min(1, prev.a) * (grass ? 0.75 : 0.6), a1 = Math.min(1, strength) * (grass ? 0.75 : 0.6);
    C.set([r, gg, b, a0, r, gg, b, a0, r, gg, b, a1, r, gg, b, a1], i * 16);
    const g = this.skidMesh.geometry;
    g.attributes.position.addUpdateRange(o, 12);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.addUpdateRange(i * 16, 16);
    g.attributes.color.needsUpdate = true;
    this.strips.set(key, p);
  }

  endSkid(key) {
    this.strips.delete(key);
  }

  /* --------------------------------------------------------- particles */

  /** Tyre smoke (road) or dust (grass) from a sliding wheel. */
  puff(x, y, z, vx, vz, grass, amount = 1) {
    const c = grass ? [0.45, 0.38, 0.27] : [0.82, 0.82, 0.84];
    this.smoke.emit(x, y + 0.15, z, vx * 0.25 + rnd(0.6), 0.4 + Math.random() * 0.5, vz * 0.25 + rnd(0.6),
      { life: grass ? 0.9 : 1.6, size: 0.7, grow: grass ? 1.6 : 2.6, alpha: (grass ? 0.5 : 0.38) * amount, color: c, drag: 1.4, rise: grass ? -2 : 0.5 });
  }

  /** A burst of sparks where metal scraped (nx, nz: away from the wall). */
  sparkBurst(x, y, z, vx, vz, nx, nz, n = 8) {
    for (let i = 0; i < n; i++) {
      const s = 2 + Math.random() * 5;
      this.sparks.emit(x, y, z, vx * 0.4 + nx * s + rnd(3), 1 + Math.random() * 3, vz * 0.4 + nz * s + rnd(3),
        { life: 0.25 + Math.random() * 0.35, size: 0.09, grow: -0.1, alpha: 1, color: [1, 0.55 + Math.random() * 0.3, 0.18], drag: 0.6, rise: -14 });
    }
  }

  /** A cloud of dust / debris (landing, hitting a bin). */
  dust(x, y, z, n = 10, grass = true) {
    const c = grass ? [0.48, 0.42, 0.3] : [0.7, 0.7, 0.7];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 1.5 + Math.random() * 2.5;
      this.smoke.emit(x + Math.cos(a) * 0.8, y + 0.1, z + Math.sin(a) * 0.8, Math.cos(a) * s, 0.5 + Math.random(), Math.sin(a) * s,
        { life: 1 + Math.random() * 0.6, size: 0.8, grow: 2.2, alpha: 0.45, color: c, drag: 2, rise: 0 });
    }
  }

  update(dt, camera, renderer) {
    this.time += dt;
    if (renderer) {
      const pr = renderer.getPixelRatio();
      this.viewH = renderer.drawHeight || renderer.domElement.height || window.innerHeight * pr; // drawHeight: the scene's render-target height (Graphics.applyRenderScale)
    }
    const scale = this.viewH * 0.5 * (camera?.projectionMatrix.elements[5] || 1.5);
    this.smoke.update(dt, scale);
    this.sparks.update(dt, scale);
  }
}

function rnd(s) {
  return (Math.random() - 0.5) * 2 * s;
}

/** A pool of soft round points, CPU-simulated. */
class Particles {
  constructor(n, blending, name) {
    this.n = n;
    this.next = 0;
    this.live = 0;
    this.p = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.life = new Float32Array(n); // seconds left
    this.max = new Float32Array(n);
    this.floor = new Float32Array(n); // the ground under each, from where it was made (≈ y − 0.13)
    this.opts = new Array(n).fill(null);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.col = new Float32Array(n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.uniforms = { uScale: { value: 500 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        uniform float uScale;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aAlpha > 0.0 ? clamp(aSize * uScale / max(0.1, -mv.z), 1.0, 256.0) : 0.0;
          vAlpha = aAlpha;
          vColor = aColor;
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = vAlpha * (1.0 - smoothstep(0.35, 1.0, d));
          if (a < 0.004) discard;
          gl_FragColor = vec4(vColor, a);
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.name = name;
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  emit(x, y, z, vx, vy, vz, o) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    this.p.set([x, y, z], i * 3);
    this.v.set([vx, vy, vz], i * 3);
    this.life[i] = this.max[i] = o.life;
    this.floor[i] = y - 0.13; // (made 0.15 above the ground the car is on, or at it)
    this.opts[i] = o;
    this.col.set(o.color, i * 3);
    this.size[i] = o.size;
    this.alpha[i] = o.alpha;
    this.live = Math.max(this.live, 1);
  }

  update(dt, scale) {
    this.uniforms.uScale.value = scale;
    if (!this.live) return;
    let any = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
      any++;
      const o = this.opts[i];
      this.life[i] -= dt;
      const t = 1 - Math.max(0, this.life[i]) / this.max[i]; // 0 → 1 over its life
      const k = Math.exp(-o.drag * dt), j = i * 3;
      this.v[j] *= k; this.v[j + 2] *= k;
      this.v[j + 1] = this.v[j + 1] * k + o.rise * dt;
      this.p[j] += this.v[j] * dt; this.p[j + 1] += this.v[j + 1] * dt; this.p[j + 2] += this.v[j + 2] * dt;
      if (this.p[j + 1] < this.floor[i] && o.rise < 0) { this.p[j + 1] = this.floor[i]; this.v[j + 1] *= -0.3; }
      this.size[i] = Math.max(0.02, o.size * (1 + o.grow * t));
      this.alpha[i] = this.life[i] > 0 ? o.alpha * (1 - t) * Math.min(1, t * 8 + 0.3) : 0;
    }
    this.live = any;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
    g.attributes.aColor.needsUpdate = true;
  }
}
