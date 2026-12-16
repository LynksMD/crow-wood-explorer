import * as THREE from 'three';

/**
 * Goal confetti (game-feel: a small, short reward, not a screen takeover). When the ball goes in
 * a goal, a little puff of paper pops from the top of each post, tumbles and flutters down over
 * the goal mouth and settles on the ground before it shrinks away (about 3 s).
 *
 * One InstancedMesh of small lit paper rectangles (two-sided Lambert, so it takes the scene's
 * light and dims at night). Pooled and preallocated; hidden when nothing is falling.
 */

const MAX = 120;
const PER_POST = 26;
const SIZE = [0.075, 0.04]; // m, one piece of paper
const TERMINAL = 1.1; // m/s: paper falls slowly once it's lost its launch speed
const SETTLE = 0.7; // s a piece lies on the ground before it's gone
const PALETTE = ['#e04a3f', '#2f66c8', '#f2c230', '#f4f4f0', '#43a86b', '#f08bb0'];

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _c = new THREE.Color();

export class ConfettiFx {
  constructor(scene, world) {
    this.world = world;
    const geo = new THREE.PlaneGeometry(SIZE[0], SIZE[1]);
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, _c.set('#fff')); // creates instanceColor, so the program is compiled with it at warm-up
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.name = 'goal-confetti';
    scene.add(this.mesh);
    this.parts = [];
    this.free = [];
    for (let i = 0; i < MAX; i++) {
      this.free.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), axis: new THREE.Vector3(), q: new THREE.Quaternion(), spin: 0, age: 0, life: 0, landed: -1, phase: 0, sway: 0, col: new THREE.Color() });
    }
    this.seed = 7;
  }

  rnd() {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /**
   * Confetti for a goal. g: the goal mouth { x, z, dx, dz, nx, nz, half, height } (centre on the
   * goal line, along the line, inward normal towards the pitch). colors: optional palette.
   */
  goal(g, colors = PALETTE) {
    const gy = this.world.heightAt(g.x, g.z);
    for (const s of [-1, 1]) {
      // from the top of the post, just inside it
      const ox = g.x + g.dx * s * (g.half - 0.1) + g.nx * 0.15, oz = g.z + g.dz * s * (g.half - 0.1) + g.nz * 0.15;
      for (let i = 0; i < PER_POST; i++) {
        const q = this.free.pop() || this.parts.shift();
        if (!q) return;
        q.p.set(ox, gy + g.height + 0.05, oz);
        // a cone thrown up, in over the goal mouth and out towards the pitch
        const up = 3.2 + 1.6 * this.rnd(), inward = 0.6 + 1.2 * this.rnd(), out = 0.4 + 1.3 * this.rnd(), side = (this.rnd() - 0.5) * 1.2;
        q.v.set(
          -g.dx * s * inward + g.nx * out + g.nz * side,
          up,
          -g.dz * s * inward + g.nz * out - g.nx * side,
        );
        q.axis.set(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize();
        q.q.setFromAxisAngle(_axis.set(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize(), this.rnd() * Math.PI * 2);
        q.spin = (5 + 9 * this.rnd()) * (this.rnd() < 0.5 ? -1 : 1);
        q.age = 0;
        q.life = 3.2 + 1.0 * this.rnd();
        q.landed = -1;
        q.phase = this.rnd() * Math.PI * 2;
        q.sway = 0.35 + 0.4 * this.rnd();
        q.col.set(colors[Math.floor(this.rnd() * colors.length)]);
        this.parts.push(q);
      }
    }
  }

  update(dt) {
    if (!this.parts.length) {
      if (this.mesh.visible) { this.mesh.visible = false; this.mesh.count = 0; }
      return;
    }
    dt = Math.min(dt, 0.05);
    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const q = this.parts[i];
      q.age += dt;
      if (q.age >= q.life || (q.landed >= 0 && q.age - q.landed > SETTLE)) { this.parts.splice(i, 1); this.free.push(q); continue; }
      let k = 1; // scale: shrinks away at the end
      if (q.landed < 0) {
        q.v.y -= 9.8 * dt;
        // air drag: the launch speed goes quickly; falling, it drifts down at about TERMINAL
        q.v.x *= Math.exp(-2.2 * dt);
        q.v.z *= Math.exp(-2.2 * dt);
        if (q.v.y < -TERMINAL) q.v.y += (-TERMINAL - q.v.y) * (1 - Math.exp(-8 * dt));
        q.p.addScaledVector(q.v, dt);
        // flutter: drifting side to side as it falls
        if (q.v.y < 0) {
          const w = Math.cos(q.age * 4.5 + q.phase) * q.sway * dt;
          q.p.x += w * q.axis.z;
          q.p.z -= w * q.axis.x;
        }
        q.q.premultiply(_q.setFromAxisAngle(q.axis, q.spin * dt));
        const gy = this.world.heightAt(q.p.x, q.p.z) + 0.006;
        if (q.p.y <= gy) {
          // lands flat-ish
          q.p.y = gy;
          q.landed = q.age;
          q.q.setFromAxisAngle(_axis.set(1, 0, 0), -Math.PI / 2).multiply(_q.setFromAxisAngle(_axis.set(0, 0, 1), q.phase));
        }
        k = Math.min(1, (q.life - q.age) / 0.4);
      } else {
        k = 1 - (q.age - q.landed) / SETTLE;
      }
      k = Math.max(0, Math.min(1, k, q.age / 0.08));
      _m.compose(q.p, q.q, _s.set(k, k, k));
      this.mesh.setMatrixAt(n, _m);
      this.mesh.setColorAt(n, q.col);
      n++;
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
