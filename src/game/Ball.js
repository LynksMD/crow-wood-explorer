import * as THREE from 'three';
import { CollisionWorld } from '../world/collision.js';

export const BALL_RADIUS = 0.13; // a size-5 football is 0.11; a touch bigger so it reads from the follow camera
const GRAVITY = 9.81;
const RESTITUTION = 0.7; // a well-pumped ball off tarmac
const WALL_RESTITUTION = 0.5;
const ROLL_FRICTION = 1.1; // 1/s
const AIR_DRAG = 0.06; // 1/s

/** Cartoon football: white with dark patches, drawn on a canvas. */
function ballTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f4ef';
  g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#23252b';
  // equirectangular: patches spread over the sphere (wider near the poles)
  const spots = [[0.5, 0.5], [0, 0.5], [0.25, 0.22], [0.75, 0.22], [0.25, 0.78], [0.75, 0.78], [0.5, 0.06], [0.5, 0.94], [0, 0.12], [0, 0.88]];
  for (const [u, v] of spots) {
    for (const du of [-1, 0, 1]) {
      const x = (u + du) * 512, y = v * 256;
      const sx = 30 / Math.max(0.25, Math.sin(v * Math.PI));
      g.beginPath();
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
        g.lineTo(x + Math.cos(a) * sx, y + Math.sin(a) * 30);
      }
      g.closePath();
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * A football with simple physics: gravity, bounces off the ground (any height from the
 * terrain), off fences and walls lower than the ball's height (so it can sail over the
 * cage railing), posts, trees and people, rolling friction, and nudges from the player
 * walking into it.
 *
 * Events: onTouchdown(x, z, vy) whenever it comes down onto the ground after being in the air.
 */
export class Ball {
  constructor(world) {
    this.world = world;
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 24, 16),
      new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.55 }),
    );
    this.mesh.castShadow = true;
    this.mesh.name = 'football';
    this.position = this.mesh.position;
    this.velocity = new THREE.Vector3();
    this.airborne = false;
    this.onTouchdown = null;
    this.onWall = null; // (x, z) when a court `container` wall turns the ball back
    // (kind, speed, x, y, z, nx, nz, what) whenever the ball hits something hard enough to feel:
    // kind 'ground' | 'wall' (fences, walls, nets: what = the collision segment) | 'post' (what = the circle)
    this.onImpact = null;
    this.lastTouch = 0; // seconds since anyone touched it
    // Match mode (Once Bounce): a floatier ball, kept inside the court by invisible walls
    this.gravityScale = 1;
    this.container = null; // { toUV(x, z) → [u, v], at(u, v) → [x, z], u0, u1, v0, v1, top }
    this._axis = new THREE.Vector3();
    this._q = new THREE.Quaternion();
  }

  place(x, z, y = null) {
    this.position.set(x, (y ?? this.world.heightAt(x, z)) + BALL_RADIUS, z);
    this.velocity.set(0, 0, 0);
    this.airborne = false;
  }

  /** Velocity that lands the ball at (tx, tz) after `time` seconds (ignoring drag). */
  launchTo(tx, tz, time) {
    const gy = this.world.heightAt(tx, tz) + BALL_RADIUS;
    this.velocity.set((tx - this.position.x) / time, (gy - this.position.y) / time + 0.5 * this.gravity * time, (tz - this.position.z) / time);
    this.airborne = true;
    this.lastTouch = 0;
  }

  get gravity() {
    return GRAVITY * this.gravityScale;
  }

  kick(vx, vy, vz) {
    this.velocity.set(vx, vy, vz);
    this.airborne = vy > 0;
    this.lastTouch = 0;
  }

  /**
   * Predicts the ball's path without walls: returns the first two touchdown points
   * [{ x, z, t }, { x, z, t }] (t = seconds from now).
   */
  predict(maxT = 6) {
    const p = this.position.clone(), v = this.velocity.clone();
    const out = [];
    let air = this.airborne || v.y > 0.01, t = 0;
    const dt = 1 / 120;
    while (t < maxT && out.length < 2) {
      v.y -= this.gravity * dt;
      v.multiplyScalar(1 - AIR_DRAG * dt);
      p.addScaledVector(v, dt);
      t += dt;
      const gy = this.world.heightAt(p.x, p.z) + BALL_RADIUS;
      if (p.y <= gy) {
        p.y = gy;
        if (air) out.push({ x: p.x, z: p.z, t });
        if (v.y < -0.9) { v.y = -v.y * RESTITUTION; v.x *= 0.88; v.z *= 0.88; air = true; } else { v.y = 0; air = false; }
        if (!air && out.length < 2) { out.push({ x: p.x, z: p.z, t }); break; }
      }
    }
    return out;
  }

  /**
   * bodies: [{ x, z, vx, vz, r }] people who can push the ball by walking into it.
   */
  update(dt, bodies = []) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) this.step(h, bodies);
    this.lastTouch += dt;
    // roll the mesh: rotate about the axis perpendicular to travel
    const sp = Math.hypot(this.velocity.x, this.velocity.z);
    if (sp > 0.01) {
      this._axis.set(this.velocity.z, 0, -this.velocity.x).normalize();
      this._q.setFromAxisAngle(this._axis, (sp * dt) / BALL_RADIUS);
      this.mesh.quaternion.premultiply(this._q);
    }
  }

  /** Keeps the ball inside the court rectangle (the cage fence, up to `top` metres). */
  contain() {
    const c = this.container, p = this.position, v = this.velocity, R = BALL_RADIUS;
    let [u, w] = c.toUV(p.x, p.z);
    // court axes in world space: u along (ux, uz), v along (-uz, ux)
    const [ox, oz] = c.at(0, 0), [ax, az] = c.at(1, 0);
    const ux = ax - ox, uz = az - oz;
    let vu = v.x * ux + v.z * uz, vv = -v.x * uz + v.z * ux;
    let hit = false, speed = 0;
    if (u < c.u0 + R) { u = c.u0 + R; if (vu < 0) { speed = Math.max(speed, -vu); vu = -vu * WALL_RESTITUTION; hit = true; } }
    if (u > c.u1 - R) { u = c.u1 - R; if (vu > 0) { speed = Math.max(speed, vu); vu = -vu * WALL_RESTITUTION; hit = true; } }
    if (w < c.v0 + R) { w = c.v0 + R; if (vv < 0) { speed = Math.max(speed, -vv); vv = -vv * WALL_RESTITUTION; hit = true; } }
    if (w > c.v1 - R) { w = c.v1 - R; if (vv > 0) { speed = Math.max(speed, vv); vv = -vv * WALL_RESTITUTION; hit = true; } }
    if (p.y > c.top) { p.y = c.top; if (v.y > 0) v.y = 0; }
    const [x, z] = c.at(u, w);
    p.x = x; p.z = z;
    v.x = vu * ux - vv * uz;
    v.z = vu * uz + vv * ux;
    if (hit) {
      if (speed > 1.5) this.onImpact?.('wall', speed, x, p.y, z, 0, 0, null);
      this.onWall?.(x, z);
    }
  }

  step(dt, bodies) {
    const p = this.position, v = this.velocity, R = BALL_RADIUS;
    v.y -= this.gravity * dt;
    v.multiplyScalar(1 - AIR_DRAG * dt);
    p.addScaledVector(v, dt);

    // ground
    const gy = this.world.heightAt(p.x, p.z) + R;
    if (p.y <= gy) {
      p.y = gy;
      const vy = v.y;
      if (this.airborne && vy < -2) this.onImpact?.('ground', -vy, p.x, p.y - R, p.z, 0, 0, null);
      // the handler may decide the bounce: { vy, keep } (upward speed, share of ground speed kept)
      const over = this.airborne ? this.onTouchdown?.(p.x, p.z, vy) : null;
      if (over && typeof over === 'object') {
        v.y = over.vy;
        v.x *= over.keep; v.z *= over.keep;
        this.airborne = over.vy > 0;
      } else if (vy < -0.9) {
        v.y = -vy * RESTITUTION;
        v.x *= 0.88; v.z *= 0.88;
        this.airborne = true;
      } else {
        v.y = 0;
        this.airborne = false;
        const k = Math.exp(-ROLL_FRICTION * dt);
        v.x *= k; v.z *= k;
        if (Math.hypot(v.x, v.z) < 0.04) { v.x = 0; v.z = 0; }
      }
    } else if (p.y > gy + 0.02) {
      this.airborne = true;
    }

    if (this.container) this.contain();

    // fences, walls and building sides lower than the ball pass underneath it (their heights
    // are above the ground, so the ball's is too)
    const g0 = gy - R;
    const col = this.world.collision;
    col.eachSegment(p.x, p.z, R + 0.3, (s) => {
      if (p.y - R - g0 > s.h || (s.y0 > 0 && p.y + R - g0 < s.y0)) return;
      const c = CollisionWorld.closest(s, p.x, p.z);
      if (c.d >= R || c.d < 1e-6) return;
      const nx = (p.x - c.px) / c.d, nz = (p.z - c.pz) / c.d;
      p.x = c.px + nx * R; p.z = c.pz + nz * R;
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) {
        v.x -= (1 + WALL_RESTITUTION) * vn * nx; v.z -= (1 + WALL_RESTITUTION) * vn * nz;
        if (vn < -1.5) this.onImpact?.('wall', -vn, c.px, p.y, c.pz, nx, nz, s);
      }
    });
    // posts, trunks, bins…
    col.eachCircle(p.x, p.z, R + 0.6, (c) => {
      if (c.ball === false || p.y - R - g0 > (c.height ?? 1.8)) return;
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), rr = R + c.r;
      if (d >= rr || d < 1e-6) return;
      const nx = dx / d, nz = dz / d;
      p.x = c.x + nx * rr; p.z = c.z + nz * rr;
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) {
        v.x -= (1 + WALL_RESTITUTION) * vn * nx; v.z -= (1 + WALL_RESTITUTION) * vn * nz;
        if (vn < -1.5) this.onImpact?.('post', -vn, c.x + nx * c.r, p.y, c.z + nz * c.r, nx, nz, c);
      }
    });
    // people: walking into the ball nudges it along (a little faster than you, so you can dribble)
    for (const b of bodies) {
      if (p.y - R - g0 > 1.0) continue;
      const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz), rr = R + b.r;
      if (d >= rr || d < 1e-6) continue;
      const nx = dx / d, nz = dz / d;
      p.x = b.x + nx * rr; p.z = b.z + nz * rr;
      const along = b.vx * nx + b.vz * nz;
      const vn = v.x * nx + v.z * nz;
      if (vn < along * 1.25 + 0.4) {
        const target = Math.max(0, along) * 1.25 + 0.4;
        v.x += (target - vn) * nx; v.z += (target - vn) * nz;
      }
      this.lastTouch = 0;
      b.touched = true;
    }
  }
}
