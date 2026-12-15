import * as THREE from 'three';
import { weatherUniforms } from '../world/wetSurface.js';

/**
 * Impact cues for the football (game-feel: particles + a visible reaction of what was hit):
 *  - puffs: dust off tarmac, torn grass and soil off a lawn, water spray off wet ground,
 *    where the ball lands hard or is struck;
 *  - a net ripple: a small patch of net that bulges and rings out where the ball hits a goal's
 *    net (the nets themselves are merged flat panels, so the ripple is a transient overlay
 *    that fades into them at its edges).
 *
 * Everything is pooled and preallocated (one draw call each, nothing drawn when idle) and
 * unlit (small, brief, soft: lighting would not read), tinted to roughly the scene's light.
 */

const MAX = 96;

const PUFF_VERT = /* glsl */`
attribute vec4 aPos;   // xyz, size (m)
attribute vec4 aCol;   // rgb (linear), alpha
attribute float aSoft; // 1 soft puff … 0 hard droplet / fleck
varying vec2 vUv;
varying vec4 vCol;
varying float vSoft;
void main() {
  vUv = position.xy * 2.0;
  vCol = aCol;
  vSoft = aSoft;
  vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
  mv.xy += position.xy * aPos.w;
  gl_Position = projectionMatrix * mv;
}`;

const PUFF_FRAG = /* glsl */`
uniform float uLight;
varying vec2 vUv;
varying vec4 vCol;
varying float vSoft;
void main() {
  float r = length(vUv);
  float a = mix(1.0 - smoothstep(0.55, 1.0, r), (1.0 - smoothstep(0.0, 1.0, r)) * (1.0 - smoothstep(0.0, 1.0, r)), vSoft);
  a *= vCol.a;
  gl_FragColor = vec4(vCol.rgb * uLight, a);
}`;

const NET_VERT = /* glsl */`
uniform float uAge, uAmp, uW, uH;
uniform vec2 uHit; // hit point in the patch (metres from its centre along the fence, height)
varying vec2 vP;
varying float vEnv;
void main() {
  vec2 p = position.xy * vec2(uW, uH); // metres: x along the net, y up from the ground
  vP = p;
  float r = length(p - uHit);
  float decay = exp(-uAge / 0.22);
  // a bulge where the ball went in, then rings travelling out and dying away
  float bulge = exp(-r * r / 0.05) * exp(-uAge / 0.09);
  float ring = cos(r * 14.0 - uAge * 34.0) * exp(-r * r / 0.35) * decay;
  // pinned at the patch edges so it meets the static net
  float pin = smoothstep(0.0, 0.25, uW * 0.5 - abs(p.x)) * smoothstep(0.0, 0.2, p.y) * smoothstep(0.0, 0.2, uH - p.y);
  float d = (bulge * 1.4 + ring * 0.5) * uAmp * pin;
  vEnv = pin * decay;
  vec3 q = vec3(p, d);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(q, 1.0);
}`;

const NET_FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uLight;
varying vec2 vP;
varying float vEnv;
void main() {
  // diamond net, 6 cm cells, antialiased by the pixel footprint
  vec2 g = vec2(vP.x + vP.y, vP.x - vP.y) / 0.06;
  vec2 f = abs(fract(g) - 0.5);
  vec2 w = fwidth(g) * 0.9;
  float line = max(1.0 - smoothstep(0.0, w.x + 0.03, 0.5 - f.x), 1.0 - smoothstep(0.0, w.y + 0.03, 0.5 - f.y));
  float a = line * vEnv * (1.0 - smoothstep(0.08, 0.3, max(w.x, w.y))); // fades out before the lines alias
  gl_FragColor = vec4(uColor * uLight, a * 0.9);
}`;

const _c = new THREE.Color();
const _m = new THREE.Matrix4();

export class ImpactFx {
  constructor(scene, world) {
    this.world = world;
    // ---- puffs
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSoft = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', this.aPos);
    g.setAttribute('aCol', this.aCol);
    g.setAttribute('aSoft', this.aSoft);
    g.instanceCount = 0;
    this.puffMat = new THREE.ShaderMaterial({
      uniforms: { uLight: { value: 1.15 } },
      vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG,
      transparent: true, depthWrite: false,
    });
    this.puffs = new THREE.Mesh(g, this.puffMat);
    this.puffs.frustumCulled = false;
    this.puffs.userData.treatAsOpaque = true; // N8AO's transparency-aware AO would otherwise draw it a second time into its mask (one draw, not two)
    this.puffs.renderOrder = 20;
    this.puffs.name = 'impact-puffs';
    scene.add(this.puffs);
    this.parts = [];
    this.free = [];
    for (let i = 0; i < MAX; i++) this.free.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), age: 0, life: 1, s0: 0, s1: 0, col: new THREE.Color(), a: 0, soft: 1, drag: 0, grav: 0 });
    this.seed = 1;

    // ---- net ripple
    const ng = new THREE.PlaneGeometry(1, 1, 28, 24).translate(0, 0.5, 0); // x -0.5…0.5, y 0…1 (scaled to metres in the shader)
    this.netMat = new THREE.ShaderMaterial({
      uniforms: {
        uAge: { value: 10 }, uAmp: { value: 0 }, uW: { value: 1.6 }, uH: { value: 2 }, uHit: { value: new THREE.Vector2() },
        uColor: { value: new THREE.Color() }, uLight: { value: 1 },
      },
      vertexShader: NET_VERT, fragmentShader: NET_FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.net = new THREE.Mesh(ng, this.netMat);
    this.net.frustumCulled = false;
    this.net.userData.treatAsOpaque = true;
    this.net.visible = false;
    this.net.matrixAutoUpdate = false;
    this.net.renderOrder = 20;
    this.net.name = 'net-ripple';
    scene.add(this.net);
  }

  rnd() {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  spawn(o) {
    const q = this.free.pop() || this.parts.shift();
    if (!q) return;
    Object.assign(q, { age: 0, life: o.life, s0: o.s0, s1: o.s1, a: o.a, soft: o.soft, drag: o.drag, grav: o.grav });
    q.p.copy(o.p);
    q.v.copy(o.v);
    q.col.copy(o.col);
    this.parts.push(q);
  }

  /**
   * The ball hit the ground (or was struck off it) at (x, y, z): strength 0..1.
   * What comes up depends on the surface: tarmac dust, grass and soil, or water when wet.
   */
  groundHit(x, y, z, strength, { kick = false, dir = null } = {}) {
    const s = Math.min(1, Math.max(0, strength));
    if (s < 0.05) return;
    const w = this.world;
    const smp = w.groundSample?.(x, z);
    const hard = (smp?.hard ?? 0) > 0.45 || !!w.hardMask?.test(x, z);
    const wet = weatherUniforms.uWet.value;
    const base = smp ? _c.setRGB(smp.color[0] / 255, smp.color[1] / 255, smp.color[2] / 255, THREE.SRGBColorSpace) : _c.set('#777');
    const P = new THREE.Vector3(x, y + 0.03, z);
    const V = new THREE.Vector3();
    const C = new THREE.Color();
    const out = (speed, up) => {
      const a = this.rnd() * Math.PI * 2, r = speed * (0.4 + 0.6 * this.rnd());
      V.set(Math.cos(a) * r, up * (0.6 + 0.6 * this.rnd()), Math.sin(a) * r);
      if (dir) V.addScaledVector(dir, 0.6 * speed);
      return V;
    };
    if (wet > 0.35 && hard) {
      // spray: droplets flung out and falling back, and a little mist
      const n = Math.round(6 + 10 * s * wet);
      for (let i = 0; i < n; i++) {
        this.spawn({ p: P, v: out(1.2 + 1.6 * s, 1.4 + 2.2 * s), col: C.setRGB(0.62, 0.66, 0.7), a: 0.55, life: 0.45 + 0.25 * this.rnd(), s0: 0.025, s1: 0.018, soft: 0.1, drag: 0.5, grav: 9.8 });
      }
      for (let i = 0; i < 3; i++) this.spawn({ p: P, v: out(0.4, 0.3), col: C.setRGB(0.6, 0.63, 0.66), a: 0.16 * s * wet, life: 0.7, s0: 0.12, s1: 0.45, soft: 1, drag: 3, grav: -0.2 });
      return;
    }
    if (hard) {
      // dry tarmac: a low ring of dust, a touch paler than the ground
      const dust = C.copy(base).lerp(_c.setRGB(0.42, 0.4, 0.37), 0.5);
      const n = Math.round(4 + 7 * s);
      for (let i = 0; i < n; i++) {
        this.spawn({ p: P, v: out(0.6 + 1.0 * s, 0.25 + 0.5 * s), col: dust, a: (0.18 + 0.22 * s) * (1 - wet), life: 0.7 + 0.5 * this.rnd(), s0: 0.08, s1: 0.32 + 0.25 * s, soft: 1, drag: 3.2, grav: -0.25 });
      }
      return;
    }
    // grass: torn blades and a puff of soil (smaller, darker when wet)
    const blade = new THREE.Color().setRGB(0.12, 0.2, 0.05);
    const n = Math.round((kick ? 5 : 3) + 8 * s);
    for (let i = 0; i < n; i++) {
      C.copy(blade).multiplyScalar(0.7 + 0.6 * this.rnd());
      this.spawn({ p: P, v: out(0.7 + 1.2 * s, 1.5 + 2.2 * s), col: C, a: 0.95, life: 0.55 + 0.25 * this.rnd(), s0: 0.035, s1: 0.03, soft: 0, drag: 1.5, grav: 9.8 });
    }
    const soil = C.setRGB(0.2, 0.16, 0.1);
    for (let i = 0; i < 2 + Math.round(3 * s); i++) {
      this.spawn({ p: P, v: out(0.5 + 0.6 * s, 0.4), col: soil, a: (0.14 + 0.16 * s) * (1 - 0.7 * wet), life: 0.6 + 0.3 * this.rnd(), s0: 0.06, s1: 0.22, soft: 1, drag: 3.5, grav: -0.1 });
    }
  }

  /**
   * The ball went into a net (collision segment `seg`, tagged with .net colour and .netH height
   * in park.js) at (x, y, z), travelling into it at `speed` m/s along -(nx, nz).
   */
  netHit(seg, x, y, z, nx, nz, speed) {
    const L = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az) || 1;
    const ux = (seg.bx - seg.ax) / L, uz = (seg.bz - seg.az) / L;
    const H = seg.netH || seg.h || 2;
    if (y > H + 0.1) return;
    const W = Math.min(1.8, L);
    // patch centre on the segment, kept inside it
    const t = Math.max(W / 2, Math.min(L - W / 2, (x - seg.ax) * ux + (z - seg.az) * uz));
    const cx = seg.ax + ux * t, cz = seg.az + uz * t, gy = this.world.heightAt(cx, cz);
    // local frame: x along the segment, y up, z out of the net towards where the ball goes (-n)
    const zx = -nx, zz = -nz;
    _m.set(
      ux, 0, zx, cx,
      0, 1, 0, gy,
      uz, 0, zz, cz,
      0, 0, 0, 1,
    );
    this.net.matrix.copy(_m);
    this.net.matrixWorldNeedsUpdate = true;
    const u = this.netMat.uniforms;
    u.uAge.value = 0;
    u.uAmp.value = Math.min(0.16, 0.03 + speed * 0.008);
    u.uW.value = W; u.uH.value = H;
    u.uHit.value.set((x - cx) * ux + (z - cz) * uz, Math.max(0.1, y - gy));
    u.uColor.value.set(seg.net).multiplyScalar(0.85);
    this.net.visible = true;
  }

  update(dt) {
    // puffs
    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const q = this.parts[i];
      q.age += dt;
      if (q.age >= q.life) { this.parts.splice(i, 1); this.free.push(q); continue; }
      q.v.y -= q.grav * dt;
      q.v.multiplyScalar(Math.exp(-q.drag * dt));
      q.p.addScaledVector(q.v, dt);
      const gy = this.world.heightAt(q.p.x, q.p.z) + 0.01;
      if (q.p.y < gy) { q.p.y = gy; q.v.set(0, 0, 0); } // droplets and flecks settle, then fade
      const k = q.age / q.life;
      this.aPos.setXYZW(n, q.p.x, q.p.y, q.p.z, q.s0 + (q.s1 - q.s0) * Math.sqrt(k));
      this.aCol.setXYZW(n, q.col.r, q.col.g, q.col.b, q.a * (1 - k) * (1 - k));
      this.aSoft.setX(n, q.soft);
      n++;
    }
    const g = this.puffs.geometry;
    g.instanceCount = n;
    this.puffs.visible = n > 0;
    if (n) {
      for (const a of [this.aPos, this.aCol, this.aSoft]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
    }
    // net ripple
    if (this.net.visible) {
      const u = this.netMat.uniforms;
      u.uAge.value += dt;
      if (u.uAge.value > 1.0) this.net.visible = false;
    }
  }
}
