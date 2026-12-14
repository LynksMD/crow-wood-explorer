import * as THREE from 'three';
import { CollisionWorld } from '../world/collision.js';

const WALK_SPEED = 4.2; // m/s — a brisk walk
const RUN_SPEED = 8.5;
const ACCEL = 12;
const JUMP_SPEED = 5.2;
const GRAVITY = 18;
const RADIUS = 0.4;
const VAULT_TIME = 0.62; // seconds to climb over a waist-high fence (taller ones take longer)
const VAULT_REACH = 1.15; // how close (centre to fence) you need to be

/** Third-person walker: camera-relative movement, collisions, jumping. */
export class Player {
  constructor({ world, character }) {
    this.world = world;
    this.object = new THREE.Group();
    this.object.name = 'player';
    this.position = this.object.position;
    this.velocity = new THREE.Vector3();
    this.facing = 0; // yaw the body faces (0 = north)
    this.speed = 0;
    this.grounded = true;
    this.screenDirX = 0;
    this.vault = null; // { from, to, t, h } while climbing over a fence
    this.vaultHint = null; // 'ok' | 'blocked' | null: is there a fence you could climb right here?
    this.frozen = false; // menus: no movement
    this.bounds = null; // mini-games: (x, z) => [x, z] keeps the player inside an area
    this.noJump = false; // mini-games that use Space for something else (no jumping or climbing)
    this.setCharacter(character);
  }

  /**
   * Looks for a climbable fence/wall (≤2 m, see CLIMB_MAX) right in front of the player, in direction (dx, dz).
   * Returns { to, h, seg } if there's a safe place to land on the far side, { blocked: true }
   * if there's a fence but no room (or another wall) beyond it, or null.
   */
  findVault(dx, dz) {
    const col = this.world.collision, x = this.position.x, z = this.position.z;
    let best = null;
    col.eachSegment(x, z, VAULT_REACH + 0.2, (s) => {
      if (s.y0 > 0) return;
      const c = CollisionWorld.closest(s, x, z);
      if (c.d > VAULT_REACH || c.d < 1e-3) return;
      const tx = (c.px - x) / c.d, tz = (c.pz - z) / c.d;
      if (tx * dx + tz * dz < 0.4) return; // not heading at it
      if (!best || c.d < best.c.d) best = { s, c, tx, tz };
    });
    if (!best) return null;
    if (!best.s.vault) return null; // too tall to climb: just a wall
    const { s, c } = best;
    // land straight across the fence line, clear of it
    let nx = -(s.bz - s.az), nz = s.bx - s.ax;
    const nl = Math.hypot(nx, nz);
    nx /= nl; nz /= nl;
    if (nx * best.tx + nz * best.tz < 0) { nx = -nx; nz = -nz; }
    for (const extra of [0.55, 0.85, 1.2]) {
      const lx = c.px + nx * (RADIUS + extra), lz = c.pz + nz * (RADIUS + extra);
      if (!col.isFree(lx, lz, RADIUS + 0.05)) continue;
      // nothing else in the way (a second fence, a wall) between here and the landing spot
      let other = false;
      col.eachSegment((x + lx) / 2, (z + lz) / 2, 2, (q) => {
        if (other || q === s || q.y0 > 0) return;
        const parallel = Math.abs((q.bx - q.ax) * nz - (q.bz - q.az) * nx) < 0.02 * Math.hypot(q.bx - q.ax, q.bz - q.az);
        const joint = Math.min(Math.hypot(q.ax - c.px, q.az - c.pz), Math.hypot(q.bx - c.px, q.bz - c.pz)) < 0.3;
        if (parallel && joint && q.vault) return; // the next panel of the same fence
        if (crosses(x, z, lx, lz, q)) other = true;
      });
      if (other) return { blocked: true };
      const g0 = this.world.heightAt(x, z), g1 = this.world.heightAt(lx, lz);
      if (Math.abs(g1 - g0) > 0.6) continue;
      return { to: new THREE.Vector3(lx, g1, lz), h: s.h, seg: s };
    }
    return { blocked: true };
  }

  setCharacter(character) {
    if (this.character) this.object.remove(this.character.object);
    this.character = character;
    this.object.add(character.object);
  }

  teleport(x, z, facing = this.facing) {
    const free = this.world.collision.findFreeSpot(x, z, RADIUS);
    this.vault = null;
    this.position.set(free.x, this.world.heightAt(free.x, free.z), free.z);
    this.velocity.set(0, 0, 0);
    this.facing = facing;
  }

  update(dt, input, cameraYaw, camera) {
    if (this.vault) return this.updateVault(dt, camera);
    const move = this.frozen ? { x: 0, y: 0 } : input.move;
    const run = input.run;
    // Camera-relative direction: forward is where the camera looks (on the ground plane).
    const fx = -Math.sin(cameraYaw), fz = -Math.cos(cameraYaw);
    const rx = Math.cos(cameraYaw), rz = -Math.sin(cameraYaw);
    let dx = fx * move.y + rx * move.x;
    let dz = fz * move.y + rz * move.x;
    const mag = Math.hypot(dx, dz);
    const target = mag > 0.01 ? (run ? RUN_SPEED : WALK_SPEED) * Math.min(1, mag) : 0;
    if (mag > 0.01) { dx /= mag; dz /= mag; }

    // Smoothly accelerate horizontal velocity towards the target.
    const k = 1 - Math.exp(-ACCEL * dt);
    this.velocity.x += (dx * target - this.velocity.x) * k;
    this.velocity.z += (dz * target - this.velocity.z) * k;

    // Space next to a low fence climbs over it (if there's room to land); otherwise a jump.
    const hdx = mag > 0.01 ? dx : -Math.sin(this.facing), hdz = mag > 0.01 ? dz : -Math.cos(this.facing);
    const v = this.grounded && !this.noJump ? this.findVault(hdx, hdz) : null;
    this.vaultHint = v ? (v.to ? 'ok' : 'blocked') : null;
    if (this.grounded && !this.frozen && !this.noJump && input.wasPressed('Space')) {
      if (v?.to) {
        this.vault = { from: this.position.clone(), to: v.to, t: 0, h: v.h };
        this.velocity.set(0, 0, 0);
        this.facing = Math.atan2(-(v.to.x - this.position.x), -(v.to.z - this.position.z));
        return this.updateVault(0, camera);
      }
      this.velocity.y = JUMP_SPEED;
      this.grounded = false;
    }
    this.velocity.y -= GRAVITY * dt;

    // Move in small sub-steps so fast movement / low frame rates can't tunnel through walls.
    const stepX = this.velocity.x * dt, stepZ = this.velocity.z * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(stepX, stepZ) / (RADIUS * 0.5)));
    const startX = this.position.x, startZ = this.position.z;
    let x = startX, z = startZ;
    for (let i = 0; i < steps; i++) {
      const res = this.world.collision.resolve(x + stepX / steps, z + stepZ / steps, RADIUS);
      if (this.world.collision.insideBuilding(res.x, res.z)) break; // never end up inside a building
      x = res.x;
      z = res.z;
    }
    if (this.bounds) [x, z] = this.bounds(x, z);
    // Remove velocity lost to collisions so we slide along walls instead of sticking.
    if (dt > 0) {
      this.velocity.x = (x - startX) / dt;
      this.velocity.z = (z - startZ) / dt;
    }
    this.position.x = x;
    this.position.z = z;
    this.position.y += this.velocity.y * dt;
    const gy = this.world.heightAt ? this.world.heightAt(x, z) : 0;
    // land, or stay glued to the ground walking down a slope (instead of a tiny fall every step)
    if (this.position.y <= gy || (this.grounded && this.velocity.y <= 0 && this.position.y - gy < 0.4)) {
      this.position.y = gy;
      this.velocity.y = 0;
      this.grounded = true;
    }

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.speed > 0.3) {
      const want = Math.atan2(-this.velocity.x, -this.velocity.z);
      let diff = want - this.facing;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.facing += diff * (1 - Math.exp(-12 * dt));
      // Sideways component relative to the camera — lets cut-outs flip to face where they walk.
      this.screenDirX = (this.velocity.x * rx + this.velocity.z * rz) / this.speed;
    } else {
      this.screenDirX = 0;
    }

    this.character.update(dt, { speed: this.speed, camera, facing: this.facing, screenDirX: this.screenDirX });
  }

  /** Hands on the rail, legs over: a quick arc from one side of the fence to the other. */
  updateVault(dt, camera) {
    const v = this.vault;
    v.t = Math.min(1, v.t + dt / (VAULT_TIME * Math.max(1, 0.55 + v.h * 0.4)));
    const e = v.t * v.t * (3 - 2 * v.t);
    this.position.lerpVectors(v.from, v.to, e);
    this.position.y = THREE.MathUtils.lerp(v.from.y, v.to.y, e) + (v.h + 0.2) * Math.sin(Math.PI * v.t);
    this.vaultHint = null;
    if (v.t >= 1) {
      this.position.copy(v.to);
      this.vault = null;
      this.grounded = true;
      this.velocity.set(0, 0, 0);
    }
    this.speed = 3;
    this.character.update(dt, { speed: this.speed, camera, facing: this.facing, screenDirX: 0 });
  }
}

function crosses(ax, az, bx, bz, s) {
  const d1 = (s.bx - s.ax) * (az - s.az) - (s.bz - s.az) * (ax - s.ax);
  const d2 = (s.bx - s.ax) * (bz - s.az) - (s.bz - s.az) * (bx - s.ax);
  const d3 = (bx - ax) * (s.az - az) - (bz - az) * (s.ax - ax);
  const d4 = (bx - ax) * (s.bz - az) - (bz - az) * (s.bx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
