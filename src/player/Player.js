import * as THREE from 'three';
import { CollisionWorld, PERSON_SHOVES } from '../world/collision.js';
import { modifiers } from '../characters/stats.js';
import { applyPose, resetPose } from '../characters/poses.js';
import { Health, HEALTH, fallDamage } from '../game/health.js';

// The numbers below are for an average character; their stats scale them (see characters/stats.js).
const WALK_SPEED = 4.2; // m/s — a brisk walk
const RUN_SPEED = 8.5;
const WINDED_UNTIL = 0.3; // after running out of stamina you can't sprint again until it's back to 30%
const ACCEL = 12;
const JUMP_SPEED = 5.2;
const GRAVITY = 18;
const RADIUS = 0.4;
const VAULT_TIME = 0.62; // seconds to climb over a waist-high fence (taller ones take longer)
const VAULT_REACH = 1.15; // how close (centre to fence) you need to be
const STEP_UP = 0.45; // highest ledge you can walk up onto (a play deck or a ramp's side is a wall)
const KNOCK_TIME = 0.5; // s rocking back from a kick or punch (online)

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
    this.stamina = 1; // 0–1: sprinting uses it up, it refills when you're not sprinting
    this.extraStamina = 0; // 0–1: on top of that from a drink (addStamina); used first, and doesn't refill
    this.winded = false; // ran out: no sprinting until it's back to WINDED_UNTIL
    this.sinceFood = 0; // seconds since you last ate; past mods.peckishAfter you're peckish (Hunger stat)
    this.peckish = false; // peckish: sprints are shorter (mods.peckish) until you eat
    this.sprinting = false;
    this.attached = null; // { pose, pitch, roll, hands, speed } while on play equipment: the PlayKit moves us
    this.launched = null; // { onLand } flung off a swing or roundabout: keep the momentum until we land
    this.surface = null; // { heightAt(x, z), clamp(x, z) → [x, z] } walking on a roof (story/Pavilion.js): no walls, its own floor
    this.knock = null; // { vx, vz, t } shoved by someone's kick or punch (online, src/game/Brawl.js): pushed back, rocking on your heels
    this.health = new Health(); // everything that hurts you takes from it (src/game/health.js)
    this.setCharacter(character);
  }

  /** On play equipment: no walking or jumping, the equipment sets position and facing each frame. */
  attach(pose) {
    this.vault = null;
    this.launched = null;
    this.velocity.set(0, 0, 0);
    this.attached = { pose, pitch: 0, roll: 0, speed: 0, t: 0 };
    return this.attached;
  }

  detach() {
    this.attached = null;
    this.grounded = true;
    resetPose(this.character);
  }

  /** Off the equipment with a velocity (jumping off a swing): flies until it lands, then onLand(position). */
  launch(vx, vy, vz, onLand = null) {
    if (this.attached) this.detach();
    this.velocity.set(vx, vy, vz);
    this.grounded = false;
    this.launched = { onLand };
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

  /** Swaps the visual and the stats that come with it (characters.json "stats"). */
  setCharacter(character) {
    if (this.character) { resetPose(this.character); this.object.remove(this.character.object); }
    this.character = character;
    this.object.add(character.object);
    this.setStats(character.def?.stats);
  }

  setStats(stats) {
    this.stats = stats || null;
    this.mods = modifiers(stats);
  }

  /** Something to eat: `health` back (what it's worth is in interiors/stock.js), no longer peckish, and some stamina (Hunger stat). */
  eat(health = HEALTH.FOOD) {
    this.health?.heal(health, 'food');
    this.sinceFood = 0;
    this.peckish = false;
    this.stamina = Math.min(1, this.stamina + this.mods.feed);
    if (this.winded && this.stamina >= WINDED_UNTIL) this.winded = false;
  }

  /** Sprinting drains stamina; anything else refills it. */
  updateStamina(dt, wantsToRun, moving) {
    this.sinceFood += dt;
    this.peckish = this.sinceFood > this.mods.peckishAfter;
    this.sprinting = wantsToRun && moving && !this.winded && this.grounded;
    if (this.sprinting) {
      // peckish, it goes quicker; what's left of a drink goes before your own
      const used = dt / (this.mods.sprintTime * (this.peckish ? this.mods.peckish : 1));
      const extra = Math.min(this.extraStamina || 0, used);
      if (extra) this.extraStamina -= extra;
      this.stamina = Math.max(0, this.stamina - (used - extra));
      if (this.stamina === 0 && !this.extraStamina) this.winded = true;
    } else if (this.grounded || !wantsToRun) {
      this.stamina = Math.min(1, this.stamina + dt / this.mods.recoverTime);
      if (this.winded && this.stamina >= WINDED_UNTIL) this.winded = false;
    }
  }

  /** A drink: `amount` of a bar on top of your own stamina (up to one whole extra bar), and you've got your breath back. */
  addStamina(amount) {
    this.extraStamina = Math.min(1, this.extraStamina + amount);
    this.winded = false;
  }

  /** Hit by a kick or punch going (vx, vz) m/s: knocked back a step or two. Not on equipment or mid-climb. */
  shove(vx, vz) {
    if (this.attached || this.vault || this.frozen || this.surface) return false;
    this.knock = { vx, vz, t: 0 };
    return true;
  }

  teleport(x, z, facing = this.facing) {
    this.surface = null;
    const free = this.world.collision.findFreeSpot(x, z, RADIUS);
    this.vault = null;
    this.launched = null;
    this.position.set(free.x, this.world.heightAt(free.x, free.z), free.z);
    this.velocity.set(0, 0, 0);
    this.facing = facing;
  }

  update(dt, input, cameraYaw, camera) {
    if (this.vault) return this.updateVault(dt, camera);
    if (this.attached) return this.updateAttached(dt, camera);
    const move = this.frozen ? { x: 0, y: 0 } : input.move;
    const mods = this.mods;
    // Camera-relative direction: forward is where the camera looks (on the ground plane).
    const fx = -Math.sin(cameraYaw), fz = -Math.cos(cameraYaw);
    const rx = Math.cos(cameraYaw), rz = -Math.sin(cameraYaw);
    let dx = fx * move.y + rx * move.x;
    let dz = fz * move.y + rz * move.x;
    const mag = Math.hypot(dx, dz);
    this.updateStamina(dt, input.run && !this.frozen, mag > 0.01);
    const target = mag > 0.01 ? (this.sprinting ? RUN_SPEED : WALK_SPEED) * mods.speed * Math.min(1, mag) : 0;
    if (mag > 0.01) { dx /= mag; dz /= mag; }

    // Smoothly accelerate horizontal velocity towards the target.
    // (Flung off play equipment: keep flying, with only a little steering in the air.)
    const k = this.launched && !this.grounded ? 0 : 1 - Math.exp(-ACCEL * dt);
    this.velocity.x += (dx * target - this.velocity.x) * k;
    this.velocity.z += (dz * target - this.velocity.z) * k;
    if (this.launched && !this.grounded) { this.velocity.x += dx * target * 0.6 * dt; this.velocity.z += dz * target * 0.6 * dt; }

    // Space next to a low fence climbs over it (if there's room to land); otherwise a jump.
    const hdx = mag > 0.01 ? dx : -Math.sin(this.facing), hdz = mag > 0.01 ? dz : -Math.cos(this.facing);
    const surf = this.surface;
    const v = this.grounded && !this.noJump && !surf ? this.findVault(hdx, hdz) : null;
    this.vaultHint = v ? (v.to ? 'ok' : 'blocked') : null;
    if (this.grounded && !this.frozen && !this.noJump && input.wasPressed('Space')) {
      if (v?.to) {
        this.vault = { from: this.position.clone(), to: v.to, t: 0, h: v.h };
        this.velocity.set(0, 0, 0);
        this.facing = Math.atan2(-(v.to.x - this.position.x), -(v.to.z - this.position.z));
        return this.updateVault(0, camera);
      }
      this.velocity.y = JUMP_SPEED * mods.jump;
      this.grounded = false;
    }
    this.velocity.y -= GRAVITY * dt;

    // knocked back by a kick or punch: on top of walking, dying away fast
    const kn = this.knock;
    const kx = kn ? kn.vx : 0, kz = kn ? kn.vz : 0;
    // Move in small sub-steps so fast movement / low frame rates can't tunnel through walls.
    const stepX = (this.velocity.x + kx) * dt, stepZ = (this.velocity.z + kz) * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(stepX, stepZ) / (RADIUS * 0.5)));
    const startX = this.position.x, startZ = this.position.z;
    let x = startX, z = startZ;
    for (let i = 0; i < steps && surf; i++) [x, z] = surf.clamp(x + stepX / steps, z + stepZ / steps);
    for (let i = 0; i < steps && !surf; i++) {
      // (bins and the people around you aren't walls: you shove them, main.js / Vehicles.shoveBins)
      const res = this.world.collision.resolve(x + stepX / steps, z + stepZ / steps, RADIUS, PERSON_SHOVES);
      if (this.world.collision.insideBuilding(res.x, res.z)) break; // never end up inside a building
      if (this.world.heightAt && this.world.heightAt(res.x, res.z) - this.position.y > STEP_UP) break; // a ledge too high to step onto
      x = res.x;
      z = res.z;
    }
    if (this.bounds) [x, z] = this.bounds(x, z);
    // Remove velocity lost to collisions so we slide along walls instead of sticking.
    // (the knock isn't yours to keep: what's left after it is; up against a wall it's spent)
    if (dt > 0) {
      const ks = Math.hypot(kx, kz);
      const spent = ks > 0 && Math.hypot(x - startX - stepX, z - startZ - stepZ) > ks * dt * 0.5; // (stopped short)
      this.velocity.x = (x - startX) / dt - (spent ? 0 : kx);
      this.velocity.z = (z - startZ) / dt - (spent ? 0 : kz);
      if (spent) kn.vx = kn.vz = 0;
    }
    this.position.x = x;
    this.position.z = z;
    this.position.y += this.velocity.y * dt;
    const gy = surf ? surf.heightAt(x, z) : this.world.heightAt ? this.world.heightAt(x, z, this.position.y) : 0;
    // land, or stay glued to the ground walking down a slope (instead of a tiny fall every step)
    if (this.position.y <= gy || (this.grounded && this.velocity.y <= 0 && this.position.y - gy < 0.4)) {
      // a long drop hurts (not being flung off the swings: that's a game, and you land it)
      if (!this.grounded && !this.launched) this.health.damage(fallDamage(-this.velocity.y), 'fall');
      this.position.y = gy;
      this.velocity.y = 0;
      this.grounded = true;
      if (this.launched) { const { onLand } = this.launched; this.launched = null; onLand?.(this.position); }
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

    this.character.update(dt, { speed: this.speed, camera, facing: this.facing, screenDirX: this.screenDirX, airborne: !this.grounded, vy: this.velocity.y });
    if (kn) this.updateKnock(dt);
  }

  /** The knock dies away; you rock back on your heels (the 'Fall' pose, a little way) and come back up. */
  updateKnock(dt) {
    const kn = this.knock;
    kn.t += dt;
    const k = Math.exp(-6 * dt);
    kn.vx *= k; kn.vz *= k;
    if (kn.t >= KNOCK_TIME) { this.knock = null; resetPose(this.character); return; }
    applyPose(this.character, 'Fall', { pitch: 0.3 * Math.sin(Math.PI * kn.t / KNOCK_TIME), facing: this.facing, t: kn.t });
  }

  /** Sitting on a swing, hanging from the bars…: the PlayKit has put us in place, we just strike the pose. */
  updateAttached(dt, camera) {
    const a = this.attached;
    a.t += dt;
    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.vaultHint = null;
    this.speed = a.speed || 0;
    // pose null: walking to the foot of a ladder (the walk cycle at this speed); rate: climbing speed, - = down
    this.character.update(dt, { speed: this.speed, camera, facing: this.facing, pose: a.pose, rate: a.rate ?? 1 });
    applyPose(this.character, a.pose, { pitch: a.pitch, roll: a.roll, facing: this.facing, t: a.t, hands: a.hands, moving: a.speed });
  }

  /** Hands on the rail, legs over: a quick arc from one side of the fence to the other. */
  updateVault(dt, camera) {
    const v = this.vault;
    v.t = Math.min(1, v.t + dt / (VAULT_TIME * this.mods.climbTime * Math.max(1, 0.55 + v.h * 0.4)));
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
    this.character.update(dt, { speed: this.speed, camera, facing: this.facing, screenDirX: 0, vaulting: true });
  }
}

function crosses(ax, az, bx, bz, s) {
  const d1 = (s.bx - s.ax) * (az - s.az) - (s.bz - s.az) * (ax - s.ax);
  const d2 = (s.bx - s.ax) * (bz - s.az) - (s.bz - s.az) * (bx - s.ax);
  const d3 = (bx - ax) * (s.az - az) - (bz - az) * (s.ax - ax);
  const d4 = (bx - ax) * (s.bz - az) - (bz - az) * (s.bx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
